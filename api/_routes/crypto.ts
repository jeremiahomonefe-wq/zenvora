import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { assertPin } from '../_lib/pin.js';
import { checkOtp } from '../_lib/otp.js';
import { createCryptoWithdrawal, getDepositAddress, networksFor } from '../_lib/crypto.js';
import { CATALOG, CHAINS, validAddress } from '../_lib/chains.js';

const pin = z.string().regex(/^\d{4,6}$/);
const qsv = (c: any, k: string) => new URL(c.req.url!, 'http://x').searchParams.get(k) ?? undefined;
const SENDABLE = Object.entries(CATALOG).filter(([, v]) => v.sendable).map(([k]) => k) as [string, ...string[]];

export const cryptoRoutes: Route[] = [
  { method: 'GET', path: '/api/crypto/networks', auth: true, async handle(c) {
    const asset = parse(z.string().regex(/^[A-Z]{2,6}$/).default('USDT'), qsv(c, 'asset'));
    if (!CATALOG[asset]) throw new HttpError(400, 'unsupported_asset');
    return { asset, networks: await networksFor(asset) };
  } },

  { method: 'GET', path: '/api/crypto/deposit-address/:chain', auth: true, async handle(c) {
    await limit(`addr:${c.userId}`, 10, 3600);
    const coin = parse(z.string().regex(/^[A-Z]{3,6}$/), new URL(c.req.url!, 'http://x').searchParams.get('asset') ?? '');
    return getDepositAddress(c.userId!, c.params!.chain, coin);
  } },

  { method: 'GET', path: '/api/crypto-addresses', auth: true, async handle(c) {
    const rows = await db()`select id, asset, chain, address, label, active_from from crypto_addresses where user_id = ${c.userId!} and status = 'active' order by created_at`;
    return { addresses: rows.map((r) => ({ id: r.id, asset: r.asset, chain: r.chain, chainLabel: CHAINS[r.chain]?.label ?? r.chain, address: r.address, label: r.label, activeFrom: r.active_from, usable: new Date(r.active_from) <= new Date() })) };
  } },

  { method: 'POST', path: '/api/crypto-addresses', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ asset: z.enum(SENDABLE), chain: z.string().max(16), address: z.string().trim().min(26).max(64), label: z.string().trim().max(40).optional(), pin }), c.body);
    await limit(`caddr:${c.userId}`, 10, 3600);
    await assertPin(c.userId!, b.pin);
    if (!(await networksFor(b.asset)).some((n) => n.id === b.chain)) throw new HttpError(400, 'unsupported_chain');
    if (!validAddress(b.chain, b.address)) throw new HttpError(400, 'invalid_address', `That is not a valid ${CHAINS[b.chain].label} address.`);
    const [{ h }] = await db()`select (value #>> '{}')::int as h from system_settings where key = 'payout.cooling_off_hours'`;
    try {
      const [a] = await db()`insert into crypto_addresses (user_id, asset, chain, address, label, active_from) values (${c.userId!}, ${b.asset}, ${b.chain}, ${b.address}, ${b.label ?? null}, now() + ${h + ' hours'}::interval) returning id, active_from`;
      await db()`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'crypto_address.added', ${a.id})`;
      return { id: a.id, activeFrom: a.active_from, cooledOffHours: h };
    } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'address_exists'); throw e; }
  } },

  { method: 'DELETE', path: '/api/crypto-addresses/:id', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ pin }), c.body);
    await assertPin(c.userId!, b.pin);
    const r = await db()`update crypto_addresses set status = 'removed', removed_at = now() where id = ${parse(z.string().uuid(), c.params!.id)} and user_id = ${c.userId!} and status = 'active' returning id`;
    if (!r.length) throw new HttpError(404, 'not_found');
    await db()`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'crypto_address.removed', ${r[0].id})`;
    return { ok: true };
  } },

  { method: 'POST', path: '/api/crypto-withdrawals', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ asset: z.enum(SENDABLE), amount: z.string().regex(/^[1-9]\d{0,17}$/), addressId: z.string().uuid(), pin, code: z.string().regex(/^\d{6}$/), idempotencyKey: z.string().min(16).max(64) }), c.body);
    const sql = db();
    const [dup] = await sql`select reference, status, amount::text as amount from transactions where user_id = ${c.userId!} and idempotency_key = ${b.idempotencyKey}`;
    if (dup) return { reference: dup.reference, status: dup.status, amount: dup.amount };
    await limit(`cwd:${c.userId}`, 5, 3600);
    await assertPin(c.userId!, b.pin);
    const [u] = await sql`select email from users where id = ${c.userId!}`;
    await checkOtp(u.email, 'withdrawal', b.code);
    const tx = await createCryptoWithdrawal(c.userId!, { asset: b.asset, amount: BigInt(b.amount), addressId: b.addressId, idem: b.idempotencyKey });
    await sql`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'crypto_withdrawal.requested', ${tx.reference})`;
    return { reference: tx.reference, status: tx.status, amount: tx.amount };
  } },
];
