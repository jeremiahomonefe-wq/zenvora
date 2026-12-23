// Second (and last, for now) serverless function: Bitnob signs the RAW body, so this one reads the raw stream.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash } from 'node:crypto';
import { db } from './_lib/db.js';
import { env } from './_lib/env.js';
import { log } from './_lib/log.js';
import { verifyBitnobWebhook } from './_lib/bitnob.js';
import { syncTransaction, type Tx } from './_lib/payments.js';
import { creditDeposit } from './_lib/crypto.js';
import { flushOutbox } from './_lib/notify.js';

export const config = { api: { bodyParser: false } };
const readRaw = async (req: VercelRequest) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts).toString('utf8'); };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const raw = await readRaw(req);
  if (!verifyBitnobWebhook(env.BITNOB_WEBHOOK_SECRET, raw, req.headers['x-bitnob-signature'])) return res.status(401).json({ error: 'bad_signature' });
  let p: any; try { p = JSON.parse(raw); } catch { return res.status(400).json({ error: 'bad_json' }); }
  const sql = db();
  const key = String(p.event_id ?? p.id ?? createHash('sha256').update(raw).digest('hex'));   // dedupe on event_id
  const [ev] = await sql`insert into webhook_events (provider, event_key, event_type, payload) values ('bitnob', ${key}, ${String(p.event ?? p.type ?? 'unknown')}, ${sql.json(p)})
    on conflict (provider, event_key) do update set attempts = webhook_events.attempts + 1 returning id, status`;
  if (ev.status === 'processed' || ev.status === 'ignored') return res.status(200).json({ received: true });
  try {
    const event = String(p.event ?? p.type ?? '');
    let status: 'processed' | 'ignored' = 'processed', note: string | null = null;
    if (event === 'deposit.success') {
      const code = await creditDeposit(p.data, key);               // signed by Bitnob: credits once per address+chain+currency+hash
      if (!['credited', 'duplicate'].includes(code)) { status = 'ignored'; note = code; log('warn', 'bitnob_deposit_not_credited', { code }); }
    } else {
      const ref = String(p.data?.reference ?? p.reference ?? p.data?.order?.reference ?? '');
      const [tx] = ref ? await sql`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions where reference = ${ref} and type in ('buy','sell','crypto_withdrawal')` : [];
      if (tx) await syncTransaction(tx as Tx);                    // Bitnob's own answer decides; the webhook only triggers the check
      else { status = 'ignored'; log('warn', 'bitnob_webhook_unmatched', { event }); }
    }
    await sql`update webhook_events set status = ${status}, processed_at = now(), error = ${note} where id = ${ev.id}`;
    await flushOutbox(5).catch(() => {});
    return res.status(200).json({ received: true });
  } catch (e) {
    await sql`update webhook_events set status = 'failed', error = ${String((e as Error).message).slice(0, 300)} where id = ${ev.id}`;
    return res.status(500).json({ error: 'processing_failed' });   // non-200: Bitnob retries
  }
}
