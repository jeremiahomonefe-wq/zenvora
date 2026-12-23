import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { bitnob, type WithdrawOutcome } from './bitnob.js';
import type { Tx } from './payments.js';

export const bn = () => bitnob({ clientId: env.BITNOB_CLIENT_ID, secret: env.BITNOB_CLIENT_SECRET });

export { CHAINS, validAddress } from './chains.js';
import { CATALOG, CHAINS, parseChains } from './chains.js';

// Networks offered for a coin: Bitnob's live list when it answers (only networks we can validate addresses for), otherwise a safe default.
let live: { at: number; map: Record<string, string[]> } | undefined;
export async function networksFor(asset: string) {
  const cap = CATALOG[asset];
  if (!cap) return [];
  if (!live || Date.now() - live.at > 3600_000) { try { live = { at: Date.now(), map: parseChains(await bn().supportedChains()) }; } catch { /* use fallback */ } }
  const ids = (live?.map[asset]?.length ? live.map[asset] : cap.fallbackChains).filter((c) => CHAINS[c]);
  return ids.map((id) => ({ id, label: CHAINS[id].label, confirmations: CHAINS[id].confirmations }));
}

export async function getDepositAddress(userId: string, chain: string) {
  if (!CHAINS[chain]) throw new HttpError(400, 'unsupported_chain');
  const [a] = await db()`select id from assets where code in ('USDT','USDC') and enabled limit 1`;
  if (!a) throw new HttpError(503, 'asset_disabled');
  return db().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${userId + ':' + chain}))`;                  // two taps must not mint two addresses
    const [have] = await tx`select address from crypto_deposit_addresses where user_id = ${userId} and chain = ${chain}`;
    if (have) return { chain, address: have.address as string };
    const reference = `ZV-A-${randomBytes(8).toString('hex')}`;
    let r; try { r = await bn().createAddress({ chain, reference, label: `zenvora:${userId.slice(0, 8)}` }); } catch { throw new HttpError(503, 'address_unavailable', 'Could not create an address right now. Try again shortly.'); }
    await tx`insert into crypto_deposit_addresses (user_id, chain, address, reference) values (${userId}, ${chain}, ${r.address}, ${reference})`;
    return { chain, address: r.address };
  });
}

// deposit.success from a signed Bitnob webhook. Returns the database's verdict.
export async function creditDeposit(d: any, eventId: string) {
  const amount = String(d?.amount ?? '');
  if (!/^\d{1,30}$/.test(amount)) return 'invalid_amount';
  const [owner] = await db()`select u.status from crypto_deposit_addresses a join users u on u.id = a.user_id where a.address = ${String(d.address)} and a.chain = ${String(d.chain)}`;
  if (owner?.status === 'closed') return 'account_closed';          // never credit a closed account: operations follow up from the logged event
  const [r] = await db()`select credit_crypto_deposit(${String(d.address)}, ${String(d.chain)}, ${String(d.currency).toUpperCase()}, ${String(d.hash)}, ${amount}, ${String(d.transaction_id ?? '')}, ${eventId}) as r`;
  return r.r as string;
}

const input = (tx: any, w: any) => ({ to: w.to_address as string, amount: String(tx.amount), currency: tx.asset as string, chain: w.chain as string, reference: tx.reference as string, description: 'Zenvora withdrawal' });
async function applyW(tx: { id: string }, out: WithdrawOutcome, first: boolean) {
  const sql = db();
  if (out.outcome === 'completed') await sql`select settle_withdrawal(${tx.id}, ${first ? 'system' : 'verify'})`;
  else if (out.outcome === 'failed') await sql`select fail_withdrawal(${tx.id}, 'verify', 'provider_failed')`;         // Bitnob returned the funds on its side
  else if (out.outcome === 'pending') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'rejected') {
    if (first) await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail ?? 'rejected'})`;                      // nothing was sent: release once
    else await sql`select flag_review(${tx.id}, 'verify', 'retry_rejected')`;                                          // ambiguous on a retry: a human decides
  } else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`; // never a refund
}

export async function createCryptoWithdrawal(userId: string, i: { asset: string; amount: bigint; addressId: string; idem: string }) {
  const sql = db();
  const reference = `ZV-CW-${randomBytes(10).toString('hex')}`;
  let txId: string;
  try { [{ reserve_crypto_withdrawal: txId }] = await sql`select reserve_crypto_withdrawal(${userId}, ${i.idem}, ${reference}, ${i.asset}, ${i.amount.toString()}, ${i.addressId}, 'bitnob') as reserve_crypto_withdrawal`; }
  catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    const known = ['payout_restricted', 'asset_disabled', 'crypto_address_invalid', 'crypto_address_cooling_off', 'below_minimum', 'daily_limit_exceeded', 'insufficient_funds', 'account_restricted'];
    if (known.includes(e?.message)) throw new HttpError(e.message === 'account_restricted' ? 403 : e.message === 'asset_disabled' ? 503 : 400, e.message);
    throw e;
  }
  const [tx] = await sql`select t.id, t.reference, t.status, t.asset, t.amount::text as amount from transactions t where t.id = ${txId}`;
  if (tx.reference !== reference) return tx;                                       // replay: never contact the provider twice
  const [w] = await sql`select chain, to_address from crypto_withdrawals where transaction_id = ${tx.id}`;
  await applyW(tx, await bn().withdraw(input(tx, w)), true);
  const [after] = await sql`select reference, status, amount::text as amount from transactions where id = ${tx.id}`;
  return after;
}

export async function syncCryptoWithdrawal(t: Tx) {
  if (!['PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const [tx] = await db()`select id, reference, asset, amount::text as amount from transactions where id = ${t.id}`;
  const [w] = await db()`select chain, to_address from crypto_withdrawals where transaction_id = ${t.id}`;
  await applyW(tx, await bn().withdraw(input(tx, w)), false);                      // same reference: returns the original withdrawal and its status
}
