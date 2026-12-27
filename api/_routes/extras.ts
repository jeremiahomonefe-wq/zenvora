import { z } from 'zod';
import { assertPin } from '../_lib/pin.js';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { db } from '../_lib/db.js';
import { env } from '../_lib/env.js';
import { HttpError, parse, type Ctx, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { hashPassword, verifyPassword, decryptField } from '../_lib/secrets.js';
import { createSession, ACCESS_TTL } from '../_lib/session.js';
import { notify } from '../_lib/notify.js';
import { PUSH_HOST } from '../_lib/alerts.js';
import { bank as anchorApi } from '../_lib/providers.js';
import { namesMatch } from '../_lib/names.js';

const password = z.string().min(10).max(128), uuid = z.string().uuid();
const rp = () => ({ id: new URL(env.APP_ORIGIN).hostname, origin: env.APP_ORIGIN });
const audit = (c: Ctx, action: string, uid = c.userId!) => db()`insert into audit_logs (actor_type, actor_id, action, ip) values ('user', ${uid}, ${action}, ${c.ip === 'unknown' ? null : c.ip})`;
async function checkPassword(c: Ctx, pw: string) {
  await limit(`pwcheck:${c.userId}`, 8, 900);
  const [u] = await db()`select email, password_hash from users where id = ${c.userId!}`;
  if (!(await verifyPassword(u.password_hash, pw))) throw new HttpError(401, 'invalid_credentials', 'Your password is incorrect.');
  return u.email as string;
}
const saveChallenge = async (uid: string | null, challenge: string, purpose: string) =>
  (await db()`insert into webauthn_challenges (user_id, challenge, purpose) values (${uid}, ${challenge}, ${purpose}) returning id`)[0].id as string;
async function useChallenge(id: string, purpose: string, uid: string | null) { // single use
  await db()`delete from webauthn_challenges where expires_at < now()`;
  const [r] = await db()`delete from webauthn_challenges where id = ${id} and purpose = ${purpose} returning challenge, user_id`;
  if (!r || r.user_id !== uid) throw new HttpError(400, 'passkey_failed');
  return r.challenge as string;
}

export const extraRoutes: Route[] = [
  // ---- passkeys (fingerprint / face sign-in). The biometric never leaves the phone. ----
  { method: 'GET', path: '/api/passkeys', auth: true, async handle(c) {
    return { passkeys: await db()`select id, label, created_at, last_used_at from webauthn_credentials where user_id = ${c.userId!} order by created_at` };
  } },
  { method: 'POST', path: '/api/passkeys/options', auth: true, secure: true, async handle(c) {
    const email = await checkPassword(c, parse(z.object({ password }), c.body).password);
    const have = await db()`select id, transports from webauthn_credentials where user_id = ${c.userId!}`;
    const options = await generateRegistrationOptions({ rpName: 'Zenvora', rpID: rp().id, userName: email, userID: new TextEncoder().encode(c.userId!),
      excludeCredentials: have.map((h) => ({ id: h.id, transports: h.transports })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
    return { options, challengeId: await saveChallenge(c.userId!, options.challenge, 'register') };
  } },
  { method: 'POST', path: '/api/passkeys', auth: true, async handle(c) {
    const b = parse(z.object({ challengeId: uuid, label: z.string().max(60), response: z.any() }), c.body);
    const expectedChallenge = await useChallenge(b.challengeId, 'register', c.userId!);
    const v = await verifyRegistrationResponse({ response: b.response, expectedChallenge, expectedOrigin: rp().origin, expectedRPID: rp().id, requireUserVerification: true }).catch(() => null);
    if (!v?.verified || !v.registrationInfo) throw new HttpError(400, 'passkey_failed');
    const k = v.registrationInfo.credential;
    await db()`insert into webauthn_credentials (id, user_id, public_key, counter, transports, label) values (${k.id}, ${c.userId!}, ${Buffer.from(k.publicKey)}, ${k.counter}, ${(b.response?.response?.transports ?? []) as string[]}, ${b.label}) on conflict do nothing`;
    await audit(c, 'passkey.added');
    await notify(c.userId!, 'system', { title: 'Passkey added', body: 'Fingerprint or face sign-in was turned on for your account. If this was not you, change your password now.' });
    return { ok: true };
  } },
  { method: 'POST', path: '/api/passkeys/remove', auth: true, async handle(c) {
    const { id } = parse(z.object({ id: z.string().max(512) }), c.body);
    await db()`delete from webauthn_credentials where id = ${id} and user_id = ${c.userId!}`;
    await audit(c, 'passkey.removed');
    return { ok: true };
  } },
  { method: 'POST', path: '/api/auth/passkey/options', async handle(c) {
    await limit(`pk:ip:${c.ip}`, 20, 900);
    const options = await generateAuthenticationOptions({ rpID: rp().id, userVerification: 'required' });
    return { options, challengeId: await saveChallenge(null, options.challenge, 'login') };
  } },
  { method: 'POST', path: '/api/auth/passkey/verify', async handle(c) {
    if (c.req.headers.origin !== env.APP_ORIGIN) throw new HttpError(403, 'csrf');
    await limit(`pkv:ip:${c.ip}`, 20, 900);
    const b = parse(z.object({ challengeId: uuid, response: z.any(), device: z.object({ fp: z.string().min(16).max(128), label: z.string().max(60).optional() }) }), c.body);
    const expectedChallenge = await useChallenge(b.challengeId, 'login', null);
    const [k] = await db()`select w.*, u.status, u.email_verified_at from webauthn_credentials w join users u on u.id = w.user_id where w.id = ${String(b.response?.id ?? '')}`;
    if (!k || !k.email_verified_at || !['active', 'restricted'].includes(k.status)) throw new HttpError(401, 'passkey_failed');
    const v = await verifyAuthenticationResponse({ response: b.response, expectedChallenge, expectedOrigin: rp().origin, expectedRPID: rp().id, requireUserVerification: true,
      credential: { id: k.id, publicKey: new Uint8Array(k.public_key), counter: Number(k.counter), transports: k.transports } }).catch(() => null);
    if (!v?.verified) throw new HttpError(401, 'passkey_failed');
    await db()`update webauthn_credentials set counter = ${v.authenticationInfo.newCounter}, last_used_at = now() where id = ${k.id}`;
    const s = await createSession(k.user_id, b.device, c.ip, c.ua);
    c.res.setHeader('Set-Cookie', `zv_rt=${encodeURIComponent(s.refresh)}; HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=${30 * 86400}`);
    await audit(c, 'auth.passkey_login', k.user_id);
    if (s.newDevice) await notify(k.user_id, 'security', { event: 'new_device', device: b.device.label ?? 'unknown' });
    return { accessToken: s.access, expiresIn: ACCESS_TTL };
  } },

  // ---- security centre ----
  { method: 'GET', path: '/api/security/sessions', auth: true, async handle(c) {
    const rows = await db()`select s.id::text as id, d.label, s.user_agent, s.last_used_at, s.created_at from user_sessions s left join user_devices d on d.id = s.device_id
      where s.user_id = ${c.userId!} and s.revoked_at is null and s.expires_at > now() order by coalesce(s.last_used_at, s.created_at) desc limit 20`;
    return { sessions: rows.map((r) => ({ id: r.id, label: r.label, agent: r.user_agent, seen: r.last_used_at ?? r.created_at, current: r.id === c.sessionId })) };
  } },
  { method: 'POST', path: '/api/security/sessions/sign-out-others', auth: true, async handle(c) {
    await db()`update user_sessions set revoked_at = now(), revoked_reason = 'signed_out_by_user' where user_id = ${c.userId!} and id <> ${c.sessionId!} and revoked_at is null`;
    await audit(c, 'security.signed_out_others');
    return { ok: true };
  } },
  { method: 'POST', path: '/api/security/password', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ current: password, newPassword: password }), c.body);
    await checkPassword(c, b.current);
    await db()`update users set password_hash = ${await hashPassword(b.newPassword)} where id = ${c.userId!}`;
    await db()`update user_sessions set revoked_at = now(), revoked_reason = 'password_changed' where user_id = ${c.userId!} and id <> ${c.sessionId!} and revoked_at is null`;
    // the same withdrawal pause a PIN change applies
    await db()`update user_security set payout_restricted_until = greatest(coalesce(payout_restricted_until, now()), now() + (select ((value #>> '{}') || ' hours')::interval from system_settings where key = 'payout.cooling_off_hours')) where user_id = ${c.userId!}`;
    await audit(c, 'security.password_changed');
    await notify(c.userId!, 'system', { title: 'Password changed', body: 'Your password was changed and other devices were signed out. If this was not you, contact support now.' });
    return { ok: true };
  } },

  // ---- push ----
  { method: 'GET', path: '/api/push/key', auth: true, async handle() { return { key: process.env.VAPID_PUBLIC_KEY?.trim() ?? null }; } },
  { method: 'POST', path: '/api/push/subscribe', auth: true, async handle(c) {
    const b = parse(z.object({ endpoint: z.string().url().max(600), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }), c.body);
    const u = new URL(b.endpoint);
    if (u.protocol !== 'https:' || u.port || !PUSH_HOST.test(u.hostname)) throw new HttpError(400, 'invalid_request');
    await limit(`push:${c.userId}`, 20, 3600);
    await db()`insert into push_subscriptions (endpoint, user_id, session_id, p256dh, auth) values (${b.endpoint}, ${c.userId!}, ${c.sessionId!}, ${b.keys.p256dh}, ${b.keys.auth})
      on conflict (endpoint) do update set user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth`;
    return { ok: true };
  } },

  // ---- money helpers ----
  { method: 'GET', path: '/api/limits', auth: true, async handle() {
    const rows = await db()`select key, (value #>> '{}') as v from system_settings where key like 'withdrawal.%' or key like 'deposit.%' or key like 'crypto_withdrawal.%'`;
    return { limits: Object.fromEntries(rows.map((r) => [r.key, r.v])) };
  } },
  { method: 'POST', path: '/api/payout-accounts/resolve', auth: true, async handle(c) {
    const b = parse(z.object({ bank: z.string().regex(/^\d{3,6}$/), account: z.string().regex(/^\d{10}$/) }), c.body);
    await limit(`resolve:${c.userId}`, 10, 3600);
    const [k] = await db()`select status, verified_full_name_enc from kyc_records where user_id = ${c.userId!}`;
    if (k?.status !== 'verified') throw new HttpError(403, 'kyc_required'); // stops anonymous name look-ups
    const r = await anchorApi().resolveAccount(b.bank, b.account);
    if (!r) throw new HttpError(400, 'account_not_found');
    return { accountName: r.accountName, matches: namesMatch(r.accountName, decryptField(k.verified_full_name_enc, `kyc:name:${c.userId}`)) };
  } },
  { method: 'GET', path: '/api/price-history/:asset', auth: true, async handle(c) {
    const asset = parse(z.string().regex(/^[A-Z]{3,6}$/), c.params!.asset);
    const rows = await db()`select at, price_kobo::text as p from price_history where asset = ${asset} and at > now() - interval '7 days' order by at desc limit 700`;
    return { points: rows.reverse() };
  } },
];

// App lock: confirms the transaction PIN when the app is reopened. Wrong tries count towards the same PIN lockout.
extraRoutes.push({ method: 'POST', path: '/api/security/pin/verify', auth: true, secure: true, async handle(c) {
  const { pin } = parse(z.object({ pin: z.string().regex(/^\d{4,6}$/) }), c.body);
  await limit(`pinlock:${c.userId}`, 15, 900);
  await assertPin(c.userId!, pin);
  return { ok: true };
} });
