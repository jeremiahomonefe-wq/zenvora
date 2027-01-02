// One place that applies a provider event, whether it arrived by webhook or was found by the sweep.
import { db } from './db.js';
import { log } from './log.js';
import { syncTransaction, type Tx } from './payments.js';
import { creditTrade } from './crypto.js';
import { creditInward } from './deposits.js';

const tx = async (where: any) => (await db()`select id, reference, type, status, amount::text as amount, created_at::text as created_at from transactions where ${where} limit 1`)[0] as Tx | undefined;

/** Returns 'done', 'seen', or 'ignored'. Throws if it should be retried. */
export async function applyEvent(provider: 'safehaven' | 'breet', p: any, key: string): Promise<'done' | 'seen' | 'ignored'> {
  const sql = db();
  const event = String(provider === 'safehaven' ? (p.eventType ?? p.type) : p.event);
  const [ev] = await sql`insert into webhook_events (provider, event_key, event_type, payload) values (${provider}, ${key}, ${event}, ${sql.json(p)})
    on conflict (provider, event_key) do update set attempts = webhook_events.attempts + 1 returning id, status`;
  if (ev.status === 'processed' || ev.status === 'ignored') return 'seen';
  try {
    let note: string | null = null;
    if (provider === 'safehaven') {
      const d = p.data ?? {};
      if (event === 'account.credit' || event === 'transfer') {
        const r = d.sessionId ? await creditInward(String(d.sessionId)) : 'no_session';
        if (!['credited', 'already_credited'].includes(r)) note = r;
      } else if (event === 'outward.transfer' || event === 'transfer.outward' || event === 'account.debit') {
        const t = await tx(sql`type = 'withdrawal' and reference = ${String(d.paymentReference ?? '')}`);
        if (!t) note = 'unmatched';
        else if (d.isReversed && t.status === 'SUCCESSFUL') await sql`select flag_review(${t.id}, 'webhook', 'transfer_reversed')`;
        else await syncTransaction(t);
      } else { // bill status callbacks carry our reference
        const t = await tx(sql`type = 'bill' and reference = ${String(d.externalReference ?? p.externalReference ?? '')}`);
        if (t) await syncTransaction(t); else note = 'unhandled_event';
      }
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
