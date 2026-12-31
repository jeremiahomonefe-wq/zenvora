import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { br } from './providers.js';
import { assertOutflow } from './fraud.js';
import { DECIMALS, formatUnits, parseUnits } from './money.js';
import { CATALOG, chainOf, CHAINS, NETWORK, SEND } from './chains.js';
import type { BreetAsset } from './breet.js';
import type { Tx } from './payments.js';

export { CHAINS, validAddress } from './chains.js';

let cache: { at: number; list: BreetAsset[] } | null = null;
export async function breetAssets() {
  if (!cache || Date.now() - cache.at > 3600_000) cache = { at: Date.now(), list: await br().assets() };
  return cache.list;
}
export async function breetAsset(coin: string, chain: string) {
  return (await breetAssets()).find((a) => a.symbol === coin && chainOf(a.network) === chain);
}

// Where a coin can be received: whatever Breet lists for it.
export async function networksFor(asset: string) {
  if (!CATALOG[asset]) return [];
  let listed: { id: string; label: string }[] = [];
  try { listed = (await breetAssets()).filter((a) => a.symbol === asset).map((a) => ({ id: chainOf(a.network), label: CHAINS[chainOf(a.network)]?.label ?? a.network })); }
  catch { listed = (SEND[asset] ?? []).map((id) => ({ id, label: CHAINS[id].label })); }
  return [...new Map(listed.map((n) => [n.id, { ...n, confirmations: CHAINS[n.id]?.confirmations ?? 12 }])).values()];
}
// Where it can be sent: Breet's documented withdrawal networks only.
export const sendNetworks = (asset: string) => (SEND[asset] ?? []).map((id) => ({ id, label: CHAINS[id].label, confirmations: CHAINS[id].confirmations }));

export async function requireVerified(userId: string) {
  const [k] = await db()`select 1 from kyc_records where user_id = ${userId} and status = 'verified'`;
  if (!k) throw new HttpError(403, 'kyc_required');
}

// One permanent address per customer, coin and network.
export async function getDepositAddress(userId: string, chain: string, coin: string) {
  if (!(await networksFor(coin)).some((n) => n.id === chain)) throw new HttpError(400, 'unsupported_chain');
  await requireVerified(userId);
  const [a] = await db()`select enabled from assets where code = ${coin}`;
  if (!a?.enabled) throw new HttpError(503, 'asset_disabled');
  const key = `${chain}/${coin}`;
  const [have] = await db()`select address from crypto_deposit_addresses where user_id = ${userId} and chain = ${key}`;
  if (have) return { chain, address: have.address as string };
  let address: string;
  try {
    const asset = await breetAsset(coin, chain);
    if (!asset) throw new Error('asset_not_offered');
    address = await br().generateAddress(asset.id, `zv-${userId}-${coin}-${chain}`);
  } catch (e) { log('warn', 'address_failed', { e: String((e as Error).message) }); throw new HttpError(503, 'address_unavailable'); }
  await db()`insert into crypto_deposit_addresses (user_id, chain, address, reference) values (${userId}, ${key}, ${address}, ${`ZV-A-${randomBytes(8).toString('hex')}`}) on conflict (user_id, chain) do nothing`;
  return { chain, address };
}

// The webhook names a trade; the amount, asset and address are read back from Breet.
export async function creditTrade(tradeId: string, eventId: string) {
  const t: any = await br().getTrade(tradeId);
  if (t.status !== 'completed') return 'not_final';
  const asset = (await breetAssets()).find((a) => a.id === String(t.asset));
  if (!asset || !CATALOG[asset.symbol]) return 'unsupported_currency';
  const rows = await db()`select d.address, d.chain, u.status from crypto_deposit_addresses d join users u on u.id = d.user_id where d.address = ${String(t.address)} and d.chain like ${'%/' + asset.symbol}`;
  const a = rows.find((r) => r.chain.split('/')[0] === chainOf(asset.network));
  if (!a) return 'unknown_address';
  if (a.status === 'closed') return 'account_closed';
  let amount: bigint;
  // some coins carry more decimals than we keep: cut the extra dust rather than lose the whole deposit
  const received = String(t.cryptoReceived).replace(new RegExp(`(\\.\\d{${DECIMALS[asset.symbol]}})\\d+$`), '$1');
  try { amount = parseUnits(received, DECIMALS[asset.symbol]); } catch { return 'invalid_amount'; }
  const [r] = await db()`select credit_crypto_deposit(${a.address}, ${a.chain}, ${asset.symbol}, ${String(t.txHash ?? t.id)}, ${amount.toString()}, ${String(t.id)}, ${eventId}) as r`;
  return r.r as string;
}

async function apply(tx: { id: string }, out: { outcome: 'completed' | 'failed' | 'pending' | 'rejected' | 'unknown'; detail?: string }) {
  const sql = db();
  if (out.outcome === 'completed') await sql`select settle_withdrawal(${tx.id}, 'verify')`;
  else if (out.outcome === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;
  else if (out.outcome === 'pending') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail || 'rejected'})`; // nothing was sent
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`;
}

export async function createCryptoWithdrawal(userId: string, i: { asset: string; amount: bigint; addressId: string; idem: string }) {
  const sql = db();
  await requireVerified(userId);
  const pin = env.BREET_PIN; // fail before reserving money if we are not configured
  const { nairaPrice } = await import('./trading.js');
  const value = await nairaPrice(i.asset).catch(() => { throw new HttpError(503, 'price_unavailable'); });
  await assertOutflow(userId, (i.amount * value) / 10n ** BigInt(DECIMALS[i.asset]), i.idem);
  const reference = `ZV-CW-${randomBytes(10).toString('hex')}`;
  let txId: string;
  try { [{ reserve_crypto_withdrawal: txId }] = await sql`select reserve_crypto_withdrawal(${userId}, ${i.idem}, ${reference}, ${i.asset}, ${i.amount.toString()}, ${i.addressId}, 'breet') as reserve_crypto_withdrawal`; }
  catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'asset_disabled', 'crypto_address_invalid', 'crypto_address_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'insufficient_funds', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : e.message === 'asset_disabled' ? 503 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, asset, amount::text as amount from transactions where id = ${txId}`;
  if (tx.reference !== reference) return tx; // replay: never send twice
  const [w] = await sql`select chain, to_address from crypto_withdrawals where transaction_id = ${tx.id}`;
  await apply(tx, await br().withdraw({ token: tx.asset, network: NETWORK[w.chain] || undefined, amount: formatUnits(BigInt(tx.amount), DECIMALS[tx.asset]), to: w.to_address, reference, pin }));
  const [after] = await sql`select reference, status, amount::text as amount from transactions where id = ${tx.id}`;
  return after;
}

// Status checks only READ. A withdrawal is never sent twice.
export async function syncCryptoWithdrawal(t: Tx) {
  if (!['PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const found = await br().findWithdrawal(t.reference);
  if (found !== 'not_found') return apply(t, { outcome: found });
  if (Date.now() - new Date(t.created_at).getTime() > 10 * 60_000) await db()`select flag_review(${t.id}, 'verify', 'provider_not_found')`;
}
