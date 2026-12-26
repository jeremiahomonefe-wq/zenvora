import { z } from 'zod';
import { db } from '../_lib/db.js';
import { cookie, HttpError, parse, type Route } from '../_lib/http.js';
import { env } from '../_lib/env.js';
import { limit } from '../_lib/ratelimit.js';
import { checkOtp, issueOtp } from '../_lib/otp.js';
import { burnPasswordTime, verifyPassword } from '../_lib/secrets.js';
import { ADMIN_TTL, authenticateAdmin, createAdminSession } from '../_lib/admin.js';
import { SETTINGS, validateSetting } from '../_lib/settings.js';

const email = z.string().trim().toLowerCase().email().max(254);
const ALL = ['super_admin', 'operations', 'finance', 'compliance', 'support', 'auditor'];
const audit = (c: any, action: string, meta: object) =>
  db()`insert into audit_logs (actor_type, actor_id, action, meta, ip) values ('admin', ${c.adminId}, ${action}, ${db().json(meta as never)}, ${c.ip === 'unknown' ? null : c.ip})`;

const adminCookie = (t: string, age: number) => `zv_admin=${t}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=${age}`;
export const adminRoutes: Route[] = [
  // Step 1: password. Always answers the same, so admin accounts cannot be discovered.
  { method: 'POST', path: '/api/admin/login', secure: true, async handle(c) {
    const b = parse(z.object({ email, password: z.string().max(128) }), c.body);
    await limit(`admin:ip:${c.ip}`, 10, 900); await limit(`admin:email:${b.email}`, 5, 900);
    await db()`update admin_users set failed_count = 0, locked_until = null where email = ${b.email} and locked_until < now()`;
    const [a] = await db()`select id, password_hash, status, locked_until from admin_users where email = ${b.email}`;
    if (!a) { await burnPasswordTime(b.password); return { ok: true }; }
    if (a.status !== 'active' || (a.locked_until && new Date(a.locked_until) > new Date())) return { ok: true };
    if (!(await verifyPassword(a.password_hash, b.password))) {
      await db()`update admin_users set failed_count = failed_count + 1, locked_until = case when failed_count + 1 >= 5 then now() + interval '30 minutes' else locked_until end where id = ${a.id}`;
      return { ok: true };
    }
    await issueOtp(b.email, 'admin_login');      // mandatory emailed code on EVERY sign-in
    return { ok: true };
  } },

  // Step 2: the emailed code opens a 30-minute session.
  { method: 'POST', path: '/api/admin/verify', secure: true, async handle(c) {
    const b = parse(z.object({ email, code: z.string().regex(/^\d{6}$/) }), c.body);
    await limit(`admin:verify:${b.email}`, 10, 900);
    await checkOtp(b.email, 'admin_login', b.code);
    const [a] = await db()`select id, role from admin_users where email = ${b.email} and status = 'active'`;
    if (!a) throw new HttpError(400, 'invalid_code');
    await db()`update admin_users set failed_count = 0, locked_until = null where id = ${a.id}`;
    const token = await createAdminSession(a.id, c.ip, c.ua);
    await audit({ adminId: a.id, ip: c.ip }, 'admin.login', {});
    c.res.setHeader('Set-Cookie', adminCookie(token, ADMIN_TTL));
    return { token, role: a.role, expiresIn: ADMIN_TTL };
  } },

  // Survives a page refresh. Same 30-minute session, never extended.
  { method: 'POST', path: '/api/admin/resume', async handle(c) {
    if (c.req.headers['x-zv-csrf'] !== '1' || c.req.headers.origin !== env.APP_ORIGIN) throw new HttpError(403, 'csrf');
    const token = cookie(c.req, 'zv_admin');
    if (!token) throw new HttpError(401, 'unauthenticated');
    c.req.headers.authorization = `Bearer ${token}`;
    await authenticateAdmin(c, []);
    return { token, role: c.adminRole };
  } },
  { method: 'GET', path: '/api/admin/me', admin: ALL, async handle(c) { return { email: c.adminEmail, role: c.adminRole }; } },
  { method: 'POST', path: '/api/admin/logout', admin: ALL, async handle(c) { await db()`update admin_sessions set revoked_at = now() where id = ${c.adminSession!}`; c.res.setHeader('Set-Cookie', adminCookie('', 0)); return { ok: true }; } },

  { method: 'GET', path: '/api/admin/settings', admin: ALL, async handle(c) {
    const rows = await db()`select key, (value #>> '{}') as value from system_settings where key = any(${SETTINGS.map((d) => d.key)})`;
    const cur = new Map(rows.map((r) => [r.key, Number(r.value)]));
    return { settings: SETTINGS.map((d) => ({ ...d, value: cur.get(d.key) ?? null, editable: d.roles.includes(c.adminRole!) })) };
  } },

  // Sensitive action: needs a fresh code emailed to the admin, on top of the session.
  { method: 'POST', path: '/api/admin/step-up', admin: ALL, async handle(c) { await issueOtp(c.adminEmail!, 'admin_action'); return { ok: true }; } },

  { method: 'PUT', path: '/api/admin/settings', admin: ['super_admin', 'finance'], secure: true, async handle(c) {
    const b = parse(z.object({ changes: z.record(z.string(), z.number()).refine((o) => Object.keys(o).length > 0 && Object.keys(o).length <= 20), code: z.string().regex(/^\d{6}$/) }), c.body);
    await limit(`admin:settings:${c.adminId}`, 10, 900);
    const checked = Object.entries(b.changes).map(([k, v]) => ({ k, r: validateSetting(k, v, c.adminRole!) }));
    const bad = checked.filter((x) => !x.r.ok);
    if (bad.length) throw new HttpError(400, 'invalid_setting', 'Some values were rejected.', { fields: bad.map((x) => `${x.k}:${(x.r as any).reason}`) });
    await checkOtp(c.adminEmail!, 'admin_action', b.code);
    const sql = db();
    await sql.begin(async (tx) => {
      for (const { k, r } of checked) {
        const [old] = await tx`select value from system_settings where key = ${k} for update`;
        await tx`insert into system_settings (key, value, updated_at) values (${k}, ${(r as any).value}, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`;
        await tx`insert into audit_logs (actor_type, actor_id, action, target, meta, ip) values ('admin', ${c.adminId!}, 'settings.changed', ${k}, ${tx.json({ before: old ? old.value : null, after: (r as any).value })}, ${c.ip === 'unknown' ? null : c.ip})`;
      }
    });
    return { ok: true, changed: Object.keys(b.changes) };
  } },
];
