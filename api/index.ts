import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { env } from './_lib/env.js';
import { HttpError, RAW, clientIp, matchRoute, type Ctx, type Route } from './_lib/http.js';
import { flushOutbox } from './_lib/notify.js';
import { limit } from './_lib/ratelimit.js';
import { authenticate } from './_lib/session.js';
import { openEnvelope, type Opened } from './_lib/channel.js';
import { log } from './_lib/log.js';
import { describe } from './_lib/messages.js';
import { payment2Routes } from './_routes/payments2.js';
import { report } from './_lib/monitor.js';
import { insightRoutes } from './_routes/insights.js';
import { extraRoutes } from './_routes/extras.js';
import { adminPageRoutes } from './_routes/adminPages.js';
import { assertServiceOn } from './_lib/services.js';
import { db } from './_lib/db.js';
import { later } from './_lib/later.js';
import { safeEq } from './_lib/secrets.js';
import { health } from './_lib/health.js';
import { authRoutes } from './_routes/auth.js';
import { accountRoutes } from './_routes/account.js';
import { systemRoutes } from './_routes/system.js';
import { walletRoutes } from './_routes/wallet.js';
import { tradeRoutes } from './_routes/trades.js';
import { kycRoutes } from './_routes/kyc.js';
import { cryptoRoutes } from './_routes/crypto.js';
import { adminRoutes } from './_routes/admin.js';
import { engagementRoutes } from './_routes/engagement.js';
import { adminOpsRoutes } from './_routes/adminOps.js';
import { closureRoutes } from './_routes/closure.js';
import { authenticateAdmin } from './_lib/admin.js';

const routes: Route[] = [...systemRoutes, ...authRoutes, ...accountRoutes, ...walletRoutes, ...tradeRoutes, ...kycRoutes, ...cryptoRoutes, ...adminRoutes, ...engagementRoutes, ...adminOpsRoutes, ...closureRoutes, ...adminPageRoutes, ...extraRoutes, ...insightRoutes, ...payment2Routes];

// One serverless function serves the whole API (1 of the 12 allowed on the free plan).
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const rid = randomUUID();
  res.setHeader('x-request-id', rid);
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  const origin = req.headers.origin;
  if (origin && origin === env.APP_ORIGIN) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('access-control-allow-headers', 'content-type, authorization, x-zv-csrf');
    res.setHeader('vary', 'origin');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/\/$/, '');
  if (path === '/api/health') return health(res, !!process.env.CRON_SECRET && safeEq(String(req.headers.authorization ?? ''), `Bearer ${process.env.CRON_SECRET.trim()}`)); // before rate limiting, which itself needs the database
  let opened: Opened | undefined;
  const started = Date.now();
  // Best effort: a logging problem (or a missing migration) must never fail the request.
  const record = async (status: number, errorCode: string | null, ip: string) => {
    if (req.method === 'GET' && status < 400) return;
    await Promise.resolve(db()`insert into api_logs (method, path, status, ms, code, request_id, ip) values (${req.method!}, ${path.slice(0, 200)}, ${status}, ${Date.now() - started}, ${errorCode}, ${rid}, ${ip})`).catch(() => {});
  };
  try {
    const m = matchRoute(routes, req.method!, path);
    if (!m) throw new HttpError(404, 'not_found');
    const route = m.route;
    const c: Ctx = { req, res, ip: clientIp(req), ua: String(req.headers['user-agent'] ?? '').slice(0, 300), body: req.body, params: m.params };
    if (!route.webhook) await limit(`ip:${c.ip}`, 120, 60); // providers send bursts from a few IPs: never rate-limit webhooks
    if (route.auth) await authenticate(c);
    if (route.admin) await authenticateAdmin(c, route.admin);
    await assertServiceOn(req.method!, path);
    if (route.secure) { opened = await openEnvelope(req.method!, path, req.body); c.body = opened.data; }
    const out = await route.handle(c);
    if ((req.method !== 'GET' && path !== '/api/channel/handshake') || route.webhook) later(flushOutbox(3)); // emails, push and checks run after the reply is sent
    if (out === RAW) return;
    later(record(200, null, c.ip));
    return res.status(200).json(opened ? opened.seal(out) : out);
  } catch (e) {
    const err = e instanceof HttpError ? e : new HttpError(500, 'internal_error');
    if (!(e instanceof HttpError)) log('error', 'unhandled', { rid, path, e: String((e as Error)?.stack ?? e).split('\n')[0] });
    later(record(err.status, err.code, clientIp(req)));
    if (err.status >= 500 && err.code !== 'service_paused') later(report(e, { path: path.replace(/[0-9a-f-]{16,}/gi, ':id') }));
    if (err.extra?.retryAfter) res.setHeader('retry-after', String(err.extra.retryAfter));
    return res.status(err.status).json({ error: { code: err.code, message: err.message === err.code ? describe(err.code, err.extra) : err.message, requestId: rid, ...(err.extra?.fields ? { fields: err.extra.fields } : {}) } });
  }
}
