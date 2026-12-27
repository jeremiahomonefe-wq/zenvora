import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { qx } from './providers.js';
import { DECIMALS, formatUnits, parseUnits } from './money.js';
import type { Tx } from './payments.js';
import { CATALOG } from './chains.js';

const legs = (asset: string) => ({ buy: { send: 'NGN', recv: asset }, sell: { send: asset, recv: 'NGN' } }) as const;

export async function createTradeQuote(userId: string, side: 'buy' | 'sell', asset: string, total: bigint) {
  if (!CATALOG[asset]?.tradable) throw new HttpError(400, 'unsupported_asset');
  const sql = db();
  const [a] = await sql`select enabled from assets where code = ${asset}`;
  if (!a?.enabled) throw new HttpError(503, 'asset_disabled');
  const [{ bps }] = await sql`select (value #>> '{}')::int as bps from system_settings where key = 'trade.fee_bps'`;
  const fee = (total * BigInt(bps)) / 10000n, net = total - fee;
  const leg = legs(asset)[side];
  if (net <= 0n) throw new HttpError(400, 'amount_too_small');
  let q;
  try { q = await qx().quote(leg.send, leg.recv, formatUnits(net, DECIMALS[leg.send])); }
  catch { throw new HttpError(503, 'quote_unavailable', 'Pricing is unavailable right now. Try again shortly.'); }
  if (q.toCurrency !== leg.recv) throw new HttpError(502, 'quote_unavailable');
  const recv = parseUnits(q.toAmount, DECIMALS[leg.recv]);
  const expires = new Date(q.expiresAt);
  if (recv <= 0n || Number.isNaN(expires.getTime())) throw new HttpError(502, 'quote_unavailable');
  const [row] = await sql`insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (${userId}, ${side}, ${asset}, ${leg.send}, ${leg.recv}, ${net.toString()}, ${fee.toString()}, ${recv.toString()}, ${q.id}, ${q.price}, ${expires}) returning id`;
  return { quoteId: row.id as string, side, asset, sendAsset: leg.send, sendAmount: total.toString(), feeAmount: fee.toString(), receiveAsset: leg.recv, receiveAmount: recv.toString(), quotedPrice: q.price, expiresAt: expires.toISOString() };
}

type Out = { outcome: 'completed' | 'failed' | 'pending' | 'rejected' | 'unknown'; swapId?: string; detail?: string };
async function apply(tx: { id: string }, out: Out) {
  const sql = db();
  if (out.swapId) await sql`update transactions set metadata = metadata || ${sql.json({ swap_id: out.swapId })} where id = ${tx.id}`;
  if (out.outcome === 'completed') await sql`select settle_trade(${tx.id}, 'verify', ${out.swapId ?? null})`;
  else if (out.outcome === 'failed') await sql`select fail_trade(${tx.id}, 'verify', 'order_failed')`;
  else if (out.outcome === 'pending') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') await sql`select fail_trade(${tx.id}, 'system', ${out.detail || 'rejected'})`; // no swap exists
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`; // never a refund
}

export async function executeTrade(userId: string, quoteId: string, idem: string) {
  const sql = db();
  const reference = `ZV-T-${randomBytes(10).toString('hex')}`;
  let txId: string;
  try { [{ reserve_trade: txId }] = await sql`select reserve_trade(${userId}, ${idem}, ${reference}, ${quoteId}) as reserve_trade`; }
  catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    if (['quote_invalid', 'asset_disabled', 'insufficient_funds', 'account_restricted'].includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : e.message === 'asset_disabled' ? 503 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, asset, amount::text as amount, metadata from transactions where id = ${txId}`;
  if (tx.reference !== reference) return { reference: tx.reference, status: tx.status }; // replay: never place a second order
  await apply(tx, await qx().confirm(tx.metadata.bitnob_quote_id)); // column name kept from the first provider
  const [after] = await sql`select reference, status from transactions where id = ${tx.id}`;
  return after;
}

// Used by webhooks, on-read checks and the daily cron. Reads only: a quotation is never confirmed twice.
export async function syncTrade(t: Tx) {
  if (!['INITIATED', 'PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const [tx] = await db()`select id, metadata, created_at from transactions where id = ${t.id}`;
  const s = await qx().findSwap(tx.metadata.bitnob_quote_id, tx.metadata.swap_id);
  if (s) return apply(tx, { outcome: s.state, swapId: s.swapId });
  if (Date.now() - new Date(tx.created_at).getTime() > 10 * 60_000) await db()`select flag_review(${tx.id}, 'verify', 'provider_not_found')`;
}
