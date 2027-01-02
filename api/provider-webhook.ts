// Provider webhooks. The raw body is read for hashing and parsing.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash } from 'node:crypto';
import { env } from './_lib/env.js';
import { verifyBreetWebhook } from './_lib/breet.js';
import { applyEvent } from './_lib/events.js';
import { report } from './_lib/monitor.js';
import { later } from './_lib/later.js';
import { safeEq } from './_lib/secrets.js';
import { flushOutbox } from './_lib/notify.js';

export const config = { api: { bodyParser: false } };
const readRaw = async (req: VercelRequest) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts).toString('utf8'); };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const url = new URL(req.url ?? '/', 'http://x');
  const provider = url.pathname.includes('safehaven') || url.searchParams.has('token') ? 'safehaven' : 'breet';
  const raw = await readRaw(req);
  const good = provider === 'safehaven' ? safeEq(url.searchParams.get('token') ?? '', env.SAFEHAVEN_WEBHOOK_TOKEN) : verifyBreetWebhook(env.BREET_WEBHOOK_SECRET, req.headers['x-webhook-secret']);
  if (!good) return res.status(401).json({ error: 'bad_signature' });
  let p: any; try { p = JSON.parse(raw); } catch { return res.status(400).json({ error: 'bad_json' }); }
  // one event per session and stage; a later stage of the same transfer is a different event
  const key = provider === 'breet' ? String(p.eventId ?? '') || createHash('sha256').update(raw).digest('hex')
    : `${p.eventType ?? p.type ?? 'bill'}:${p.data?.sessionId ?? createHash('sha256').update(raw).digest('hex')}:${p.data?.status ?? ''}`;
  try {
    await applyEvent(provider, p, key);
    later(flushOutbox(5));
    return res.status(200).json({ received: true });
  } catch (e) {
    await report(e, { where: 'webhook', provider });
    return res.status(500).json({ error: 'processing_failed' }); // non-200: the provider retries
  }
}
