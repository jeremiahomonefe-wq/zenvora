import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { decryptField, encryptField } from './secrets.js';
import { limit } from './ratelimit.js';
import { bank } from './providers.js';
import type { ProviderRefusal } from './safehaven.js';

export async function accountState(userId: string) {
  const [a] = await db()`select account_number, account_name, bank_name from reserved_accounts where user_id = ${userId}`;
  if (a) return { stage: 'ready', account: { accountNumber: a.account_number as string, accountName: a.account_name as string, bankName: a.bank_name as string } };
  const [i] = await db()`select validated from identity_checks where user_id = ${userId} and (validated or created_at > now() - interval '10 minutes')`;
  return { stage: i ? (i.validated ? 'create' : 'code') : 'start', account: null };
}

async function kyc(userId: string) {
  const [k] = await db()`select u.email, k.status, k.bvn_enc, k.verified_full_name_enc from users u left join kyc_records k on k.user_id = u.id where u.id = ${userId}`;
  if (k?.status !== 'verified' || !k.bvn_enc) throw new HttpError(403, 'kyc_required');
  return { email: k.email as string, bvn: decryptField(k.bvn_enc, `kyc:bvn:${userId}`), name: decryptField(k.verified_full_name_enc, `kyc:name:${userId}`) };
}
const fail = (e: unknown, code: string) => {
  const r = e as ProviderRefusal;
  log('warn', 'safehaven_account_failed', { status: r.status, reason: r.detail ?? r.message });
  return r.status >= 400 && r.status < 500 && ![401, 403, 429].includes(r.status) ? new HttpError(400, code) : new HttpError(503, 'provider_unavailable');
};

// Step 1: Safe Haven sends a code to the phone on the BVN. Each start costs a fee, so it is tightly limited.
export async function startAccount(userId: string) {
  const k = await kyc(userId);
  const s = await accountState(userId);
  if (s.stage !== 'start') return s;
  await limit(`bvncode:${userId}`, 3, 86400);
  let id: string;
  try { id = await bank().startBvn(k.bvn); } catch (e) { throw fail(e, 'account_refused'); }
  await db()`insert into identity_checks (user_id, identity_id) values (${userId}, ${id}) on conflict (user_id) do update set identity_id = excluded.identity_id, validated = false, phone_enc = null, attempts = 0, created_at = now()`;
  return accountState(userId);
}

// Step 2: check the code (if not done yet), then open the account. A failed opening can be retried without a new fee.
export async function confirmAccount(userId: string, otp: string | undefined) {
  const k = await kyc(userId);
  const sql = db();
  const s = await accountState(userId);
  if (s.stage === 'ready') return s;
  const [i] = await sql`select identity_id, validated, phone_enc from identity_checks where user_id = ${userId}`;
  if (!i) throw new HttpError(400, 'code_expired');
  let phone = i.phone_enc ? decryptField(i.phone_enc, `va:phone:${userId}`) : '';
  if (!i.validated) {
    if (!otp) throw new HttpError(400, 'invalid_code');
    const [claimed] = await sql`update identity_checks set attempts = attempts + 1 where user_id = ${userId} and attempts < 5 returning 1`;
    if (!claimed) throw new HttpError(400, 'code_expired');
    try { phone = (await bank().validateBvn(i.identity_id, otp)).phone; } catch (e) { throw fail(e, 'invalid_code'); }
    if (!phone) throw new HttpError(503, 'provider_unavailable');
    await sql`update identity_checks set validated = true, phone_enc = ${encryptField(phone, `va:phone:${userId}`)} where user_id = ${userId}`;
  }
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'va:' + userId}))`; // two taps must not open two accounts
    if ((await tx`select 1 from reserved_accounts where user_id = ${userId}`).length) return;
    let a;
    try { a = await bank().createSubAccount({ phone: phone.startsWith('+') ? phone : '+234' + phone.replace(/^(234|0)/, ''), email: k.email, reference: `zv-${userId}`, bvn: k.bvn, identityId: i.identity_id }); }
    catch (e) { throw fail(e, 'account_refused'); }
    await tx`insert into reserved_accounts (user_id, provider_id, account_number, account_name, bank_name) values (${userId}, ${a.id}, ${a.number}, ${a.name || k.name}, ${a.bank})`;
  });
  return accountState(userId);
}

// Money arrived. The event only names a session; amount, direction and account are read from Safe Haven.
export async function creditInward(sessionId: string): Promise<string> {
  const t = await bank().status({ sessionId });
  if (!t) return 'unknown_session';
  if (t.state === 'processing') throw new Error('not_final_yet'); // retried later
  if (t.state !== 'success') return 'not_creditable';
  if (!Number.isSafeInteger(t.kobo) || t.kobo <= 0) return 'not_creditable';
  const sql = db();
  const [acct] = await sql`select r.user_id, u.status from reserved_accounts r join users u on u.id = r.user_id where r.account_number = ${t.credit}`;
  if (!acct) return 'unknown_account';
  if (acct.status === 'closed') return 'account_closed';
  const idem = `payin:${sessionId}`, reference = `ZV-D-${randomBytes(10).toString('hex')}`;
  await sql`select ensure_user_accounts(${acct.user_id}, 'NGN')`;
  const ins = await sql`insert into transactions (reference, user_id, type, status, asset, amount, provider, provider_ref, idempotency_key)
    values (${reference}, ${acct.user_id}, 'deposit', 'INITIATED', 'NGN', ${String(t.kobo)}, 'safehaven', ${sessionId}, ${idem}) on conflict (user_id, idempotency_key) do nothing returning id`;
  const [row] = ins.length ? ins : await sql`select id from transactions where user_id = ${acct.user_id} and idempotency_key = ${idem}`;
  await sql`insert into provider_transactions (provider, provider_ref, status, amount, raw) values ('safehaven', ${sessionId}, 'success', ${String(t.kobo)}, ${sql.json(t.raw as never)}) on conflict (provider, provider_ref) do nothing`;
  const [r] = await sql`select credit_deposit(${row.id}, ${sessionId}, ${String(t.kobo)}, 'webhook') as r`; // safe to repeat
  return r.r as string;
}
