// Anchor and Quidax sign the RAW body, so this function reads the raw stream.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash } from 'node:crypto';
import { db } from './_lib/db.js';
import { env } from './_lib/env.js';
import { log } from './_lib/log.js';
import { verifyAnchorWebhook } from './_lib/anchor.js';
import { verifyQuidaxWebhook } from './_lib/quidax.js';
import { syncTransaction, type Tx } from './_lib/payments.js';
import { creditDeposit } from './_lib/crypto.js';
import { creditPayIn } from './_lib/deposits.js';
import { flushOutbox } from './_lib/notify.js';

export const config = { api: { bodyParser: false } };
const readRaw = async (req: VercelRequest) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts).toString('utf8'); };
const tx = async (where: any) => (await db()`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions where ${where} limit 1`)[0] as Tx | undefined;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const provider = req.url?.includes('anchor') || req.headers['x-anchor-signature'] ? 'anchor' : 'quidax';
  const raw = await readRaw(req);
  const good = provider === 'anchor' ? verifyAnchorWebhook(env.ANCHOR_WEBHOOK_TOKEN, raw, req.headers['x-anchor-signature']) : verifyQuidaxWebhook(env.QUIDAX_WEBHOOK_SECRET, raw, req.headers['quidax-signature']);
  if (!good) return res.status(401).json({ error: 'bad_signature' });
  let p: any; try { p = JSON.parse(raw); } catch { return res.status(400).json({ error: 'bad_json' }); }
  const sql = db();
  const event = String(provider === 'anchor' ? p.data?.type : p.event);
  const key = provider === 'anchor' && p.data?.id ? String(p.data.id) : createHash('sha256').update(raw).digest('hex');
  const [ev] = await sql`insert into webhook_events (provider, event_key, event_type, payload) values (${provider}, ${key}, ${event}, ${sql.json(p)})
    on conflict (provider, event_key) do update set attempts = webhook_events.attempts + 1 returning id, status`;
  if (ev.status === 'processed' || ev.status === 'ignored') return res.status(200).json({ received: true });
  try {
    let note: string | null = null;
    if (provider === 'anchor') {
      const rel = p.data?.relationships ?? {};
      if (event === 'payin.received' && rel.payIn?.data?.id) {
        const r = await creditPayIn(String(rel.payIn.data.id));
        if (!['credited', 'already_credited'].includes(r)) note = r;
      } else if (event.startsWith('nip.transfer.') && rel.transfer?.data?.id) {
        const t = await tx(sql`type = 'withdrawal' and metadata->>'transfer_id' = ${String(rel.transfer.data.id)}`);
        if (!t) note = 'unmatched';
        else if (event === 'nip.transfer.reversed' && t.status === 'SUCCESSFUL') await sql`select flag_review(${t.id}, 'webhook', 'transfer_reversed')`;
        else await syncTransaction(t);
      } else note = 'unhandled_event';
    } else if (event.startsWith('deposit.')) {
      const r = await creditDeposit(String(p.data?.user?.id ?? ''), String(p.data?.id ?? ''), key);
      if (!['credited', 'duplicate', 'not_final'].includes(r)) note = r;
    } else if (event.startsWith('withdraw.')) {
      const t = await tx(sql`type = 'crypto_withdrawal' and reference = ${String(p.data?.reference ?? '')}`);
      if (t) await syncTransaction(t); else note = 'unmatched'; // sweeps land here too
    } else if (event.startsWith('swap_transaction.')) {
      const t = await tx(sql`type in ('buy','sell') and (metadata->>'swap_id' = ${String(p.data?.id ?? '')} or metadata->>'bitnob_quote_id' = ${String(p.data?.swap_quotation?.id ?? '')})`);
      if (t) await syncTransaction(t); else note = 'unmatched';
    } else note = 'unhandled_event';
    if (note) log('warn', 'webhook_not_applied', { provider, event, note });
    await sql`update webhook_events set status = ${note ? 'ignored' : 'processed'}, processed_at = now(), error = ${note} where id = ${ev.id}`;
    await flushOutbox(5).catch(() => {});
    return res.status(200).json({ received: true });
  } catch (e) {
    await sql`update webhook_events set status = 'failed', error = ${String((e as Error).message).slice(0, 300)} where id = ${ev.id}`;
    return res.status(500).json({ error: 'processing_failed' }); // non-200: the provider retries
  }
}
