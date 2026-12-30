import { db } from './db.js';
import { describe } from './notify-text.js';
import { alertMail, sendMail } from './mail.js';
import { log } from './log.js';
import { alertTeam, pushPending } from './alerts.js';

// Notifications are created by trusted backend events only (database trigger for transactions, this helper for the rest).
export async function notify(userId: string, kind: 'security' | 'support' | 'reward' | 'price_alert' | 'system', data: Record<string, unknown>, opts: { email?: boolean } = {}) {
  const sql = db();
  const [n] = await sql`insert into notifications (user_id, kind, data) values (${userId}, ${kind}, ${sql.json(data as never)}) returning id`;
  if (opts.email !== false) await sql`insert into email_outbox (notification_id) values (${n.id})`;
  return n.id as string;
}

// Emails are sent from an outbox, never inside a money transaction. Called after requests, webhooks and the daily cron.
// Each row is claimed with SKIP LOCKED so two instances never send the same email.
export async function flushOutbox(max = 3) {
  const sql = db();
  // best effort, and never allowed to block email
  await pushPending().catch((e) => log('warn', 'push_sweep_failed', { e: String((e as Error).message) }));
  await import('./sweep.js').then((m) => m.periodicChecks()).catch((e) => log('warn', 'sweep_skipped', { e: String((e as Error).message) }));
  await alertTeam().catch((e) => log('warn', 'team_alert_failed', { e: String((e as Error).message) }));
  const claimed = await sql`update email_outbox set attempts = attempts + 1 where id in
    (select id from email_outbox where status = 'pending' and attempts < 5 order by created_at limit ${max} for update skip locked) returning id, notification_id, attempts`;
  for (const o of claimed) {
    const [n] = await sql`select n.kind, n.data, u.email, coalesce(p.email_transactions, true) as et from notifications n
      join users u on u.id = n.user_id left join notification_preferences p on p.user_id = n.user_id where n.id = ${o.notification_id}`;
    try {
      if (!n || (n.kind === 'transaction' && !n.et)) { await sql`update email_outbox set status = 'skipped' where id = ${o.id}`; continue; }
      const d = describe({ kind: n.kind, data: n.data });
      await sendMail(n.email, d.title, alertMail(d.title, d.body));
      await sql`update email_outbox set status = 'sent', sent_at = now(), last_error = null where id = ${o.id}`;
    } catch (e) {
      log('error', 'email_send_failed', { attempt: o.attempts, e: String((e as Error).message) });
      await sql`update email_outbox set last_error = ${String((e as Error).message).slice(0, 200)}, status = ${o.attempts >= 5 ? 'failed' : 'pending'} where id = ${o.id}`;
    }
  }
  return claimed.length;
}
