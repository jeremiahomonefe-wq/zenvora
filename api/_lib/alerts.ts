import webpush from 'web-push';
import { db } from './db.js';
import { env } from './env.js';
import { describe } from './notify-text.js';
import { alertMail, sendMail } from './mail.js';
import { log } from './log.js';

// Only real browser push services: a subscription URL is user input and we make requests to it.
export const PUSH_HOST = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

export async function pushPending() {
  const pub = process.env.VAPID_PUBLIC_KEY?.trim(), priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return;
  const sql = db();
  const claimed = await sql`update notifications set pushed_at = now() where id in (select id from notifications where pushed_at is null and created_at > now() - interval '1 day' order by created_at limit 10 for update skip locked) returning user_id, kind, data`;
  for (const n of claimed) {
    const subs = await sql`select p.endpoint, p.p256dh, p.auth from push_subscriptions p join user_sessions s on s.id = p.session_id where p.user_id = ${n.user_id} and s.revoked_at is null and s.expires_at > now()`;
    const d = describe({ kind: n.kind, data: n.data });
    await Promise.all(subs.map((s) => webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: d.title, body: d.body }),
      { vapidDetails: { subject: env.APP_ORIGIN, publicKey: pub, privateKey: priv }, timeout: 4000 })
      .catch(async (e) => { if (e?.statusCode === 404 || e?.statusCode === 410) await sql`delete from push_subscriptions where endpoint = ${s.endpoint}`; else log('warn', 'push_failed', { status: e?.statusCode }); })));
  }
}

/** One email per batch of new problems. Each problem is reported once. */
export async function alertTeam() {
  const sql = db();
  const fresh = await sql`insert into team_alerts (key)
    select 'tx:' || reference || ':' || status from transactions where status = 'REQUIRES_REVIEW' or (status = 'UNKNOWN' and created_at < now() - interval '10 minutes') or (status = 'FAILED' and created_at > now() - interval '2 days')
    union all select 'hook:' || id from webhook_events where status = 'failed'
    on conflict do nothing returning key`;
  if (!fresh.length) return;
  const admins = await sql`select email from admin_users where status = 'active' and role in ('super_admin','operations','finance') limit 10`;
  const list = fresh.slice(0, 10).map((r) => r.key.split(':').slice(1).join(' ')).join(', ');
  const title = `Zenvora: ${fresh.length} payment issue${fresh.length > 1 ? 's' : ''} to check`;
  try { for (const a of admins) await sendMail(a.email, title, alertMail(title, `${list}. Sign in to the admin dashboard to review.`)); }
  catch { await sql`delete from team_alerts where key in ${sql(fresh.map((r) => r.key))}`; } // try again on the next run
}
