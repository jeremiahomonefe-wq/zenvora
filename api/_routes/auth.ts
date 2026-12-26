import { z } from 'zod';
import { db } from '../_lib/db.js';
import { env } from '../_lib/env.js';
import { HttpError, cookie, parse, type Ctx, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { alertMail, sendMail } from '../_lib/mail.js';
import { issueOtp, checkOtp } from '../_lib/otp.js';
import { notify } from '../_lib/notify.js';
import { burnPasswordTime, hashPassword, verifyPassword } from '../_lib/secrets.js';
import { ACCESS_TTL, createSession, revokeAllSessions, revokeSession, rotateRefresh } from '../_lib/session.js';
import { log } from '../_lib/log.js';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10).max(128);
const device = z.object({ fp: z.string().min(16).max(256), label: z.string().max(80).optional() });
const code = z.string().regex(/^\d{6}$/);

const ignoreCooldown = (e: unknown) => { if (!(e instanceof HttpError && e.code === 'resend_cooldown')) throw e; };
const audit = (action: string, userId: string, c: Ctx, meta: object = {}) =>
  db()`insert into audit_logs (actor_type, actor_id, action, meta, ip) values ('user', ${userId}, ${action}, ${db().json(meta as never)}, ${c.ip === 'unknown' ? null : c.ip})`;
const setRefreshCookie = (c: Ctx, token: string) =>
  c.res.setHeader('Set-Cookie', `zv_rt=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=${30 * 86400}`);
const clearRefreshCookie = (c: Ctx) =>
  c.res.setHeader('Set-Cookie', 'zv_rt=; HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=0');
function csrf(c: Ctx) { // cookie-based endpoints: custom header plus same-origin check
  if (c.req.headers['x-zv-csrf'] !== '1' || c.req.headers.origin !== env.APP_ORIGIN) throw new HttpError(403, 'csrf');
}

export const authRoutes: Route[] = [
  { method: 'POST', path: '/api/auth/register', secure: true, async handle(c) {
    const b = parse(z.object({ email, password, username: z.string().toLowerCase().regex(/^[a-z0-9_]{3,24}$/).optional(), ref: z.string().toUpperCase().regex(/^[A-Z0-9]{6,12}$/).optional() }), c.body);
    await limit(`reg:ip:${c.ip}`, 10, 3600);
    const hash = await hashPassword(b.password);
    try {
      await db().begin(async (tx) => {
        const [u] = await tx`insert into users (email, password_hash) values (${b.email}, ${hash}) returning id`;
        await tx`insert into user_profiles (user_id, username) values (${u.id}, ${b.username ?? null})`;
        await tx`insert into user_security (user_id) values (${u.id})`;
        if (b.ref) await tx`insert into referrals (referrer_id, referred_id) select user_id, ${u.id} from referral_codes where code = ${b.ref} on conflict do nothing`;   // unknown codes are ignored
        await tx`insert into ledger_accounts (owner_user_id, kind, asset, normal_side) values (${u.id}, 'user_available', 'NGN', 'C'), (${u.id}, 'user_pending', 'NGN', 'C'), (${u.id}, 'user_reserved', 'NGN', 'C')`;
      });
    } catch (e: any) {
      if (e?.code !== '23505') throw e; // duplicate email/username: same response, so emails cannot be enumerated
      if (String(e.constraint_name).includes('username')) throw new HttpError(409, 'username_taken');
      // An unfinished sign-up may try again. The newest password wins, and verify-email checks it.
      const [u] = await db()`update users set password_hash = ${hash} where email = ${b.email} and email_verified_at is null and status = 'active' returning id`;
      if (u) await issueOtp(b.email, 'register').catch(ignoreCooldown);
      return { ok: true };
    }
    await issueOtp(b.email, 'register');
    return { ok: true };
  } },

  { method: 'POST', path: '/api/auth/verify-email', secure: true, async handle(c) {
    const b = parse(z.object({ email, password, code, device }), c.body);
    await limit(`verify:${b.email}`, 10, 900);
    const [p] = await db()`select password_hash from users where email = ${b.email} and email_verified_at is null and status = 'active'`;
    if (!p || !(await verifyPassword(p.password_hash, b.password))) throw new HttpError(400, 'invalid_code');
    await checkOtp(b.email, 'register', b.code);
    const [u] = await db()`update users set email_verified_at = now() where email = ${b.email} and password_hash = ${p.password_hash} and status = 'active' returning id`;
    if (!u) throw new HttpError(400, 'invalid_code');
    const s = await createSession(u.id, b.device, c.ip, c.ua);
    setRefreshCookie(c, s.refresh);
    await audit('auth.email_verified', u.id, c);
    return { accessToken: s.access, expiresIn: ACCESS_TTL };
  } },

  { method: 'POST', path: '/api/auth/login', secure: true, async handle(c) {
    const b = parse(z.object({ email, password, device }), c.body);
    await limit(`login:ip:${c.ip}`, 20, 900);
    await limit(`login:email:${b.email}`, 8, 900);
    await db()`update user_security set login_failed_count = 0, login_locked_until = null where login_locked_until < now() and user_id = (select id from users where email = ${b.email})`;
    const [u] = await db()`select u.id, u.password_hash, u.status, u.email_verified_at, s.login_locked_until from users u join user_security s on s.user_id = u.id where u.email = ${b.email}`;
    if (!u) { await burnPasswordTime(b.password); throw new HttpError(401, 'invalid_credentials'); }
    if (u.login_locked_until && new Date(u.login_locked_until) > new Date()) throw new HttpError(423, 'account_locked', `Too many wrong passwords. Try again in ${Math.ceil((new Date(u.login_locked_until).getTime() - Date.now()) / 60000)} minutes, or reset your password.`);
    if (!(await verifyPassword(u.password_hash, b.password))) {
      await db()`update user_security set login_failed_count = login_failed_count + 1,
        login_locked_until = case when login_failed_count + 1 >= 10 then now() + interval '30 minutes' else login_locked_until end where user_id = ${u.id}`;
      await audit('auth.login_failed', u.id, c);
      throw new HttpError(401, 'invalid_credentials');
    }
    if (!['active', 'restricted'].includes(u.status)) throw new HttpError(403, 'account_restricted');
    if (!u.email_verified_at) { await issueOtp(b.email, 'register').catch(ignoreCooldown); throw new HttpError(403, 'email_not_verified'); }
    await db()`update user_security set login_failed_count = 0, login_locked_until = null where user_id = ${u.id}`;
    const s = await createSession(u.id, b.device, c.ip, c.ua);
    setRefreshCookie(c, s.refresh);
    await audit('auth.login', u.id, c, { newDevice: s.newDevice });
    if (s.newDevice) await notify(u.id, 'security', { event: 'new_device', device: b.device.label ?? 'unknown' });
    return { accessToken: s.access, expiresIn: ACCESS_TTL, newDevice: s.newDevice };
  } },

  { method: 'POST', path: '/api/auth/refresh', async handle(c) {
    csrf(c);
    await limit(`refresh:ip:${c.ip}`, 60, 900);
    const t = cookie(c.req, 'zv_rt');
    if (!t) throw new HttpError(401, 'invalid_session');
    try { const r = await rotateRefresh(t); setRefreshCookie(c, r.refresh); return { accessToken: r.access, expiresIn: ACCESS_TTL }; }
    catch (e) { if (e instanceof HttpError && e.status === 401) clearRefreshCookie(c); throw e; } // a database hiccup must not sign people out
  } },

  { method: 'POST', path: '/api/auth/logout', auth: true, async handle(c) {
    csrf(c);
    await revokeSession(c.sessionId!, 'logout');
    clearRefreshCookie(c);
    return { ok: true };
  } },

  { method: 'POST', path: '/api/auth/password/forgot', secure: true, async handle(c) {
    const b = parse(z.object({ email }), c.body);
    await limit(`forgot:ip:${c.ip}`, 10, 3600);
    const [u] = await db()`select id from users where email = ${b.email} and status = 'active'`;
    if (u) await issueOtp(b.email, 'password_reset').catch((e) => { if (e instanceof HttpError && e.status !== 429) throw e; });
    return { ok: true }; // identical response whether or not the account exists
  } },

  { method: 'POST', path: '/api/auth/password/reset', secure: true, async handle(c) {
    const b = parse(z.object({ email, code, newPassword: password }), c.body);
    await limit(`reset:${b.email}`, 10, 900);
    await checkOtp(b.email, 'password_reset', b.code);
    const hash = await hashPassword(b.newPassword);
    const [u] = await db()`update users set password_hash = ${hash}, email_verified_at = coalesce(email_verified_at, now()) where email = ${b.email} and status = 'active' returning id`;
    if (!u) throw new HttpError(400, 'invalid_code');
    await db()`update user_security set login_failed_count = 0, login_locked_until = null where user_id = ${u.id}`;
    await revokeAllSessions(u.id, 'password_reset');
    await db()`delete from webauthn_credentials where user_id = ${u.id}`; // recovery removes passkeys an intruder may have added
    await audit('auth.password_reset', u.id, c);
    await notify(u.id, 'security', { event: 'password_reset' });
    return { ok: true };
  } },
];
