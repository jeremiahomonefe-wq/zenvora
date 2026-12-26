import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { alertMail, sendMail } from '../_lib/mail.js';
import { hashPin, verifyPassword } from '../_lib/secrets.js';
import { assertPin } from '../_lib/pin.js';
import { notify } from '../_lib/notify.js';

export const accountRoutes: Route[] = [
  { method: 'GET', path: '/api/me', auth: true, async handle(c) {
    const [r] = await db()`
      select u.email, p.username, p.level, (s.pin_hash is not null) as pin_set, s.payout_restricted_until, coalesce(k.status, 'none') as kyc_status
      from users u join user_profiles p on p.user_id = u.id join user_security s on s.user_id = u.id left join kyc_records k on k.user_id = u.id where u.id = ${c.userId!}`;
    return { email: r.email, username: r.username, level: r.level, kycStatus: r.kyc_status, pinSet: r.pin_set, payoutRestrictedUntil: r.payout_restricted_until };
  } },

  // Chosen once, after sign-up.
  { method: 'POST', path: '/api/me/username', auth: true, async handle(c) {
    const { username } = parse(z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/) }), c.body);
    let rows;
    try { rows = await db()`update user_profiles set username = ${username} where user_id = ${c.userId!} and username is null returning user_id`; }
    catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'username_taken'); throw e; }
    if (!rows.length) throw new HttpError(409, 'username_set');
    return { ok: true };
  } },

  // Create or change the transaction PIN. Changing it starts the withdrawal cooling-off period.
  { method: 'POST', path: '/api/security/pin', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ password: z.string().max(128), pin: z.string().regex(/^\d{4,6}$/), currentPin: z.string().regex(/^\d{4,6}$/).optional() }), c.body);
    await limit(`pinset:${c.userId}`, 5, 900);
    const [u] = await db()`select u.email, u.password_hash, s.pin_hash from users u join user_security s on s.user_id = u.id where u.id = ${c.userId!}`;
    if (!(await verifyPassword(u.password_hash, b.password))) throw new HttpError(403, 'invalid_credentials', 'Your password is incorrect.');
    const changing = !!u.pin_hash;
    if (changing) { if (!b.currentPin) throw new HttpError(400, 'current_pin_required'); await assertPin(c.userId!, b.currentPin); }
    const hash = await hashPin(b.pin);
    await db()`update user_security set pin_hash = ${hash}, pin_changed_at = now(), pin_failed_count = 0, pin_locked_until = null,
      payout_restricted_until = case when ${changing} then greatest(coalesce(payout_restricted_until, now()), now() + (select (value::int || ' hours')::interval from system_settings where key = 'payout.cooling_off_hours')) else payout_restricted_until end
      where user_id = ${c.userId!}`;
    await db()`insert into audit_logs (actor_type, actor_id, action, ip) values ('user', ${c.userId!}, ${changing ? 'security.pin_changed' : 'security.pin_created'}, ${c.ip === 'unknown' ? null : c.ip})`;
    await notify(c.userId!, 'security', { event: changing ? 'pin_changed' : 'pin_created' });
    return { ok: true, withdrawalsPausedHours: changing ? 24 : 0 };
  } },
];
