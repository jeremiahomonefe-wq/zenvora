import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError } from './http.js';
import { bank } from './providers.js';
import { assertOutflow } from './fraud.js';
import type { Tx } from './payments.js';

export const CATEGORIES = { airtime: 'Airtime', data: 'Data', electricity: 'Electricity', television: 'Television' } as const;
export type Category = keyof typeof CATEGORIES;

const cache = new Map<string, { at: number; v: any }>();
async function cached<T>(key: string, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 900_000) return hit.v;
  try { const v = await f(); cache.set(key, { at: Date.now(), v }); return v; }
  catch { throw new HttpError(503, 'bills_unavailable'); }
}
export const billers = (c: Category) => cached(`b:${c}`, () => bank().billers(c));
export const products = (c: Category, billerId: string) => cached(`p:${c}:${billerId}`, () => bank().billProducts(billerId, c));

export async function payBill(userId: string, i: { category: Category; billerId: string; product: string; customer: string; phone: string; amount: number; idem: string }) {
  const sql = db();
  const api = bank(); // fail before reserving money if we are not configured
  const biller = (await billers(i.category)).find((b) => b.id === i.billerId);
  const product = biller && (await products(i.category, biller.id)).find((p) => p.slug === i.product);
  if (!biller || !product) throw new HttpError(400, 'invalid_request');
  const kobo = product.fixed ? product.min : i.amount; // the price of a fixed plan never comes from the browser
  if (!Number.isSafeInteger(kobo) || kobo < product.min || kobo > product.max) throw new HttpError(400, 'bill_amount_out_of_range');
  // the meter or card is checked again here: the payment type must come from the provider, never the browser
  const entity = i.category === 'electricity' || i.category === 'television' ? await api.verifyEntity(biller.id, i.customer) : null;
  if ((i.category === 'electricity' || i.category === 'television') && !entity) throw new HttpError(400, 'bill_customer_not_found');
  await assertOutflow(userId, BigInt(kobo), i.idem);
  const reference = `zvb${randomBytes(12).toString('hex')}`;
  const meta = { category: i.category, biller: biller.name, product: product.name, customer: i.category === 'airtime' || i.category === 'data' ? i.phone : i.customer };
  let id: string;
  try { [{ reserve_bill: id }] = await sql`select reserve_bill(${userId}, ${i.idem}, ${reference}, ${String(kobo)}, ${sql.json(meta)}) as reserve_bill`; }
  catch (e: any) {
    if (e?.code === '23514' && e?.table_name === 'ledger_accounts') throw new HttpError(400, 'insufficient_funds');
    if (['payout_restricted', 'daily_limit_exceeded', 'account_restricted'].includes(e?.message)) throw new HttpError(400, e.message);
    throw e;
  }
  const [tx] = await sql`select id, reference, status from transactions where id = ${id}`;
  if (tx.reference !== reference) return { reference: tx.reference as string, status: tx.status as string }; // replay: never pay twice
  const token = process.env.SAFEHAVEN_WEBHOOK_TOKEN?.trim();
  const out = await api.payBill({ category: i.category, categoryId: biller.id, product: product.slug, number: i.customer, phone: i.phone, kobo, reference, vendType: entity?.vendType,
    statusUrl: token ? `${env.APP_ORIGIN}/api/webhooks/safehaven?token=${encodeURIComponent(token)}` : undefined });
  if (out.id) await sql`update transactions set metadata = metadata || ${sql.json({ bill_id: out.id, ...(out.token ? { token: out.token } : {}) })} where id = ${tx.id}`;
  if (out.outcome === 'success') await sql`select settle_withdrawal(${tx.id}, 'system')`;
  else if (out.outcome === 'processing') await sql`select mark_processing(${tx.id}, 'system')`;
  else if (out.outcome === 'failed' || out.outcome === 'rejected') await sql`select fail_withdrawal(${tx.id}, 'system', ${out.detail ?? 'bill_failed'})`;
  else await sql`select set_tx_status(${tx.id}, 'UNKNOWN', 'system', ${sql.json({ reason: out.detail ?? 'no_definitive_response' })})`;
  const [after] = await sql`select reference, status from transactions where id = ${tx.id}`;
  return { reference: after.reference as string, status: after.status as string };
}

// Reads only. A bill is never paid a second time.
export async function syncBill(t: Tx) {
  if (!['PENDING', 'PROCESSING', 'UNKNOWN'].includes(t.status)) return;
  const sql = db();
  const [row] = await sql`select metadata from transactions where id = ${t.id}`;
  const b = await bank().findBill(row.metadata.bill_id, t.reference);
  if (!b) { if (Date.now() - new Date(t.created_at).getTime() > 10 * 60_000) await sql`select flag_review(${t.id}, 'verify', 'provider_not_found')`; return; }
  await sql`update transactions set metadata = metadata || ${sql.json({ bill_id: b.id, ...(b.token ? { token: b.token } : {}) })} where id = ${t.id}`;
  if (b.state === 'success') { if (String(b.kobo) !== String(t.amount)) await sql`select flag_review(${t.id}, 'verify', 'amount_mismatch')`; else await sql`select settle_withdrawal(${t.id}, 'verify')`; }
  else if (b.state === 'failed') await sql`select fail_withdrawal(${t.id}, 'verify', 'provider_failed')`;
}
