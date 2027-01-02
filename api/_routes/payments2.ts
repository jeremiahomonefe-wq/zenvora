import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { assertPin } from '../_lib/pin.js';
import { hashPin, verifyPassword } from '../_lib/secrets.js';
import { checkOtp, issueOtp } from '../_lib/otp.js';
import { notify } from '../_lib/notify.js';
import { bank } from '../_lib/providers.js';
import { requireVerified } from '../_lib/crypto.js';
import { assertOutflow } from '../_lib/fraud.js';
import { billers, payBill, products, CATEGORIES, type Category } from '../_lib/bills.js';

const category = z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]);
const pin = z.string().regex(/^\d{4,6}$/), idem = z.string().min(16).max(80), username = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{3,60}$/);
const query = (url: string, k: string) => new URL(url, 'http://x').searchParams.get(k) ?? '';

// only enough of the name to confirm it is the right person
async function findRecipient(name: string) {
  const [r] = await db()`select u.id, p.username, p.full_name, k.status as kyc from user_profiles p join users u on u.id = p.user_id left join kyc_records k on k.user_id = u.id
    where p.username = ${name} and u.status in ('active','restricted') and u.email_verified_at is not null`;
  if (!r || r.kyc !== 'verified') throw new HttpError(404, 'recipient_unavailable');
  const [first, ...rest] = String(r.full_name ?? r.username).split(' ');
  return { id: r.id as string, username: r.username as string, name: rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first };
}

export const payment2Routes: Route[] = [
  { method: 'GET', path: '/api/bills/:category', auth: true, async handle(c) { return { billers: await billers(parse(category, c.params!.category)) }; } },
  { method: 'GET', path: '/api/bill-products/:biller', auth: true, async handle(c) { return { products: await products(parse(category, new URL(c.req.url!, 'http://x').searchParams.get('category')), parse(id, c.params!.biller)) }; } },
  { method: 'POST', path: '/api/bills/validate', auth: true, async handle(c) {
    const b = parse(z.object({ biller: id, number: z.string().regex(/^\d{6,20}$/) }), c.body);
    await limit(`billcheck:${c.userId}`, 20, 3600);
    const name = (await bank().verifyEntity(b.biller, b.number))?.name;
    if (!name) throw new HttpError(400, 'bill_customer_not_found');
    return { name };
  } },
  { method: 'POST', path: '/api/bills', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ category, billerId: id, product: id, customer: z.string().regex(/^\d{0,20}$/), phone: z.string().regex(/^0\d{10}$/), amount: z.number().int().positive(), pin, idempotencyKey: idem }), c.body);
    await requireVerified(c.userId!);
    await limit(`bill:${c.userId}`, 30, 3600);
    await assertPin(c.userId!, b.pin);
    return payBill(c.userId!, { ...b, idem: b.idempotencyKey });
  } },

  { method: 'GET', path: '/api/transfers/recipient', auth: true, async handle(c) {
    await requireVerified(c.userId!); // names are only shown to identified customers
    await limit(`lookup:${c.userId}`, 30, 3600); // stops people harvesting names
    const { id: _id, ...r } = await findRecipient(parse(username, query(c.req.url!, 'username')));
    return r;
  } },
  { method: 'POST', path: '/api/transfers', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ username, amountKobo: z.string().regex(/^[1-9]\d{0,13}$/), note: z.string().trim().max(60).default(''), pin, idempotencyKey: idem }), c.body);
    await requireVerified(c.userId!);
    await limit(`p2p:${c.userId}`, 30, 3600);
    await assertPin(c.userId!, b.pin);
    const to = await findRecipient(b.username);
    await assertOutflow(c.userId!, BigInt(b.amountKobo), b.idempotencyKey);
    const [me] = await db()`select username from user_profiles where user_id = ${c.userId!}`;
    try {
      const sql = db();
      const [r] = await sql`select p2p_transfer(${c.userId!}, ${to.id}, ${b.amountKobo}, ${b.idempotencyKey}, ${`ZV-P-${randomBytes(10).toString('hex')}`},
        ${sql.json({ counterparty: to.username, note: b.note })}, ${sql.json({ counterparty: me?.username ?? 'a Zenvora user', note: b.note })}) as ref`;
      return { reference: r.ref as string, status: 'SUCCESSFUL' };
    } catch (e: any) {
      if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
      if (['account_restricted', 'recipient_unavailable', 'payout_restricted', 'below_minimum', 'daily_limit_exceeded', 'self_transfer'].includes(e?.message)) throw new HttpError(400, e.message);
      throw e;
    }
  } },

  // ---- forgot PIN: password AND an emailed code, then withdrawals pause as after any PIN change ----
  { method: 'POST', path: '/api/security/pin/forgot', auth: true, async handle(c) {
    await limit(`pinforgot:${c.userId}`, 5, 3600);
    const [u] = await db()`select email from users where id = ${c.userId!}`;
    await issueOtp(u.email, 'pin_reset' as never);
    return { ok: true };
  } },
  { method: 'POST', path: '/api/security/pin/reset', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ code: z.string().regex(/^\d{6}$/), password: z.string().min(10).max(128), pin }), c.body);
    await limit(`pinreset:${c.userId}`, 8, 3600);
    const [u] = await db()`select email, password_hash from users where id = ${c.userId!}`;
    if (!(await verifyPassword(u.password_hash, b.password))) throw new HttpError(401, 'invalid_credentials', 'Your password is incorrect.');
    await checkOtp(u.email, 'pin_reset' as never, b.code);
    await db()`update user_security set pin_hash = ${await hashPin(b.pin)}, pin_changed_at = now(), pin_failed_count = 0, pin_locked_until = null,
      payout_restricted_until = greatest(coalesce(payout_restricted_until, now()), now() + (select ((value #>> '{}') || ' hours')::interval from system_settings where key = 'payout.cooling_off_hours')) where user_id = ${c.userId!}`;
    await db()`insert into audit_logs (actor_type, actor_id, action, ip) values ('user', ${c.userId!}, 'security.pin_reset', ${c.ip === 'unknown' ? null : c.ip})`;
    await notify(c.userId!, 'system', { title: 'Transaction PIN reset', body: 'Your PIN was reset. If this was not you, change your password and contact support now.' });
    return { ok: true };
  } },
];
