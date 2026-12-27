import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { HttpError } from './http.js';
import { log } from './log.js';
import { qx } from './providers.js';
import { state } from './quidax.js';
import { DECIMALS, formatUnits, parseUnits } from './money.js';
import { CATALOG, CHAINS, NETWORK } from './chains.js';
import type { Tx } from './payments.js';

export { CHAINS, validAddress } from './chains.js';

// Networks offered for a coin: what Quidax lists (that we can also validate), otherwise a safe default.
const live = new Map<string, { at: number; ids: string[] }>();
export async function networksFor(asset: string) {
  const cap = CATALOG[asset];
  if (!cap) return [];
  let hit = live.get(asset);
  if (!hit || Date.now() - hit.at > 3600_000) {
    try { const n = await qx().walletNetworks(asset); hit = { at: Date.now(), ids: Object.keys(CHAINS).filter((c) => n.includes(NETWORK[c])) }; live.set(asset, hit); } catch { /* fallback */ }
  }
  const ids = hit?.ids.length ? hit.ids : cap.fallbackChains;
  return ids.map((id) => ({ id, label: CHAINS[id].label, confirmations: CHAINS[id].confirmations }));
}

async function subAccountFor(userId: string) {
  const [have] = await db()`select quidax_id from quidax_accounts where user_id = ${userId}`;
  if (have) return have.quidax_id as string;
  const [u] = await db()`select u.email, p.full_name, p.username from users u join user_profiles p on p.user_id = u.id where u.id = ${userId}`;
  const [first, ...rest] = String(u.full_name ?? u.username ?? 'Zenvora Customer').split(' ');
  const id = await qx().subAccount({ email: u.email, firstName: first, lastName: rest.join(' ') || 'Customer' });
  await db()`insert into quidax_accounts (user_id, quidax_id) values (${userId}, ${id}) on conflict (user_id) do nothing`;
  return id;
}

export async function getDepositAddress(userId: string, chain: string) {
  if (!CHAINS[chain] || !NETWORK[chain]) throw new HttpError(400, 'unsupported_chain');
  const [have] = await db()`select address from crypto_deposit_addresses where user_id = ${userId} and chain = ${chain}`;
  if (have) return { chain, address: have.address as string };
  const coin = chain === 'bitcoin' ? 'BTC' : 'USDT';
  const [a] = await db()`select 1 from assets where enabled and code in ${db()(chain === 'bitcoin' ? ['BTC'] : ['USDT', 'USDC'])} limit 1`;
  if (!a) throw new HttpError(503, 'asset_disabled');
  let address: string;
  try { address = await qx().createAddress(await subAccountFor(userId), coin, NETWORK[chain]); }
  catch (e) { log('warn', 'address_failed', { e: String((e as Error).message) }); throw new HttpError(503, 'address_unavailable'); }
  await db()`insert into crypto_deposit_addresses (user_id, chain, address, reference) values (${userId}, ${chain}, ${address}, ${`ZV-A-${randomBytes(8).toString('hex')}`}) on conflict (user_id, chain) do nothing`;
  const [row] = await db()`select address from crypto_deposit_addresses where user_id = ${userId} and chain = ${chain}`;
  return { chain, address: row.address as string };
}

// The webhook names a deposit; the amount, coin and address are read back from Quidax.
export async function creditDeposit(subId: string, depositId: string, eventId: string) {
  const [owner] = await db()`select q.user_id, u.status from quidax_accounts q join users u on u.id = q.user_id where q.quidax_id = ${subId}`;
  if (!owner) return 'unknown_account';
  if (owner.status === 'closed') return 'account_closed';
  const d: any = await qx().getDeposit(subId, depositId);
  if (state(d.status) !== 'completed') return 'not_final';
  const asset = String(d.currency).toUpperCase();
  if (!CATALOG[asset]) return 'unsupported_currency';
  const address = String(d.payment_address?.address ?? d.wallet?.deposit_address ?? '');
  const chain = Object.keys(NETWORK).find((c) => NETWORK[c] === String(d.payment_address?.network ?? '').toLowerCase());
  const [a] = await db()`select address, chain from crypto_deposit_addresses where user_id = ${owner.user_id} and address = ${address} ${chain ? db()`and chain = ${chain}` : db()``} limit 1`;
  if (!a) return 'unknown_address';
  let amount: bigint;
  try { amount = parseUnits(String(d.amount), DECIMALS[asset]); } catch { return 'invalid_amount'; }
  const [r] = await db()`select credit_crypto_deposit(${a.address}, ${a.chain}, ${asset}, ${String(d.txid ?? d.id)}, ${amount.toString()}, ${String(d.id)}, ${eventId}) as r`;
  if (r.r === 'credited') { // collect funds into the company wallet, which pays sends and trades. A failure here never affects the customer's credit.
    try {
      const out = await qx().withdraw({ user: subId, currency: asset, amount: String(d.amount), to: await qx().mainAccountId(), reference: `sweep-${d.id}`, note: 'Zenvora sweep' });
      if (out.outcome === 'rejected') log('error', 'sweep_rejected', { id: String(d.id) });
    } catch { log('error', 'sweep_failed', { id: String(d.id) }); }
  }
  return r.r as string;
}

async function apply(tx: { id: string }, out: { outcome: 'completed' | 'failed' | 'pending' | 'rejected' | 'unknown'; detail?: string }) {
  const sql = db();
  if (out.outcome === 'completed') await sql`select settle_withdrawal(${tx.id}, 'verify')`;
  else if (out.outcome === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;
  else if (out.outcome === 'pending') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail || 'rejected'})`; // nothing was sent: release once
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`;
}

export async function createCryptoWithdrawal(userId: string, i: { asset: string; amount: bigint; addressId: string; idem: string }) {
  const sql = db();
  const reference = `ZV-CW-${randomBytes(10).toString('hex')}`;
  let txId: string;
  try { [{ reserve_crypto_withdrawal: txId }] = await sql`select reserve_crypto_withdrawal(${userId}, ${i.idem}, ${reference}, ${i.asset}, ${i.amount.toString()}, ${i.addressId}, 'quidax') as reserve_crypto_withdrawal`; }
  catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'asset_disabled', 'crypto_address_invalid', 'crypto_address_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'insufficient_funds', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : e.message === 'asset_disabled' ? 503 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status, asset, amount::text as amount from transactions where id = ${txId}`;
  if (tx.reference !== reference) return tx; // replay: never contact the provider twice
  const [w] = await sql`select chain, to_address from crypto_withdrawals where transaction_id = ${tx.id}`;
  await apply(tx, await qx().withdraw({ currency: tx.asset, amount: formatUnits(BigInt(tx.amount), DECIMALS[tx.asset]), to: w.to_address, network: NETWORK[w.chain], reference, note: 'Zenvora withdrawal' }));
  const [after] = await sql`select reference, status, amount::text as amount from transactions where id = ${tx.id}`;
  return after;
}

// Status checks only ever READ. A withdrawal is never sent twice.
export async function syncCryptoWithdrawal(t: Tx) {
  if (!['PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const found = await qx().findWithdrawal(t.reference);
  if (found !== 'not_found') return apply(t, { outcome: found });
  if (Date.now() - new Date(t.created_at).getTime() > 10 * 60_000) await db()`select flag_review(${t.id}, 'verify', 'provider_not_found')`;
}
