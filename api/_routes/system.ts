import { db } from '../_lib/db.js';
import { env } from '../_lib/env.js';
import { HttpError, type Route } from '../_lib/http.js';
import { handshake } from '../_lib/channel.js';
import { safeEq } from '../_lib/secrets.js';
import { reconcileOpen } from '../_lib/payments.js';
import { flushOutbox } from '../_lib/notify.js';
import { processAllReferrals } from '../_lib/rewards.js';
import { runReconciliation } from '../_lib/recon.js';
import { getPrice } from '../_lib/prices.js';

export const systemRoutes: Route[] = [
  { method: 'POST', path: '/api/channel/handshake', async handle(c) { return handshake(c.body); } },
  // Daily job (the only cron on the free plan): cleanup plus checking any unfinished payments with the provider.
  { method: 'GET', path: '/api/cron', async handle(c) {
    if (!safeEq(String(c.req.headers.authorization ?? ''), `Bearer ${env.CRON_SECRET}`)) throw new HttpError(401, 'unauthorized');
    const sql = db();
    const n = await sql`delete from request_nonces where expires_at < now() returning 1`;
    const ch = await sql`delete from channel_sessions where expires_at < now() returning 1`;
    const o = await sql`delete from auth_otps where expires_at < now() - interval '1 day' returning 1`;
    const r = await sql`delete from rate_limits where window_start < now() - interval '1 day' returning 1`;
    await sql`delete from api_logs where created_at < now() - interval '14 days'`.catch(() => {});
    const { getPrice } = await import('../_lib/prices.js');
    for (const a of await sql`select code from assets where kind = 'crypto' and enabled`) await getPrice(a.code).catch(() => {});
    const { periodicChecks } = await import('../_lib/sweep.js');
    await periodicChecks(true).catch(() => {});
    const reconciled = await reconcileOpen();
    const step = async <T,>(f: () => Promise<T>) => f().catch((e) => ({ error: String((e as Error).message) }));
    const referrals = await step(() => processAllReferrals(50));
    const price = await step(() => getPrice('USDT'));                       // also evaluates price alerts
    const emails = await step(() => flushOutbox(25));
    const report = await step(async () => { const x = await runReconciliation('cron'); return { id: x.id, critical: x.summary.critical, attention: x.summary.attention }; });
    return { removed: { nonces: n.length, channels: ch.length, otps: o.length, rateLimits: r.length }, reconciled, referrals, price: 'priceKobo' in (price as object) ? 'ok' : price, emails, reconciliation: report };
  } },
];

// Optional: point a free external scheduler (for example cron-job.org) at this every few minutes so price alerts fire on time.
// The one built-in daily cron cannot check prices often enough on the free plan.
systemRoutes.push({ method: 'GET', path: '/api/cron/prices', async handle(c) {
  if (!safeEq(String(c.req.headers.authorization ?? ''), `Bearer ${env.CRON_SECRET}`)) throw new HttpError(401, 'unauthorized');
  const p = await getPrice('USDT'); const { periodicChecks } = await import('../_lib/sweep.js'); await periodicChecks().catch(() => {}); await flushOutbox(10); return { ok: true, stale: p.stale };
} });
