// Anchor and Quidax sign the RAW body, so this function reads the raw stream.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash } from 'node:crypto';
import { env } from './_lib/env.js';
import { verifyAnchorWebhook } from './_lib/anchor.js';
import { verifyBreetWebhook } from './_lib/breet.js';
import { applyEvent } from './_lib/events.js';
import { report } from './_lib/monitor.js';
import { later } from './_lib/later.js';
import { flushOutbox } from './_lib/notify.js';

export const config = { api: { bodyParser: false } };
const readRaw = async (req: VercelRequest) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts).toString('utf8'); };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const provider = req.url?.includes('anchor') || req.headers['x-anchor-signature'] ? 'anchor' : 'breet';
  const raw = await readRaw(req);
  const good = provider === 'anchor' ? verifyAnchorWebhook(env.ANCHOR_WEBHOOK_TOKEN, raw, req.headers['x-anchor-signature']) : verifyBreetWebhook(env.BREET_WEBHOOK_SECRET, req.headers['x-webhook-secret']);
  if (!good) return res.status(401).json({ error: 'bad_signature' });
  let p: any; try { p = JSON.parse(raw); } catch { return res.status(400).json({ error: 'bad_json' }); }
  const key = String((provider === 'breet' ? p.eventId : p.data?.id) ?? '') || createHash('sha256').update(raw).digest('hex');
  try {
    await applyEvent(provider, p, key);
    later(flushOutbox(5));
    return res.status(200).json({ received: true });
  } catch (e) {
    await report(e, { where: 'webhook', provider });
    return res.status(500).json({ error: 'processing_failed' }); // non-200: the provider retries
  }
}
