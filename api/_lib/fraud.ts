import { db } from './db.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { limit } from './ratelimit.js';

/**
 * Checked before money leaves an account. A match opens a flag and holds every way out
 * until a person clears it in the admin dashboard (a clearance lasts 24 hours).
 */
export async function assertOutflow(userId: string, kobo: bigint, idem: string) {
  const sql = db();
  // a retry of a payment already made moves nothing, so it is neither counted nor held
  if ((await sql`select 1 from transactions where user_id = ${userId} and idempotency_key = ${idem}`).length) return;
  const [f] = await sql`select status, decided_at from fraud_flags where user_id = ${userId} order by created_at desc limit 1`;
  if (f?.status === 'open' || f?.status === 'confirmed') throw new HttpError(403, 'held_for_review');
  if (f?.status === 'cleared' && Date.now() - new Date(f.decided_at).getTime() < 86400_000) return;
  const rows = await sql`select key, (value #>> '{}')::bigint::text as v from system_settings where key like 'fraud.%'`;
  const large = BigInt(rows.find((r) => r.key === 'fraud.large_kobo')?.v ?? '20000000'), max = Number(rows.find((r) => r.key === 'fraud.max_outflows_10m')?.v ?? 5);
  const [s] = await sql`select
      (select coalesce(sum(amount), 0)::text from transactions where user_id = ${userId} and asset = 'NGN' and type in ('withdrawal','bill','transfer') and status not in ('FAILED','CANCELLED','EXPIRED','REVERSED') and created_at > now() - interval '1 hour') as recent_out,
      (select coalesce(sum(amount), 0)::text from transactions where user_id = ${userId} and type in ('deposit','transfer_in') and status = 'SUCCESSFUL' and created_at > now() - interval '1 hour') as recent_in,
      (select count(*)::int from transactions where user_id = ${userId} and type in ('withdrawal','crypto_withdrawal','bill','transfer') and status not in ('FAILED','CANCELLED','EXPIRED','REVERSED') and created_at > now() - interval '10 minutes') as outs,
      exists (select 1 from user_sessions us join user_devices d on d.id = us.device_id where us.user_id = ${userId} and us.revoked_at is null and d.first_seen_at > now() - interval '24 hours'
              and exists (select 1 from users u where u.id = ${userId} and u.created_at < now() - interval '7 days')) as new_device`;
  const rule = s.outs >= max ? 'many_payments_quickly'
    : BigInt(s.recent_in) >= large && (BigInt(s.recent_out) + kobo) * 2n >= large ? 'large_money_in_then_out'
    : s.new_device && kobo >= large ? 'large_payment_from_new_device' : null;
  if (!rule) return limit(`outflow:${userId}`, max * 3, 600); // atomic, so a burst of parallel requests cannot all pass
  await sql`insert into fraud_flags (user_id, rule, detail) values (${userId}, ${rule}, ${sql.json({ kobo: kobo.toString(), recentIn: s.recent_in, outflows: s.outs })}) on conflict do nothing`;
  log('warn', 'fraud_hold', { rule });
  throw new HttpError(403, 'held_for_review');
}
