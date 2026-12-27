import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { HttpError } from './http.js';
import { decryptField } from './secrets.js';
import { bank } from './providers.js';

export async function getReserved(userId: string) {
  const [a] = await db()`select account_number, account_name, bank_name from reserved_accounts where user_id = ${userId}`;
  return a ? { accountNumber: a.account_number as string, accountName: a.account_name as string, bankName: a.bank_name as string } : null;
}

export async function createReserved(userId: string) {
  const have = await getReserved(userId);
  if (have) return have;
  const sql = db();
  const [u] = await sql`select u.email, k.status, k.bvn_enc, k.verified_full_name_enc from users u left join kyc_records k on k.user_id = u.id where u.id = ${userId}`;
  if (u.status !== 'verified' || !u.bvn_enc) throw new HttpError(403, 'kyc_required');
  const [first, ...rest] = decryptField(u.verified_full_name_enc, `kyc:name:${userId}`).split(' ');
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'va:' + userId}))`; // two taps must not open two accounts
    const [again] = await tx`select 1 from reserved_accounts where user_id = ${userId}`;
    if (!again) {
      let a;
      try { a = await bank().createReservedAccount({ provider: process.env.ANCHOR_RESERVED_PROVIDER?.trim() || 'ninepsb', firstName: first, lastName: rest.join(' ') || first, email: u.email, bvn: decryptField(u.bvn_enc, `kyc:bvn:${userId}`) }); }
      catch { throw new HttpError(503, 'provider_unavailable'); }
      await tx`insert into reserved_accounts (user_id, anchor_id, account_number, account_name, bank_name) values (${userId}, ${a.id}, ${a.number}, ${a.name}, ${a.bank})`;
    }
    const [r] = await tx`select account_number, account_name, bank_name from reserved_accounts where user_id = ${userId}`;
    return { accountNumber: r.account_number as string, accountName: r.account_name as string, bankName: r.bank_name as string };
  });
}

// Money arrived. Everything is read back from Anchor; the webhook only told us which pay-in to look at.
export async function creditPayIn(payInId: string): Promise<string> {
  const p = await bank().getPayIn(payInId);
  if (p.status !== 'COMPLETED' || p.currency !== 'NGN' || !Number.isSafeInteger(p.amount) || p.amount <= 0) return 'not_creditable';
  const sql = db();
  const [acct] = await sql`select r.user_id, u.status from reserved_accounts r join users u on u.id = r.user_id where r.anchor_id = ${p.reservedAccountId}`;
  if (!acct) return 'unknown_account';
  if (acct.status === 'closed') return 'account_closed';
  const idem = `payin:${p.id}`, reference = `ZV-D-${randomBytes(10).toString('hex')}`;
  await sql`select ensure_user_accounts(${acct.user_id}, 'NGN')`;
  const ins = await sql`insert into transactions (reference, user_id, type, status, asset, amount, provider, provider_ref, idempotency_key)
    values (${reference}, ${acct.user_id}, 'deposit', 'INITIATED', 'NGN', ${String(p.amount)}, 'anchor', ${p.id}, ${idem}) on conflict (user_id, idempotency_key) do nothing returning id`;
  const [t] = ins.length ? ins : await sql`select id from transactions where user_id = ${acct.user_id} and idempotency_key = ${idem}`;
  await sql`insert into provider_transactions (provider, provider_ref, status, amount, raw) values ('anchor', ${p.id}, 'success', ${String(p.amount)}, ${sql.json(p.raw as never)}) on conflict (provider, provider_ref) do nothing`;
  const [r] = await sql`select credit_deposit(${t.id}, ${p.id}, ${String(p.amount)}, 'webhook') as r`; // safe to repeat
  return r.r as string;
}
