import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { korapay, type ProviderStatus } from './korapay.js';
import { parseKobo, toMajor } from './money.js';
import { decryptField } from './secrets.js';
import { syncTrade } from './trading.js';
import { syncCryptoWithdrawal } from './crypto.js';

export const kora = () => korapay({ secret: env.KORAPAY_SECRET_KEY });
export type Tx = { id: string; reference: string; type: string; status: string; amount: string; created_at: string };
const STALE_MS = 10 * 60_000;

async function snapshot(provider: string, ref: string, status: string, amount: unknown, raw: unknown) {
  let kobo: string | null = null;
  try { if (amount !== undefined && amount !== null) kobo = parseKobo(amount).toString(); } catch { /* keep null */ }
  await db()`insert into provider_transactions (provider, provider_ref, status, amount, raw) values (${provider}, ${ref}, ${status}, ${kobo}, ${db().json((raw ?? {}) as never)})
    on conflict (provider, provider_ref) do update set status = excluded.status, amount = excluded.amount, raw = excluded.raw, checked_at = now()`;
}

// The provider's own answer decides the outcome. Webhooks, page loads and the cron all end up here.
export async function syncTransaction(tx: Tx) {
  const sql = db();
  if (tx.type === 'deposit') {
    const v = await kora().verifyCharge(tx.reference);
    await snapshot('korapay', tx.reference, v.status, v.amount, v.raw);
    if (v.status === 'success') {
      if (v.currency !== 'NGN') await sql`select flag_review(${tx.id}, 'verify', 'currency_mismatch')`;
      else await sql`select credit_deposit(${tx.id}, ${tx.reference}, ${parseKobo(v.amount).toString()}, 'verify')`;
    } else if (v.status === 'failed') await sql`select fail_deposit(${tx.id}, 'verify', 'provider_failed')`;
  } else if (tx.type === 'withdrawal') {
    const [w] = await sql`select provider from withdrawals where transaction_id = ${tx.id}`;
    if (w?.provider !== 'korapay') throw new HttpError(503, 'provider_unavailable');
    const v = await kora().verifyPayout(tx.reference);
    await snapshot('korapay', tx.reference, v.status, v.amount, v.raw);
    if (v.status === 'success') {
      if (v.amount !== undefined && parseKobo(v.amount).toString() !== BigInt(tx.amount).toString()) await sql`select flag_review(${tx.id}, 'verify', 'amount_mismatch')`;
      else await sql`select settle_withdrawal(${tx.id}, 'verify')`;
    } else if (v.status === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;
    else if (v.status === 'processing') await sql`select mark_processing(${tx.id}, 'verify')`;
    else if (Date.now() - new Date(tx.created_at).getTime() > STALE_MS) await sql`select flag_review(${tx.id}, 'verify', 'provider_not_found')`; // never auto-refund
  }
  else if (tx.type === 'buy' || tx.type === 'sell') await syncTrade(tx);
  else if (tx.type === 'crypto_withdrawal') await syncCryptoWithdrawal(tx);
  await sql`update transactions set last_checked_at = now() where id = ${tx.id}`;
}

export async function createDeposit(user: { id: string; email: string; name: string }, amount: bigint, idem: string) {
  const sql = db();
  const [min] = await sql`select (value #>> '{}')::numeric as v from system_settings where key = 'deposit.min_kobo'`;
  if (amount < BigInt(min.v)) throw new HttpError(400, 'below_minimum');
  const reference = `ZV-D-${randomBytes(10).toString('hex')}`;
  const ins = await sql`insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key)
    values (${reference}, ${user.id}, 'deposit', 'INITIATED', 'NGN', ${amount.toString()}, 'korapay', ${idem}) on conflict (user_id, idempotency_key) do nothing returning id, reference`;
  const [tx] = ins.length ? ins : await sql`select id, reference from transactions where user_id = ${user.id} and idempotency_key = ${idem}`;
  const [existing] = await sql`select checkout_url from deposits where transaction_id = ${tx.id}`;
  if (existing) return { reference: tx.reference, checkoutUrl: existing.checkout_url as string };
  const r = await kora().initCharge({ reference: tx.reference, amountMajor: toMajor(amount), email: user.email, name: user.name,
    redirectUrl: `${env.APP_ORIGIN}/?deposit=${tx.reference}`, notificationUrl: `${env.APP_ORIGIN}/api/webhooks/korapay` });
  if (r.outcome === 'rejected') { await sql`select set_tx_status(${tx.id}, 'FAILED', 'system', ${sql.json({ reason: 'init_rejected' })})`; throw new HttpError(502, 'provider_rejected'); }
  if (r.outcome === 'unknown') throw new HttpError(503, 'provider_unavailable', 'Payment provider did not respond. Retry with the same request.');
  await sql`insert into deposits (transaction_id, provider, provider_ref, checkout_url, expires_at) values (${tx.id}, 'korapay', ${tx.reference}, ${r.checkoutUrl}, now() + interval '24 hours')`;
  await sql`select set_tx_status(${tx.id}, 'PENDING', 'system')`;
  return { reference: tx.reference, checkoutUrl: r.checkoutUrl };
}

export async function createWithdrawal(user: { id: string; email: string; name: string }, i: { amount: bigint; accountId: string; idem: string }) {
  const sql = db();
  const [{ v: providerName }] = await sql`select value #>> '{}' as v from system_settings where key = 'payout.provider'`;
  if (providerName !== 'korapay') throw new HttpError(503, 'provider_unavailable'); // Bitnob NGN payouts arrive with the Bitnob adapter
  const reference = `ZV-W-${randomBytes(10).toString('hex')}`;
  let txId: string;
  try {
    [{ reserve_withdrawal: txId }] = await sql`select reserve_withdrawal(${user.id}, ${i.idem}, ${reference}, ${i.amount.toString()}, ${i.accountId}, ${providerName}) as reserve_withdrawal`;
  } catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'payout_account_invalid', 'payout_account_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, amount from transactions where id = ${txId}`;
  if (tx.reference !== reference) return tx; // idempotent replay: never contact the provider twice
  const [acct] = await sql`select p.bank_code, p.account_number_enc from payout_accounts p join withdrawals w on w.payout_account_id = p.id where w.transaction_id = ${tx.id}`;
  const out = await kora().disburse({ reference, amountMajor: toMajor(i.amount), narration: 'Zenvora withdrawal', email: user.email, name: user.name,
    bank: acct.bank_code, account: decryptField(acct.account_number_enc, `payout:${user.id}`), notificationUrl: `${env.APP_ORIGIN}/api/webhooks/korapay` });
  if (out.outcome === 'accepted') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail ?? 'provider_rejected'})`; // definitive: release once
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: 'no_definitive_response' })})`; // timeout/5xx: NOT a failure
  const [after] = await sql`select reference, status, amount from transactions where id = ${tx.id}`;
  return after;
}

export type Reconcile = { checked: number; errors: number; expired: number };
// Daily cron body. Bounded so it fits a serverless time limit; the rest waits for the next run or an on-read check.
export async function reconcileOpen(limitN = 25): Promise<Reconcile> {
  const sql = db();
  const open = await sql`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions
    where status in ('INITIATED','PENDING','PROCESSING','UNKNOWN') and created_at < now() - interval '2 minutes'
    order by last_checked_at nulls first limit ${limitN}`;
  let errors = 0;
  for (const tx of open) { try { await syncTransaction(tx as Tx); } catch (e) { errors++; log('error', 'reconcile_failed', { ref: tx.reference, e: String((e as Error).message) }); } }
  const [{ n }] = await sql`select expire_stale_deposits(24) as n`;
  return { checked: open.length, errors, expired: n };
}
