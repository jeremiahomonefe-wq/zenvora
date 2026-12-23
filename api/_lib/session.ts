import { db } from './db.js';
import { HttpError, type Ctx } from './http.js';
import { randomToken, safeEq, sha256 } from './secrets.js';
import { SignJWT, jwtVerify } from 'jose';
import { env } from './env.js';

const key = () => new TextEncoder().encode(env.ACCESS_JWT_SECRET);
export const ACCESS_TTL = 600; // seconds
const REFRESH_DAYS = 30;
const UUID = /^[0-9a-f-]{36}$/i;

export const signAccess = (uid: string, sid: string) =>
  new SignJWT({ sid }).setProtectedHeader({ alg: 'HS256' }).setSubject(uid).setIssuer('zenvora').setIssuedAt().setExpirationTime(`${ACCESS_TTL}s`).sign(key());

export async function createSession(userId: string, device: { fp: string; label?: string }, ip: string, ua: string) {
  const sql = db();
  const fp = sha256(device.fp);
  const [existing] = await sql`select id from user_devices where user_id = ${userId} and fingerprint_hash = ${fp}`;
  const [dev] = await sql`
    insert into user_devices (user_id, fingerprint_hash, label) values (${userId}, ${fp}, ${device.label ?? null})
    on conflict (user_id, fingerprint_hash) do update set last_seen_at = now() returning id`;
  const secret = randomToken();
  const [s] = await sql`
    insert into user_sessions (user_id, device_id, refresh_hash, ip, user_agent, expires_at)
    values (${userId}, ${dev.id}, ${sha256(secret)}, ${ip === 'unknown' ? null : ip}, ${ua}, now() + ${REFRESH_DAYS + ' days'}::interval) returning id`;
  return { access: await signAccess(userId, s.id), refresh: `${s.id}.${secret}`, newDevice: !existing };
}

// Rotating refresh tokens. Presenting an already-rotated token means it was stolen or replayed: kill the session.
export async function rotateRefresh(token: string) {
  const [sid, secret] = token.split('.');
  if (!sid || !secret || !UUID.test(sid)) throw new HttpError(401, 'invalid_session');
  const h = sha256(secret);
  const out = await db().begin(async (tx) => {
    const [s] = await tx`select s.*, u.status from user_sessions s join users u on u.id = s.user_id where s.id = ${sid} for update of s`;
    if (!s || s.revoked_at || new Date(s.expires_at) < new Date() || !['active', 'restricted'].includes(s.status)) return { fail: true as const };
    if (safeEq(h, s.refresh_hash)) {
      const next = randomToken();
      await tx`update user_sessions set refresh_hash = ${sha256(next)}, prev_refresh_hash = ${h}, last_used_at = now() where id = ${sid}`;
      return { userId: s.user_id as string, sid, refresh: `${sid}.${next}` };
    }
    if (s.prev_refresh_hash && safeEq(h, s.prev_refresh_hash)) {
      await tx`update user_sessions set revoked_at = now(), revoked_reason = 'refresh_reuse' where id = ${sid}`;
    }
    return { fail: true as const };
  });
  if ('fail' in out) throw new HttpError(401, 'invalid_session');
  return { access: await signAccess(out.userId, out.sid), refresh: out.refresh };
}

export const revokeSession = (sid: string, reason: string) =>
  db()`update user_sessions set revoked_at = now(), revoked_reason = ${reason} where id = ${sid} and revoked_at is null`;
export const revokeAllSessions = (userId: string, reason: string) =>
  db()`update user_sessions set revoked_at = now(), revoked_reason = ${reason} where user_id = ${userId} and revoked_at is null`;

// Every protected request: verify the JWT AND confirm the session and account are still live in the database.
export async function authenticate(c: Ctx) {
  const m = /^Bearer (.+)$/.exec(String(c.req.headers.authorization ?? ''));
  if (!m) throw new HttpError(401, 'unauthenticated');
  let claims; try { claims = await jwtVerify(m[1], key(), { issuer: 'zenvora', algorithms: ['HS256'] }); } catch { throw new HttpError(401, 'unauthenticated'); }
  const uid = claims.payload.sub!, sid = String(claims.payload.sid);
  const [row] = await db()`
    select 1 from user_sessions s join users u on u.id = s.user_id
    where s.id = ${sid} and s.user_id = ${uid} and s.revoked_at is null and s.expires_at > now() and u.status in ('active','restricted') and u.email_verified_at is not null`;
  if (!row) throw new HttpError(401, 'unauthenticated');
  c.userId = uid; c.sessionId = sid;
}
