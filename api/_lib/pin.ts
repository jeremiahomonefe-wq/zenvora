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
  if (s.pin_locked_until) await sql`update user_security set pin_failed_count = 0, pin_locked_until = null where user_id = ${userId} and pin_locked_until <= now()`;
  // Claim the attempt BEFORE checking it, in one statement: parallel guesses cannot all slip past the limit.
  const [u] = await sql`update user_security set pin_failed_count = pin_failed_count + 1,
      pin_locked_until = case when pin_failed_count + 1 >= ${cfg.max} then now() + ${cfg.mins + ' minutes'}::interval else null end
    where user_id = ${userId} and (pin_locked_until is null or pin_locked_until <= now()) returning pin_failed_count`;
  if (!u) throw new HttpError(423, 'pin_locked');
  if (u.pin_failed_count <= cfg.max && await verifyPin(s.pin_hash, pin)) { await sql`update user_security set pin_failed_count = 0, pin_locked_until = null where user_id = ${userId}`; return; }
  throw new HttpError(u.pin_failed_count >= cfg.max ? 423 : 403, u.pin_failed_count >= cfg.max ? 'pin_locked' : 'pin_invalid');
}
