// One place that applies a provider event, whether it arrived by webhook or was found by the sweep.
import { db } from './db.js';
import { log } from './log.js';
import { syncTransaction, type Tx } from './payments.js';
import { creditTrade } from './crypto.js';
import { creditPayIn } from './deposits.js';

const tx = async (where: any) => (await db()`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions where ${where} limit 1`)[0] as Tx | undefined;

/** Returns 'done', 'seen', or 'ignored'. Throws if it should be retried. */
export async function applyEvent(provider: 'anchor' | 'breet', p: any, key: string): Promise<'done' | 'seen' | 'ignored'> {
  const sql = db();
  const e = provider === 'anchor' ? (p.data ?? p) : p;
  const event = String(provider === 'anchor' ? e.type : p.event);
  const [ev] = await sql`insert into webhook_events (provider, event_key, event_type, payload) values (${provider}, ${key}, ${event}, ${sql.json(p)})
    on conflict (provider, event_key) do update set attempts = webhook_events.attempts + 1 returning id, status`;
  if (ev.status === 'processed' || ev.status === 'ignored') return 'seen';
  try {
    let note: string | null = null;
    if (provider === 'anchor') {
      const rel = e.relationships ?? {};
      if (event === 'payin.received' && rel.payIn?.data?.id) {
        const r = await creditPayIn(String(rel.payIn.data.id));
        if (!['credited', 'already_credited'].includes(r)) note = r;
      } else if (event.startsWith('nip.transfer.') && rel.transfer?.data?.id) {
        const t = await tx(sql`type = 'withdrawal' and metadata->>'transfer_id' = ${String(rel.transfer.data.id)}`);
        if (!t) note = 'unmatched';
        else if (event === 'nip.transfer.reversed' && t.status === 'SUCCESSFUL') await sql`select flag_review(${t.id}, 'webhook', 'transfer_reversed')`;
        else await syncTransaction(t);
      } else if (event.startsWith('bills.') && rel.bill?.data?.id) {
        const t = await tx(sql`type = 'bill' and metadata->>'bill_id' = ${String(rel.bill.data.id)}`);
        if (t) await syncTransaction(t); else note = 'unmatched';
      } else note = 'unhandled_event';
    } else if (event === 'trade.completed') {
      const r = await creditTrade(String(p.id ?? ''), key);
      if (!['credited', 'duplicate', 'not_final'].includes(r)) note = r;
    } else if (event.startsWith('withdrawal.')) {
      const t = await tx(sql`type = 'crypto_withdrawal' and reference = ${String(p.externalId ?? '')}`);
      if (t) await syncTransaction(t); else note = 'unmatched';
    } else note = 'unhandled_event';
    if (note) log('warn', 'event_not_applied', { provider, event, note });
    await sql`update webhook_events set status = ${note ? 'ignored' : 'processed'}, processed_at = now(), error = ${note} where id = ${ev.id}`;
    return note ? 'ignored' : 'done';
  } catch (err) {
    await sql`update webhook_events set status = 'failed', error = ${String((err as Error).message).slice(0, 300)} where id = ${ev.id}`;
    throw err;
  }
}
