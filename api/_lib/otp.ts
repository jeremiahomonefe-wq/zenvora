import { db } from './db.js';
import { HttpError } from './http.js';
import { limit } from './ratelimit.js';
import { otpMail, sendMail } from './mail.js';
import { newOtp, otpHash, safeEq } from './secrets.js';

const WHY = { register: 'Use this code to verify your email.', password_reset: 'Use this code to reset your password.', withdrawal: 'Use this code to confirm your withdrawal.', admin_login: 'Use this code to finish signing in to the Zenvora admin.', admin_action: 'Use this code to confirm a change to Zenvora settings.' } as const;
export type OtpPurpose = keyof typeof WHY;
export async function issueOtp(addr: string, purpose: OtpPurpose) {
  const sql = db();
  const [last] = await sql`select created_at from auth_otps where email = ${addr} and purpose = ${purpose} order by created_at desc limit 1`;
  if (last && Date.now() - new Date(last.created_at).getTime() < 60_000) throw new HttpError(429, 'resend_cooldown', 'Wait a minute before requesting another code.', { retryAfter: 60 });
  await limit(`otp:${purpose}:${addr}`, 5, 3600);
  const c = newOtp();
  await sql`update auth_otps set consumed_at = now() where email = ${addr} and purpose = ${purpose} and consumed_at is null`;
  await sql`insert into auth_otps (email, purpose, code_hash, expires_at) values (${addr}, ${purpose}, ${otpHash(addr, purpose, c)}, now() + interval '10 minutes')`;
  try { await sendMail(addr, 'Your Zenvora code', otpMail(c, WHY[purpose])); }
  catch (e) { await sql`delete from auth_otps where email = ${addr} and purpose = ${purpose} and consumed_at is null`; throw e; } // no cooldown for a code that never left
}

export async function checkOtp(addr: string, purpose: OtpPurpose, given: string) {
  const sql = db();
  const [o] = await sql`select id, code_hash, attempts from auth_otps where email = ${addr} and purpose = ${purpose} and consumed_at is null and expires_at > now() order by created_at desc limit 1`;
  if (!o) throw new HttpError(400, 'invalid_code');
  // claim one of the five attempts atomically, so parallel guesses cannot exceed it
  const claimed = await sql`update auth_otps set attempts = attempts + 1 where id = ${o.id} and attempts < 5 and consumed_at is null returning id`;
  if (!claimed.length) throw new HttpError(400, 'invalid_code');
  if (!safeEq(o.code_hash, otpHash(addr, purpose, given))) throw new HttpError(400, 'invalid_code');
  const used = await sql`update auth_otps set consumed_at = now() where id = ${o.id} and consumed_at is null returning id`; // one-time use
  if (!used.length) throw new HttpError(400, 'invalid_code');
}

