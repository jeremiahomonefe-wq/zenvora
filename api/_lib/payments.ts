import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { bank } from './providers.js';
import { assertOutflow } from './fraud.js';
import { syncBill } from './bills.js';
import { decryptField } from './secrets.js';
import { syncCryptoWithdrawal } from './crypto.js';

export type Tx = { id: string; reference: string; type: string; status: string; amount: string; created_at: string };
const STALE_MS = 10 * 60_000;

// The provider's own answer decides the outcome. Webhooks, page loads and the cron all end up here.
export async function syncTransaction(tx: Tx) {
  const sql = db();
  if (tx.type === 'withdrawal') {
    const [w] = await sql`select w.provider from withdrawals w join transactions t on t.id = w.transaction_id where w.transaction_id = ${tx.id}`;
    if (w?.provider !== 'safehaven') return;
    const v = await bank().status({ paymentReference: tx.reference }); // our own reference: works even after a timeout
    if (!v) { // Safe Haven has no such transfer yet: a person decides, we neither resend nor refund
      if (Date.now() - new Date(tx.created_at).getTime() > STALE_MS) await sql`select flag_review(${tx.id}, 'verify', 'provider_not_found')`;
      return;
    }
    await sql`insert into provider_transactions (provider, provider_ref, status, amount, raw) values ('safehaven', ${tx.reference}, ${v.state}, ${Number.isSafeInteger(v.kobo) ? v.kobo : null}, ${sql.json(v.raw as never)})
      on conflict (provider, provider_ref) do update set status = excluded.status, amount = excluded.amount, raw = excluded.raw, checked_at = now()`;
    if (v.state === 'success') {
      if (String(v.kobo) !== String(tx.amount)) await sql`select flag_review(${tx.id}, 'verify', 'amount_mismatch')`;
      else await sql`select settle_withdrawal(${tx.id}, 'verify')`;
    } else if (v.state === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;
    else await sql`select mark_processing(${tx.id}, 'verify')`;
  } else if (tx.type === 'bill') await syncBill(tx);
  else if (tx.type === 'crypto_withdrawal') await syncCryptoWithdrawal(tx);
  await sql`update transactions set last_checked_at = now() where id = ${tx.id}`;
}

export async function createWithdrawal(user: { id: string; email: string; name: string }, i: { amount: bigint; accountId: string; idem: string }) {
  const sql = db();
  bank(); // fail before reserving money if we are not configured
  await assertOutflow(user.id, i.amount, i.idem);
  const reference = `zvw${randomBytes(12).toString('hex')}`; // short, unique reference: lets us look the transfer up after a timeout
  let txId: string;
  try {
    [{ reserve_withdrawal: txId }] = await sql`select reserve_withdrawal(${user.id}, ${i.idem}, ${reference}, ${i.amount.toString()}, ${i.accountId}, 'safehaven') as reserve_withdrawal`;
  } catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'payout_account_invalid', 'payout_account_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, amount from transactions where id = ${txId}`;
  if (tx.reference !== reference) return tx; // idempotent replay: never contact the provider twice
  const [acct] = await sql`select p.bank_code, p.account_number_enc from payout_accounts p join withdrawals w on w.payout_account_id = p.id where w.transaction_id = ${tx.id}`;
  const out = await bank().disburse({ reference, kobo: i.amount, reason: 'Zenvora withdrawal', bank: acct.bank_code, account: decryptField(acct.account_number_enc, `payout:${user.id}`) });
  if (out.id) await sql`update transactions set metadata = metadata || ${sql.json({ session_id: out.id })} where id = ${tx.id}`;
  if (out.outcome === 'success' || out.outcome === 'processing') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected' || out.outcome === 'failed') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail ?? 'provider_rejected'})`; // definitive: release once
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: 'no_definitive_response' })})`; // timeout/5xx: NOT a failure
  if (out.outcome === 'success') await sql`select settle_withdrawal(${tx.id}, 'system')`;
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
  return { checked: open.length, errors, expired: 0 };
}
