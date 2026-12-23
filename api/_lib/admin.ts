import { SignJWT, jwtVerify } from 'jose';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError, type Ctx } from './http.js';

const key = () => new TextEncoder().encode(env.ADMIN_JWT_SECRET);   // a different secret from customer tokens
export const ADMIN_TTL = 1800;                                      // 30 minutes, no refresh: sign in again

export async function createAdminSession(adminId: string, ip: string, ua: string) {
  const [s] = await db()`insert into admin_sessions (admin_id, ip, user_agent, expires_at) values (${adminId}, ${ip === 'unknown' ? null : ip}, ${ua}, now() + ${ADMIN_TTL + ' seconds'}::interval) returning id`;
  return new SignJWT({ sid: s.id }).setProtectedHeader({ alg: 'HS256' }).setSubject(adminId).setIssuer('zenvora-admin').setAudience('zenvora-admin').setIssuedAt().setExpirationTime(`${ADMIN_TTL}s`).sign(key());
}

export async function authenticateAdmin(c: Ctx, roles: string[]) {
  const m = /^Bearer (.+)$/.exec(String(c.req.headers.authorization ?? ''));
  if (!m) throw new HttpError(401, 'unauthenticated');
  let p; try { p = (await jwtVerify(m[1], key(), { issuer: 'zenvora-admin', audience: 'zenvora-admin', algorithms: ['HS256'] })).payload; } catch { throw new HttpError(401, 'unauthenticated'); }
  const [row] = await db()`select a.id, a.email, a.role from admin_sessions s join admin_users a on a.id = s.admin_id
    where s.id = ${String(p.sid)} and s.admin_id = ${p.sub!} and s.revoked_at is null and s.expires_at > now() and a.status = 'active'`;
  if (!row) throw new HttpError(401, 'unauthenticated');
  if (roles.length && !roles.includes(row.role)) throw new HttpError(403, 'forbidden');
  c.adminId = row.id; c.adminEmail = row.email; c.adminRole = row.role; c.adminSession = String(p.sid);
}
