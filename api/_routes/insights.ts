import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Route } from '../_lib/http.js';

export const insightRoutes: Route[] = [
  // Money in and out of the Naira wallet for one Lagos month, completed transactions only.
  { method: 'GET', path: '/api/summary/:month', auth: true, async handle(c) {
    const month = parse(z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/), c.params!.month);
    const rows = await db()`select t.type, coalesce(nullif(n.category, ''), t.type) as category,
        case when t.type in ('deposit', 'reward', 'transfer_in') then t.amount when t.type = 'sell' and t.metadata->>'recv_asset' = 'NGN' then (t.metadata->>'recv_amount')::numeric
             when t.type = 'adjustment' and t.asset = 'NGN' and t.metadata->>'direction' = 'credit' then t.amount else 0 end::text as money_in,
        case when t.type = 'withdrawal' then t.amount + coalesce(t.fee, 0) when t.type in ('buy', 'bill', 'transfer') then t.amount
             when t.type = 'adjustment' and t.asset = 'NGN' and t.metadata->>'direction' = 'debit' then t.amount else 0 end::text as money_out
      from transactions t left join transaction_notes n on n.reference = t.reference and n.user_id = t.user_id
      where t.user_id = ${c.userId!} and t.status = 'SUCCESSFUL' and to_char(t.created_at at time zone 'Africa/Lagos', 'YYYY-MM') = ${month}`;
    let moneyIn = 0n, out = 0n; const by = new Map<string, bigint>();
    for (const r of rows) {
      const i = BigInt(r.money_in ?? '0'), o = BigInt(r.money_out ?? '0');
      moneyIn += i; out += o; if (o > 0n) by.set(r.category, (by.get(r.category) ?? 0n) + o);
    }
    return { in: String(moneyIn), out: String(out), spending: [...by].sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([category, v]) => ({ category, amount: String(v) })) };
  } },
  { method: 'POST', path: '/api/transactions/:reference/note', auth: true, async handle(c) {
    const b = parse(z.object({ category: z.enum(['', 'food', 'groceries', 'bills', 'family', 'savings', 'business']), remark: z.string().trim().max(80) }), c.body);
    const r = await db()`insert into transaction_notes (user_id, reference, category, remark)
      select user_id, reference, ${b.category}, ${b.remark} from transactions where reference = ${c.params!.reference} and user_id = ${c.userId!}
      on conflict (user_id, reference) do update set category = excluded.category, remark = excluded.remark returning reference`;
    if (!r.length) throw new HttpError(404, 'not_found');
    return { ok: true };
  } },
  // Addresses already created, so the wallet list can show them without creating new ones.
  { method: 'GET', path: '/api/deposit-addresses', auth: true, async handle(c) {
    return { addresses: await db()`select chain, address from crypto_deposit_addresses where user_id = ${c.userId!}` };
  } },
  { method: 'GET', path: '/api/asset-stats/:asset', auth: true, async handle(c) {
    const a = parse(z.string().regex(/^[A-Z]{3,6}$/), c.params!.asset);
    const [s] = await db()`select coalesce(sum(amount) filter (where type = 'crypto_deposit' and asset = ${a}), 0)::text as received,
        coalesce(sum(amount) filter (where type = 'crypto_withdrawal' and asset = ${a}), 0)::text as sent
      from transactions where user_id = ${c.userId!} and status = 'SUCCESSFUL'`;
    return s;
  } },
];
