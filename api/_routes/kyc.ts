import { z } from 'zod';
import { db } from '../_lib/db.js';
import { env } from '../_lib/env.js';
import { HttpError, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { dojah } from '../_lib/dojah.js';
import { bvnIndex, encryptField } from '../_lib/secrets.js';
import { log } from '../_lib/log.js';
import { notify } from '../_lib/notify.js';
import { processReferral } from '../_lib/rewards.js';

export const kycRoutes: Route[] = [
  { method: 'GET', path: '/api/kyc', auth: true, async handle(c) {
    const [k] = await db()`select status from kyc_records where user_id = ${c.userId!}`;
    return { status: k?.status ?? 'none' };
  } },

  // BVN + selfie. Verified only when the face matches the BVN photo. The selfie is checked and thrown away, never stored or logged.
  { method: 'POST', path: '/api/kyc/bvn', auth: true, secure: true, async handle(c) {
    const b = parse(z.object({ bvn: z.string().regex(/^\d{11}$/), selfie: z.string().min(2000).max(300_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }), c.body);
    if (Buffer.from(b.selfie.slice(0, 8), 'base64')[0] !== 0xff) throw new HttpError(400, 'bad_image', 'Please take a clear JPEG photo.');   // JPEG magic bytes
    await limit(`kyc:user:${c.userId}`, 3, 86400); await limit(`kyc:ip:${c.ip}`, 10, 86400);                                              // BVN attempt limits
    const sql = db();
    const [have] = await sql`select status from kyc_records where user_id = ${c.userId!}`;
    if (have?.status === 'verified') throw new HttpError(409, 'already_verified');
    const idx = bvnIndex(b.bvn);
    const [dup] = await sql`select user_id from kyc_records where bvn_index = ${idx} and user_id <> ${c.userId!}`;
    if (dup) throw new HttpError(409, 'bvn_in_use', 'This BVN is already linked to another account.');
    const [{ conf }] = await sql`select (value #>> '{}')::int as conf from system_settings where key = 'kyc.min_selfie_confidence'`;
    const r = await dojah({ secret: env.DOJAH_SECRET_KEY, appId: env.DOJAH_APP_ID, base: process.env.DOJAH_BASE }).verifyBvnSelfie({ bvn: b.bvn, selfieBase64: b.selfie, threshold: conf });
    if (r.outcome === 'config') { log('error', 'dojah_config_or_balance'); throw new HttpError(503, 'kyc_unavailable', 'Verification is temporarily unavailable.'); }
    if (r.outcome === 'unavailable') throw new HttpError(503, 'kyc_unavailable', 'Verification is temporarily unavailable. Try again shortly.');
    if (['not_found', 'bad_image', 'no_match'].includes(r.outcome)) await sql`insert into audit_logs (actor_type, actor_id, action, meta) values ('user', ${c.userId!}, 'kyc.failed', ${sql.json({ reason: r.outcome })})`;
    if (r.outcome === 'not_found') throw new HttpError(400, 'bvn_not_found');
    if (r.outcome === 'bad_image') throw new HttpError(400, 'bad_image', 'We could not read that photo. Use good light and face the camera.');
    if (r.outcome === 'no_match') throw new HttpError(400, 'selfie_no_match', 'Your photo did not match the BVN record. Try again in good light.');
    const fullName = `${r.firstName} ${r.lastName}`.toUpperCase();        // from the BVN record, not typed by the customer
    try {
      await sql.begin(async (tx) => {
        await tx`insert into kyc_records (user_id, status, verified_full_name_enc, bvn_enc, bvn_index, provider, selfie_confidence, verified_at)
          values (${c.userId!}, 'verified', ${encryptField(fullName, `kyc:name:${c.userId}`)}, ${encryptField(b.bvn, `kyc:bvn:${c.userId}`)}, ${idx}, 'dojah', ${r.confidence!}, now())
          on conflict (user_id) do update set status = 'verified', verified_full_name_enc = excluded.verified_full_name_enc, bvn_enc = excluded.bvn_enc, bvn_index = excluded.bvn_index, provider = 'dojah', selfie_confidence = excluded.selfie_confidence, verified_at = now()`;
        await tx`update kyc_records set profile_enc = ${encryptField(JSON.stringify(r.profile ?? {}), `kyc:profile:${c.userId}`)} where user_id = ${c.userId!}`;
        await tx`update user_profiles set full_name = ${fullName} where user_id = ${c.userId!}`;
        await tx`insert into audit_logs (actor_type, actor_id, action) values ('user', ${c.userId!}, 'kyc.verified')`;
      });
    } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'bvn_in_use'); throw e; }
    await notify(c.userId!, 'security', { event: 'kyc_verified' });
    await processReferral(c.userId!).catch(() => {});
    return { status: 'verified' };
  } },
];
