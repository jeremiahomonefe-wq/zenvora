import { z } from 'zod';
import { db } from '../_lib/db.js';
import { env } from '../_lib/env.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { assertPin } from '../_lib/pin.js';
import { checkOtp, issueOtp } from '../_lib/otp.js';
import { decryptField, encryptField, hmac } from '../_lib/secrets.js';
import { namesMatch } from '../_lib/names.js';
import { verifyKorapayWebhook } from '../_lib/korapay.js';
import { createDeposit, createWithdrawal, kora, syncTransaction, type Tx } from '../_lib/payments.js';
import { log } from '../_lib/log.js';
import { flushOutbox } from '../_lib/notify.js';

const kobo = z.string().regex(/^[1-9]\d{0,12}$/);
const idemKey = z.string().min(16).max(64);
const pin = z.string().regex(/^\d{4,6}$/);
const OPEN = ['INITIATED', 'PENDING', 'PROCESSING', 'UNKNOWN'];

async function me(userId: string) {
  const [u] = await db()`select u.email, coalesce(p.username, split_part(u.email, '@', 1)) as name from users u join user_profiles p on p.user_id = u.id where u.id = ${userId}`;
  return { id: userId, email: u.email as string, name: u.name as string };
}
const dto = (r: any) => ({ reference: r.reference, type: r.type, status: r.status, asset: r.asset ?? 'NGN', amountKobo: String(r.amount), feeKobo: String(r.fee ?? '0'),
  createdAt: r.ts ?? r.created_at, completedAt: r.completed_at ?? null, ...(r.bank ? { bank: r.bank, last4: r.last4 } : {}),
  ...(r.meta?.crypto ? { coin: r.meta.crypto, recvAsset: r.meta.recv_asset, recvAmount: r.meta.recv_amount } : {}), ...(r.meta?.direction ? { direction: r.meta.direction } : {}) });
let bankCache: { at: number; list: { name: string; code: string }[] } | undefined;
const banks = async () => { if (!bankCache || Date.now() - bankCache.at > 3600_000) bankCache = { at: Date.now(), list: await kora().listBanks() }; return bankCache.list; };

export const walletRoutes: Route[] = [
  { method: 'GET', path: '/api/wallet', auth: true, async handle(c) {
    const rows = await db()`select asset, kind, balance::text as balance from ledger_accounts where owner_user_id = ${c.userId!} and kind in ('user_available','user_pending','user_reserved')`;
    const by = new Map<string, Record<string, string>>();
    for (const r of rows) by.set(r.asset, { ...(by.get(r.asset) ?? {}), [r.kind]: r.balance });
    return { balances: [...by].map(([asset, k]) => ({ asset, availableMinor: k.user_available ?? '0', pendingMinor: k.user_pending ?? '0', reservedMinor: k.user_reserved ?? '0' })) };
  } },

  { method: 'GET', path: '/api/transactions', auth: true, async handle(c) {
    const q = parse(z.object({ type: z.enum(['deposit', 'withdrawal', 'buy', 'sell', 'crypto_deposit', 'crypto_withdrawal', 'reward']).optional(), status: z.string().regex(/^[A-Z_]{4,20}$/).optional(),
      from: z.string().date().optional(), to: z.string().date().optional(), q: z.string().regex(/^[A-Za-z0-9-]{3,40}$/).optional(), cursor: z.string().max(120).optional(), asset: z.string().regex(/^[A-Z]{3,6}$/).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }), Object.fromEntries(new URL(c.req.url!, 'http://x').searchParams));
    let after: [string, string] | null = null;
    if (q.cursor) { const [ts, id] = Buffer.from(q.cursor, 'base64url').toString().split('|'); if (!ts || !id) throw new HttpError(400, 'invalid_cursor'); after = [ts, id]; }
    const sql = db();
    const rows = await sql`select t.reference, t.type, t.status, t.asset, t.amount::text as amount, t.fee::text as fee, t.created_at::text as ts, t.completed_at, t.id::text as id,
        t.metadata->>'bank' as bank, t.metadata->>'last4' as last4, t.metadata as meta from transactions t where t.user_id = ${c.userId!}
      ${q.asset ? sql`and (t.asset = ${q.asset} or t.metadata->>'crypto' = ${q.asset})` : sql``} ${q.type ? sql`and t.type = ${q.type}` : sql``} ${q.status ? sql`and t.status = ${q.status}` : sql``}
      ${q.from ? sql`and t.created_at >= (${q.from}::date::timestamp at time zone 'Africa/Lagos')` : sql``} ${q.to ? sql`and t.created_at < ((${q.to}::date + 1)::timestamp at time zone 'Africa/Lagos')` : sql``}
      ${q.q ? sql`and t.reference ilike ${q.q + '%'}` : sql``} ${after ? sql`and (t.created_at, t.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : sql``}
      order by t.created_at desc, t.id desc limit ${q.limit + 1}`;
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: page.map(dto), nextCursor: rows.length > q.limit && last ? Buffer.from(`${last.ts}|${last.id}`).toString('base64url') : null };
  } },

  { method: 'GET', path: '/api/transactions/:reference', auth: true, async handle(c) {
    const sql = db();
    const find = () => sql`select id, reference, type, status, asset, amount::text as amount, fee::text as fee, created_at::text as created_at, completed_at, last_checked_at, metadata->>'bank' as bank, metadata->>'last4' as last4, metadata as meta
      from transactions where reference = ${c.params!.reference} and user_id = ${c.userId!}`;   // ownership enforced in the query
    let [t] = await find();
    if (!t) throw new HttpError(404, 'not_found');
    if (OPEN.includes(t.status) && (!t.last_checked_at || Date.now() - new Date(t.last_checked_at).getTime() > 30_000)) {
      await limit(`sync:${c.userId}`, 10, 60);
      try { await syncTransaction(t as unknown as Tx); await flushOutbox(3).catch(() => {}); [t] = await find(); } catch (e) { log('warn', 'on_read_sync_failed', { ref: t.reference, e: String((e as Error).message) }); }
    }
    const events = await sql`select to_status as status, created_at from transaction_events where transaction_id = ${t.id} order by id`;
    return { ...dto(t), timeline: events.map((e) => ({ status: e.status, at: e.created_at })) };
  } },

  { method: 'POST', path: '/api/deposits', auth: true, async handle(c) {
    const b = parse(z.object({ amountKobo: kobo }), c.body);
    const idem = parse(idemKey, c.req.headers['idempotency-key']);
    await limit(`dep:${c.userId}`, 10, 3600);
    return createDeposit(await me(c.userId!), BigInt(b.amountKobo), idem);
  } },

  { method: 'GET', path: '/api/banks', auth: true, async handle() { return { banks: await banks() }; } },

  { method: 'GET', path: '/api/payout-accounts', auth: true, async handle(c) {
    const rows = await db()`select id, bank_name, account_last4, account_name_enc, active_from from payout_accounts where user_id = ${c.userId!} and status = 'active' order by created_at`;
    return { accounts: rows.map((r) => ({ id: r.id, bankName: r.bank_name, last4: r.account_last4, accountName: decryptField(r.account_name_enc, `payout:${c.userId}`), activeFrom: r.active_from, usable: new Date(r.active_from) <= new Date() })) };
  } },

  { method: 'POST', path: '/api/payout-accounts', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ bank: z.string().regex(/^\d{3,6}$/), account: z.string().regex(/^\d{10}$/), pin }), c.body);
    await limit(`acct:${c.userId}`, 10, 3600);
    await assertPin(c.userId!, b.pin);
    const sql = db();
    const [k] = await sql`select status, verified_full_name_enc from kyc_records where user_id = ${c.userId!}`;
    if (k?.status !== 'verified' || !k.verified_full_name_enc) throw new HttpError(403, 'kyc_required', 'Verify your identity before adding a payout account.');
    const bank = (await banks()).find((x) => x.code === b.bank);
    if (!bank) throw new HttpError(400, 'unknown_bank');
    const resolved = await kora().resolveAccount(b.bank, b.account);
    if (!resolved) throw new HttpError(400, 'account_not_found');
    if (!namesMatch(resolved.accountName, decryptField(k.verified_full_name_enc, `kyc:name:${c.userId}`))) throw new HttpError(403, 'account_name_mismatch', 'The account name must match your verified name.');
    const [{ h }] = await sql`select (value #>> '{}')::int as h from system_settings where key = 'payout.cooling_off_hours'`.then((r) => [{ h: r[0].h }]);
    try {
      const [a] = await sql`insert into payout_accounts (user_id, bank_code, bank_name, account_number_enc, account_hash, account_last4, account_name_enc, active_from)
        values (${c.userId!}, ${b.bank}, ${bank.name}, ${encryptField(b.account, `payout:${c.userId}`)}, ${hmac(env.BVN_INDEX_KEY, `acct:${b.bank}:${b.account}`)}, ${b.account.slice(-4)}, ${encryptField(resolved.accountName, `payout:${c.userId}`)}, now() + ${h + ' hours'}::interval)
        returning id, active_from`;
      await sql`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'payout_account.added', ${a.id})`;
      return { id: a.id, bankName: bank.name, last4: b.account.slice(-4), activeFrom: a.active_from, cooledOffHours: h };
    } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'account_exists'); throw e; }
  } },

  { method: 'DELETE', path: '/api/payout-accounts/:id', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ pin }), c.body);
    await assertPin(c.userId!, b.pin);
    const r = await db()`update payout_accounts set status = 'removed', removed_at = now() where id = ${parse(z.string().uuid(), c.params!.id)} and user_id = ${c.userId!} and status = 'active' returning id`;
    if (!r.length) throw new HttpError(404, 'not_found');
    await db()`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'payout_account.removed', ${r[0].id})`;
    return { ok: true };
  } },

  { method: 'POST', path: '/api/withdrawals/otp', auth: true, async handle(c) {
    const [u] = await db()`select email from users where id = ${c.userId!}`;
    await issueOtp(u.email, 'withdrawal');
    return { ok: true };
  } },

  { method: 'POST', path: '/api/withdrawals', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ amountKobo: kobo, payoutAccountId: z.string().uuid(), pin, code: z.string().regex(/^\d{6}$/), idempotencyKey: idemKey }), c.body);
    const sql = db();
    const [dup] = await sql`select reference, status, amount::text as amount from transactions where user_id = ${c.userId!} and idempotency_key = ${b.idempotencyKey}`;
    if (dup) return dup; // repeated request: report the original, never pay twice and never re-ask for the OTP
    await limit(`wd:${c.userId}`, 5, 3600);
    await assertPin(c.userId!, b.pin);
    const user = await me(c.userId!);
    await checkOtp(user.email, 'withdrawal', b.code);
    const tx = await createWithdrawal(user, { amount: BigInt(b.amountKobo), accountId: b.payoutAccountId, idem: b.idempotencyKey });
    await sql`insert into audit_logs (actor_type, actor_id, action, target) values ('user', ${c.userId!}, 'withdrawal.requested', ${tx.reference})`;
    return { reference: tx.reference, status: tx.status, amountKobo: String(tx.amount) };
  } },

  // Korapay webhooks: persisted first, deduplicated, then settled from Korapay's own verification API.
  { method: 'POST', path: '/api/webhooks/korapay', webhook: true, async handle(c) {
    const body = c.req.body as { event?: string; data?: { reference?: string; status?: string } };
    if (!verifyKorapayWebhook(env.KORAPAY_SECRET_KEY, body, c.req.headers['x-korapay-signature'])) throw new HttpError(401, 'bad_signature');
    const ref = String(body.data?.reference ?? ''), key = `${body.event}:${ref}:${body.data?.status}`;
    const sql = db();
    const [ev] = await sql`insert into webhook_events (provider, event_key, event_type, payload) values ('korapay', ${key}, ${String(body.event)}, ${sql.json(body as never)})
      on conflict (provider, event_key) do update set attempts = webhook_events.attempts + 1 returning id, status`;
    if (ev.status === 'processed' || ev.status === 'ignored') return { received: true };
    const [tx] = await sql`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions where reference = ${ref}`;
    if (!tx) { await sql`update webhook_events set status = 'ignored', processed_at = now() where id = ${ev.id}`; return { received: true }; }
    try {
      await syncTransaction(tx as Tx);
      await sql`update webhook_events set status = 'processed', processed_at = now(), error = null where id = ${ev.id}`;
    } catch (e) {
      await sql`update webhook_events set status = 'failed', error = ${String((e as Error).message).slice(0, 300)} where id = ${ev.id}`;
      throw new HttpError(500, 'processing_failed'); // non-200 makes Korapay retry for up to 72 hours
    }
    return { received: true };
  } },
];
