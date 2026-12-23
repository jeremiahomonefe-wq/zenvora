import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { bitnob, type OrderOutcome } from './bitnob.js';
import { DECIMALS, formatUnits, parseUnits } from './money.js';
import type { Tx } from './payments.js';
import { CATALOG } from './chains.js';

export const bn = () => bitnob({ clientId: env.BITNOB_CLIENT_ID, secret: env.BITNOB_CLIENT_SECRET });
// Bitnob's NGN pairs are quoted with side "sell" on the currency being SPENT.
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
  try { q = await bn().createQuote({ base: leg.send, quote: leg.recv, side: 'sell', quantity: formatUnits(net, DECIMALS[leg.send]) }); }
  catch { throw new HttpError(503, 'quote_unavailable', 'Pricing is unavailable right now. Try again shortly.'); }
  if (q.receiveCurrency !== leg.recv) throw new HttpError(502, 'quote_unavailable');
  const recv = parseUnits(q.receiveQuantity, DECIMALS[leg.recv]);
  const expires = new Date(q.expiresAt);
  if (recv <= 0n || Number.isNaN(expires.getTime())) throw new HttpError(502, 'quote_unavailable');
  const [row] = await sql`insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (${userId}, ${side}, ${asset}, ${leg.send}, ${leg.recv}, ${net.toString()}, ${fee.toString()}, ${recv.toString()}, ${q.id}, ${q.price}, ${expires}) returning id`;
  return { quoteId: row.id as string, side, asset, sendAsset: leg.send, sendAmount: total.toString(), feeAmount: fee.toString(), receiveAsset: leg.recv, receiveAmount: recv.toString(), quotedPrice: q.price, expiresAt: expires.toISOString() };
}

async function apply(tx: { id: string }, out: OrderOutcome, first: boolean) {
  const sql = db();
  if (out.outcome === 'filled') await sql`select settle_trade(${tx.id}, ${first ? 'system' : 'verify'}, ${out.orderId ?? null})`;
  else if (out.outcome === 'failed_order') await sql`select fail_trade(${tx.id}, 'verify', 'order_failed')`;
  else if (out.outcome === 'pending') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') {
    // First attempt + clear refusal: no order exists, give the money back once.
    // On a retry a refusal is ambiguous (the original may have filled), so a human decides.
    if (first) await sql`select fail_trade(${tx.id}, 'system', ${out.detail ?? 'rejected'})`;
    else await sql`select flag_review(${tx.id}, 'verify', 'retry_rejected')`;
  } else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`; // never a refund
}

const orderInput = (tx: any) => ({ base: tx.asset as string, quote: tx.metadata.recv_asset as string, side: 'sell' as const,
  quantity: formatUnits(BigInt(tx.amount), DECIMALS[tx.asset]), price: tx.metadata.bitnob_price as string, quoteId: tx.metadata.bitnob_quote_id as string, reference: tx.reference as string });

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
  await apply(tx, await bn().placeOrder(orderInput(tx)), true);
  const [after] = await sql`select reference, status from transactions where id = ${tx.id}`;
  return after;
}

// Used by webhooks, on-read checks and the daily cron. NGN-pair orders are idempotent by reference, so re-sending is safe.
export async function syncTrade(t: Tx) {
  if (!['INITIATED', 'PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const [tx] = await db()`select id, reference, asset, amount::text as amount, metadata from transactions where id = ${t.id}`;
  await apply(tx, await bn().placeOrder(orderInput(tx)), false);
}
