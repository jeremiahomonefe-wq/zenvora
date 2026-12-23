import { db } from './db.js';
import { log } from './log.js';

// Referral rewards stay OFF unless REFERRAL_BONUS_KOBO is set to a positive whole number of kobo.
export const referralBonus = (): bigint | null => { const v = process.env.REFERRAL_BONUS_KOBO; return v && /^[1-9]\d{0,12}$/.test(v) ? BigInt(v) : null; };

export async function processReferral(referredId: string) {
  const b = referralBonus(); if (!b) return 'disabled';
  const [r] = await db()`select pay_referral(${referredId}, ${b.toString()}) as r`;
  return r.r as string;
}
export async function processAllReferrals(max = 50) {
  if (!referralBonus()) return 0;
  const rows = await db()`select referred_id from referrals where status = 'registered' order by created_at limit ${max}`;
  let paid = 0;
  for (const r of rows) { try { if ((await processReferral(r.referred_id)) === 'rewarded') paid++; } catch (e) { log('error', 'referral_failed', { e: String((e as Error).message) }); } }
  return paid;
}
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export async function ensureReferralCode(userId: string) {
  const sql = db();
  const [have] = await sql`select code from referral_codes where user_id = ${userId}`; if (have) return have.code as string;
  for (let i = 0; i < 5; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 32]).join('');
    const r = await sql`insert into referral_codes (user_id, code) values (${userId}, ${code}) on conflict do nothing returning code`;
    if (r.length) return code;
    const [again] = await sql`select code from referral_codes where user_id = ${userId}`; if (again) return again.code as string;
  }
  throw new Error('code_generation_failed');
}
