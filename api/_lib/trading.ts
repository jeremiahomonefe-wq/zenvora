import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { HttpError } from './http.js';
import { br } from './providers.js';
import { breetAssets, requireVerified } from './crypto.js';
import { DECIMALS } from './money.js';
import { CATALOG } from './chains.js';

// Breet has no per-customer buy or swap. Buying, selling and converting therefore move balances in our
// own ledger at Breet's live rate; the company is the other side of every trade.
export async function nairaPrice(coin: string): Promise<bigint> { // kobo per whole coin
  const asset = (await breetAssets()).find((a) => a.symbol === coin);
  if (!asset) throw new Error('asset_not_offered');
  const { nairaPerCoin } = await br().rate(asset.id, 100);
  const kobo = BigInt(Math.round(nairaPerCoin * 100));
  if (kobo < 1000n) throw new Error('price_too_small'); // under NGN 10 a coin, rounding would misprice trades
  return kobo;
}

const unit = (asset: string) => 10n ** BigInt(DECIMALS[asset]);

export async function createTradeQuote(userId: string, side: 'buy' | 'sell', asset: string, total: bigint, to = 'NGN') {
  const send = side === 'buy' ? 'NGN' : asset, recv = side === 'buy' ? asset : to;
  if (!CATALOG[asset]?.tradable || (recv !== 'NGN' && (!CATALOG[recv]?.tradable || recv === send))) throw new HttpError(400, 'unsupported_asset');
  await requireVerified(userId);
  const sql = db();
  const coins = [send, recv].filter((c) => c !== 'NGN');
  const on = await sql`select code from assets where enabled and code in ${sql(coins)}`;
  if (on.length !== coins.length) throw new HttpError(503, 'asset_disabled');
  const rows = await sql`select key, (value #>> '{}')::int as v from system_settings where key in ('trade.fee_bps', 'trade.spread_bps')`;
  const setting = (k: string) => BigInt(rows.find((r) => r.key === k)?.v ?? 0);
  const fee = (total * setting('trade.fee_bps')) / 10000n, net = total - fee;
  if (net <= 0n) throw new HttpError(400, 'amount_too_small');
  let sendPrice = 100n, recvPrice = 100n;
  try {
    if (send !== 'NGN') sendPrice = await nairaPrice(send);
    if (recv !== 'NGN') recvPrice = await nairaPrice(recv);
  } catch { throw new HttpError(503, 'quote_unavailable'); }
  // value of what is sent, in kobo, then into the received asset. The spread protects against price movement.
  let got = send === 'NGN' ? net : (net * sendPrice) / unit(send);
  if (recv !== 'NGN') got = (got * unit(recv)) / recvPrice;
  if (send === 'NGN' || recv !== 'NGN') got -= (got * setting('trade.spread_bps')) / 10000n; // Naira cash-out already uses Breet's sell rate
  if (got <= 0n) throw new HttpError(400, 'amount_too_small');
  // limits and a sanity check: one bad price must not be exploitable over and over
  const limits = await sql`select key, (value #>> '{}')::bigint::text as v from system_settings where key in ('trade.max_kobo', 'trade.daily_limit_kobo', 'trade.max_price_move_pct')`;
  const lim = (k: string) => BigInt(limits.find((r) => r.key === k)?.v ?? 0);
  const worth = send === 'NGN' ? total : (total * sendPrice) / unit(send);
  if (worth > lim('trade.max_kobo')) throw new HttpError(400, 'trade_too_large');
  for (const [coinCode, now] of [[send, sendPrice], [recv, recvPrice]] as const) {
    if (coinCode === 'NGN') continue;
    const [last] = await sql`select price_kobo::text as p from price_history where asset = ${coinCode} and at > now() - interval '2 hours' order by at desc limit 1`;
    const move = last ? ((now > BigInt(last.p) ? now - BigInt(last.p) : BigInt(last.p) - now) * 100n) / BigInt(last.p) : 0n;
    if (move > lim('trade.max_price_move_pct')) throw new HttpError(503, 'quote_unavailable');
    await sql`insert into price_history (asset, price_kobo) select ${coinCode}, ${now.toString()} where not exists (select 1 from price_history where asset = ${coinCode} and at > now() - interval '15 minutes')`;
  }
  const price = `1 ${send === 'NGN' ? recv : send} = NGN ${(Number(send === 'NGN' ? recvPrice : sendPrice) / 100).toLocaleString('en-NG')}`;
  const expires = new Date(Date.now() + 30_000);
  const [row] = await sql`insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at, ngn_value)
    values (${userId}, ${side}, ${side === 'buy' ? recv : send}, ${send}, ${recv}, ${net.toString()}, ${fee.toString()}, ${got.toString()}, ${'zv-' + randomBytes(8).toString('hex')}, ${price}, ${expires}, ${worth.toString()}) returning id`;
  return { quoteId: row.id as string, side, asset, sendAsset: send, sendAmount: total.toString(), feeAmount: fee.toString(), receiveAsset: recv, receiveAmount: got.toString(), quotedPrice: price, expiresAt: expires.toISOString() };
}

// Reserve and settle in one database transaction: it happens completely or not at all.
export async function executeTrade(userId: string, quoteId: string, idem: string) {
  await requireVerified(userId);
  const reference = `ZV-T-${randomBytes(10).toString('hex')}`;
  try {
    return await db().begin(async (sql) => {
      await sql`select 1 from user_security where user_id = ${userId} for update`; // one trade at a time per person
      const [day] = await sql`select coalesce(sum((metadata->>'ngn_value')::numeric), 0)::text as used,
          (select ngn_value::text from trade_quotes where id = ${quoteId}) as next, (select (value #>> '{}') from system_settings where key = 'trade.daily_limit_kobo') as max,
          exists (select 1 from transactions where user_id = ${userId} and idempotency_key = ${idem}) as replay
        from transactions where user_id = ${userId} and type in ('buy','sell') and status <> 'FAILED' and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`;
      if (!day.replay && BigInt(day.used) + BigInt(day.next ?? '0') > BigInt(day.max)) throw new HttpError(400, 'daily_limit_exceeded');
      const [{ reserve_trade: id }] = await sql`select reserve_trade(${userId}, ${idem}, ${reference}, ${quoteId}) as reserve_trade`;
      const [t] = await sql`select reference from transactions where id = ${id}`;
      if (t.reference === reference) {
        await sql`update transactions set metadata = metadata || jsonb_build_object('ngn_value', (select ngn_value::text from trade_quotes where id = ${quoteId})) where id = ${id}`;
        await sql`select settle_trade(${id}, 'system', ${reference})`;
      }
      const [after] = await sql`select reference, status from transactions where id = ${id}`;
      return { reference: after.reference as string, status: after.status as string };
    });
  } catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    if (['quote_invalid', 'asset_disabled', 'insufficient_funds', 'account_restricted'].includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : e.message === 'asset_disabled' ? 503 : 400, e.message);
    throw e;
  }
}
