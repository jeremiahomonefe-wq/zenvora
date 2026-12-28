import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { decryptField } from './secrets.js';
import { bank } from './providers.js';
import { ProviderRefusal, type Person } from './anchor.js';

export type Details = Pick<Person, 'phone' | 'address' | 'city' | 'state' | 'postalCode' | 'dob' | 'gender'>;

async function kycFor(userId: string) {
  const [k] = await db()`select u.email, k.status, k.bvn_enc, k.verified_full_name_enc, k.profile_enc from users u left join kyc_records k on k.user_id = u.id where u.id = ${userId}`;
  if (k?.status !== 'verified' || !k.bvn_enc) throw new HttpError(403, 'kyc_required');
  const profile = k.profile_enc ? JSON.parse(decryptField(k.profile_enc, `kyc:profile:${userId}`)) : {};
  const parts = decryptField(k.verified_full_name_enc, `kyc:name:${userId}`).split(' ');
  return { email: k.email as string, bvn: decryptField(k.bvn_enc, `kyc:bvn:${userId}`), profile,
    firstName: (profile.firstName ?? parts[0]) as string, lastName: (profile.lastName ?? parts[parts.length - 1]) as string, middleName: profile.middleName as string | undefined };
}

// What the screen needs: the account if it exists, the stage, and BVN details to pre-fill the form.
export async function accountState(userId: string) {
  let [a] = await db()`select * from anchor_accounts where user_id = ${userId}`;
  if (a && !a.account_number) a = await advance(userId, a);
  if (a?.account_number) return { stage: 'ready', account: { accountNumber: a.account_number, accountName: a.account_name, bankName: a.bank_name } };
  const k = await kycFor(userId).catch(() => null);
  const prefill = k ? { phone: k.profile.phone ?? '', dob: k.profile.dob ?? '', gender: k.profile.gender ?? '' } : {};
  return { stage: !a ? 'details' : a.status === 'rejected' ? 'rejected' : 'pending', account: null, prefill };
}

// Moves one step forward: approved customer -> sub-account -> account number. Safe to call repeatedly.
async function advance(userId: string, a: any) {
  const sql = db();
  try {
    if (a.status === 'pending') {
      a.status = await bank().customerStatus(a.customer_id);
      if (a.status !== 'pending') await sql`update anchor_accounts set status = ${a.status} where user_id = ${userId}`;
    }
    if (a.status !== 'approved') return a;
    if (!a.sub_account_id) {
      a.sub_account_id = await bank().createSubAccount(a.customer_id, env.ANCHOR_SOURCE_ACCOUNT_ID);
      await sql`update anchor_accounts set sub_account_id = ${a.sub_account_id} where user_id = ${userId} and sub_account_id is null`;
    }
    const n = await bank().accountNumber(a.sub_account_id);
    if (n) {
      const k = await kycFor(userId), name = n.name || `${k.firstName} ${k.lastName}`;
      await sql`update anchor_accounts set virtual_nuban_id = ${n.nubanId}, account_number = ${n.number}, bank_name = ${n.bank}, account_name = ${name} where user_id = ${userId}`;
      Object.assign(a, { account_number: n.number, bank_name: n.bank, account_name: name });
    }
  } catch (e) { log('warn', 'anchor_advance_failed', { e: (e as ProviderRefusal).detail ?? (e as Error).message }); }
  return a;
}

export async function openAccount(userId: string, d: Details) {
  const sql = db();
  const k = await kycFor(userId);
  const [have] = await sql`select * from anchor_accounts where user_id = ${userId}`;
  try {
    if (!have) {
      const person = { ...d, firstName: k.firstName, lastName: k.lastName, middleName: k.middleName, email: k.email, bvn: k.bvn };
      const id = await bank().createCustomer(person);
      await sql`insert into anchor_accounts (user_id, customer_id) values (${userId}, ${id}) on conflict (user_id) do nothing`;
      await bank().verifyCustomer(id, person);
    } else if (have.status === 'rejected' || have.status === 'pending') {
      await bank().verifyCustomer(have.customer_id, { bvn: k.bvn, dob: d.dob, gender: d.gender });
      await sql`update anchor_accounts set status = 'pending' where user_id = ${userId}`;
    }
  } catch (e) {
    if (e instanceof ProviderRefusal && e.status >= 400 && e.status < 500) throw new HttpError(400, 'account_refused', e.detail ? `The bank did not accept these details: ${e.detail}` : undefined);
    throw new HttpError(503, 'provider_unavailable');
  }
  return accountState(userId);
}

export async function onCustomerEvent(customerId: string, event: string) {
  const status = event.endsWith('.approved') ? 'approved' : event.endsWith('.rejected') ? 'rejected' : null;
  if (!status) return 'ignored';
  const [a] = await db()`update anchor_accounts set status = ${status} where customer_id = ${customerId} returning *`;
  if (!a) return 'unknown_customer';
  await advance(a.user_id, a);
  return 'ok';
}

// Money arrived in a customer's sub-account. The webhook only says which payment to read.
export async function creditPayment(paymentId: string): Promise<string> {
  const p = await bank().getPayment(paymentId);
  if (p.currency !== 'NGN' || !Number.isSafeInteger(p.amount) || p.amount <= 0) return 'not_creditable';
  const sql = db();
  const [acct] = await sql`select a.user_id, u.status from anchor_accounts a join users u on u.id = a.user_id where a.sub_account_id in ${sql(p.ids.length ? p.ids : [''])} or a.virtual_nuban_id in ${sql(p.ids.length ? p.ids : [''])} limit 1`;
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
