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
    const [w] = await sql`select w.provider, t.metadata->>'transfer_id' as transfer_id from withdrawals w join transactions t on t.id = w.transaction_id where w.transaction_id = ${tx.id}`;
    if (w?.provider !== 'anchor') return;
    if (!w.transfer_id) { // we never got an id back: a person must check, we neither resend nor refund
      if (Date.now() - new Date(tx.created_at).getTime() > STALE_MS) await sql`select flag_review(${tx.id}, 'verify', 'no_transfer_id')`;
      return;
    }
    const v = await bank().verifyTransfer(w.transfer_id);
    await sql`insert into provider_transactions (provider, provider_ref, status, amount, raw) values ('anchor', ${tx.reference}, ${v.status}, ${v.amount ?? null}, ${sql.json(v.raw as never)})
      on conflict (provider, provider_ref) do update set status = excluded.status, amount = excluded.amount, raw = excluded.raw, checked_at = now()`;
    if (v.status === 'success') {
      if (String(v.amount) !== String(tx.amount)) await sql`select flag_review(${tx.id}, 'verify', 'amount_mismatch')`;
      else await sql`select settle_withdrawal(${tx.id}, 'verify')`;
    } else if (v.status === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;
    else await sql`select mark_processing(${tx.id}, 'verify')`;
  } else if (tx.type === 'bill') await syncBill(tx);
  else if (tx.type === 'crypto_withdrawal') await syncCryptoWithdrawal(tx);
  await sql`update transactions set last_checked_at = now() where id = ${tx.id}`;
}

export async function createWithdrawal(user: { id: string; email: string; name: string }, i: { amount: bigint; accountId: string; idem: string }) {
  const sql = db();
  const sourceAccountId = env.ANCHOR_SOURCE_ACCOUNT_ID; // fail before reserving money if we are not configured
  await assertOutflow(user.id, i.amount, i.idem);
  const reference = `zvw${randomBytes(12).toString('hex')}`; // Anchor wants lowercase letters and numbers
  let txId: string;
  try {
    [{ reserve_withdrawal: txId }] = await sql`select reserve_withdrawal(${user.id}, ${i.idem}, ${reference}, ${i.amount.toString()}, ${i.accountId}, 'anchor') as reserve_withdrawal`;
  } catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'payout_account_invalid', 'payout_account_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, amount from transactions where id = ${txId}`;
  if (tx.reference !== reference) return tx; // idempotent replay: never contact the provider twice
  const [acct] = await sql`select p.bank_code, p.account_number_enc, p.account_name_enc from payout_accounts p join withdrawals w on w.payout_account_id = p.id where w.transaction_id = ${tx.id}`;
  const out = await bank().disburse({ reference, kobo: i.amount, reason: 'Zenvora withdrawal', sourceAccountId, bank: acct.bank_code,
    account: decryptField(acct.account_number_enc, `payout:${user.id}`), name: decryptField(acct.account_name_enc, `payout:${user.id}`) });
  if (out.outcome === 'accepted') {
    await sql`update transactions set metadata = metadata || ${sql.json({ transfer_id: out.transferId! })} where id = ${tx.id}`;
    await sql`select mark_processing(${tx.id}, 'system')`;
  } else if (out.outcome === 'rejected') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail ?? 'provider_rejected'})`; // definitive: release once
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
  return { checked: open.length, errors, expired: 0 };
}
