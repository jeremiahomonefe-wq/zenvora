import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { checkOtp } from '../_lib/otp.js';
import { notify } from '../_lib/notify.js';
import { verifyPassword } from '../_lib/secrets.js';

const blockers = async (userId: string) => {
  const sql = db(), out: string[] = [];
  if ((await sql`select 1 from ledger_accounts where owner_user_id = ${userId} and balance <> 0 limit 1`).length) out.push('You still have money in your wallet. Withdraw or spend it first.');
  if ((await sql`select 1 from transactions where user_id = ${userId} and status in ('INITIATED','PENDING','PROCESSING','UNKNOWN','REQUIRES_REVIEW') limit 1`).length) out.push('You have transactions that are not finished yet. Wait for them to complete.');
  return out;
};

export const closureRoutes: Route[] = [
  { method: 'GET', path: '/api/account/deletion-request', auth: true, async handle(c) {
    const [r] = await db()`select id, status, created_at, decision_note from account_deletion_requests where user_id = ${c.userId!} order by created_at desc limit 1`;
    return { request: r ?? null, blockers: await blockers(c.userId!) };
  } },
  { method: 'POST', path: '/api/account/deletion-request', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ password: z.string().max(128), reason: z.string().trim().max(300).optional() }), c.body);
    await limit(`delete:${c.userId}`, 3, 3600);
    const sql = db();
    const [u] = await sql`select password_hash from users where id = ${c.userId!}`;
    if (!(await verifyPassword(u.password_hash, b.password))) throw new HttpError(403, 'invalid_credentials', 'Your password is incorrect.');
    const bl = await blockers(c.userId!);
    if (bl.length) throw new HttpError(409, 'closure_blocked', bl.join(' '));
    try { await sql`insert into account_deletion_requests (user_id, reason) values (${c.userId!}, ${b.reason ?? null})`; }
    catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'already_requested'); throw e; }
    await notify(c.userId!, 'security', { event: 'deletion_requested' });
    return { ok: true };
  } },
  { method: 'POST', path: '/api/account/deletion-request/cancel', auth: true, async handle(c) {
    await db()`update account_deletion_requests set status = 'cancelled', decided_at = now() where user_id = ${c.userId!} and status = 'pending'`;
    return { ok: true };
  } },

  // Admin: compliance or super admin decides, with a fresh emailed code. Approval closes the account (see migration 0008).
  { method: 'GET', path: '/api/admin/deletions', admin: ['super_admin', 'compliance', 'operations', 'auditor'], async handle() {
    const rows = await db()`select r.id::text as id, r.status, r.reason, r.created_at, r.user_id::text as user_id, r.decision_note from account_deletion_requests r order by (r.status = 'pending') desc, r.created_at desc limit 100`;
    return { requests: rows };
  } },
  { method: 'POST', path: '/api/admin/deletions/:id/decide', admin: ['super_admin', 'compliance'], secure: true, async handle(c) {
    const id = parse(z.string().uuid(), c.params!.id), b = parse(z.object({ approve: z.boolean(), note: z.string().trim().min(5).max(300), code: z.string().regex(/^\d{6}$/) }), c.body);
    await checkOtp(c.adminEmail!, 'admin_action', b.code);
    const sql = db();
    const [r] = await sql`select user_id::text as user_id, status from account_deletion_requests where id = ${id}`;
    if (!r) throw new HttpError(404, 'not_found'); if (r.status !== 'pending') throw new HttpError(409, 'already_decided');
    if (!b.approve) await sql`update account_deletion_requests set status = 'rejected', decided_by = ${c.adminId!}, decided_at = now(), decision_note = ${b.note} where id = ${id}`;
    else {
      await notify(r.user_id, 'security', { event: 'account_closed' });      // queued before closing so the customer is told
      try { await sql`select close_account(${id}, ${c.adminId!}, ${b.note})`; }
      catch (e: any) { if (['balance_not_zero', 'open_transactions'].includes(e?.message)) throw new HttpError(409, e.message, 'The customer still has a balance or unfinished transactions.'); throw e; }
    }
    await sql`insert into audit_logs (actor_type, actor_id, action, target, meta) values ('admin', ${c.adminId!}, ${b.approve ? 'account.closed' : 'account.closure_rejected'}, ${r.user_id}, ${sql.json({ note: b.note })})`;
    return { ok: true };
  } },
];
