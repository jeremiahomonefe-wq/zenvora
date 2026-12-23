import { db } from './db.js';
import { HttpError } from './http.js';
import { verifyPin } from './secrets.js';

// Call before any PIN-gated action (withdrawals, payout-account changes). Locks after the configured failures.
export async function assertPin(userId: string, pin: string) {
  const sql = db();
  const [cfg] = await sql`select (select value::int from system_settings where key = 'pin.max_attempts') as max, (select value::int from system_settings where key = 'pin.lock_minutes') as mins`;
  const [s] = await sql`select pin_hash, pin_failed_count, pin_locked_until from user_security where user_id = ${userId}`;
  if (!s?.pin_hash) throw new HttpError(403, 'pin_not_set');
  if (s.pin_locked_until && new Date(s.pin_locked_until) > new Date()) throw new HttpError(423, 'pin_locked');
  if (await verifyPin(s.pin_hash, pin)) { await sql`update user_security set pin_failed_count = 0 where user_id = ${userId}`; return; }
  const [u] = await sql`
    update user_security set pin_failed_count = pin_failed_count + 1,
      pin_locked_until = case when pin_failed_count + 1 >= ${cfg.max} then now() + ${cfg.mins + ' minutes'}::interval else pin_locked_until end
    where user_id = ${userId} returning pin_failed_count`;
  throw new HttpError(u.pin_failed_count >= cfg.max ? 423 : 403, u.pin_failed_count >= cfg.max ? 'pin_locked' : 'pin_invalid');
}
