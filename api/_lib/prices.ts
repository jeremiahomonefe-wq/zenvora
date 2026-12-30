import { db } from './db.js';
import { HttpError } from './http.js';
import { parseUnits } from './money.js';
import { notify } from './notify.js';
import { nairaPrice } from './trading.js';
import { later } from './later.js';

// Price of 1 unit of the asset in kobo, from Breet's rate calculator. Cached for 60 seconds to protect the API.
export async function getPrice(asset = 'USDT') {
  const sql = db();
  const [c] = await sql`select price_kobo::text as p, fetched_at from price_cache where asset = ${asset}`;
  const age = c ? Date.now() - new Date(c.fetched_at).getTime() : Infinity;
  if (c && age < 5 * 60_000) { // answer at once; if it is over a minute old, refresh it behind the scenes
    if (age > 60_000) later(refresh(asset));
    return { asset, priceKobo: c.p as string, fetchedAt: c.fetched_at as string, stale: false };
  }
  try { return await refresh(asset); }
  catch {
    if (c) return { asset, priceKobo: c.p as string, fetchedAt: c.fetched_at as string, stale: true };
    throw new HttpError(503, 'price_unavailable', 'Prices are unavailable right now.');
  }
}

async function refresh(asset: string) {
    const sql = db();
    const kobo = await nairaPrice(asset);
    if (kobo <= 0n) throw new Error('bad_price');
    await sql`insert into price_cache (asset, price_kobo, fetched_at) values (${asset}, ${kobo.toString()}, now()) on conflict (asset) do update set price_kobo = excluded.price_kobo, fetched_at = now()`;
    await sql`insert into price_history (asset, price_kobo) select ${asset}, ${kobo.toString()} where not exists (select 1 from price_history where asset = ${asset} and at > now() - interval '15 minutes')`.catch(() => {});
    await evaluateAlerts(asset, kobo);
    return { asset, priceKobo: kobo.toString(), fetchedAt: new Date().toISOString(), stale: false };
}

// Whoever flips an alert from active to triggered is the only one who notifies, so nobody is alerted twice.
export async function evaluateAlerts(asset: string, price: bigint) {
  const hit = await db()`update price_alerts set status = 'triggered', triggered_at = now(), triggered_kobo = ${price.toString()}
    where asset = ${asset} and status = 'active' and ((direction = 'above' and target_kobo <= ${price.toString()}) or (direction = 'below' and target_kobo >= ${price.toString()}))
    returning user_id, direction, target_kobo::text as target`;
  for (const h of hit) await notify(h.user_id, 'price_alert', { asset, direction: h.direction, target: h.target, price: price.toString() });
  return hit.length;
}
