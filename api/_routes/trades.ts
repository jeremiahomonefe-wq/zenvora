import { z } from 'zod';
import { db } from '../_lib/db.js';
import { parse, HttpError, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { createTradeQuote, executeTrade } from '../_lib/trading.js';
import { CATALOG } from '../_lib/chains.js';

export const tradeRoutes: Route[] = [
  // The "all coins" list the app shows. Only coins an admin switched on appear; capabilities come from the catalogue.
  { method: 'GET', path: '/api/assets', auth: true, async handle() {
    const rows = await db()`select code, decimals from assets where enabled and kind = 'crypto' order by code`;
    const assets: unknown[] = [];
    for (const r of rows) {
      const cap = CATALOG[r.code]; if (!cap) continue;
      assets.push({ code: r.code, name: cap.name, decimals: r.decimals, tradable: cap.tradable, receivable: cap.receivable, sendable: cap.sendable });
    }
    return { assets };
  } },

  // The user always sees the rate, the fee and the final amount BEFORE confirming.
  { method: 'POST', path: '/api/trades/quote', auth: true, async handle(c) {
    const b = parse(z.object({ side: z.enum(['buy', 'sell']), asset: z.string().max(8), to: z.string().max(8).optional(), amount: z.string().regex(/^[1-9]\d{0,17}$/) }), c.body);
    await limit(`quote:${c.userId}`, 20, 60);
    return createTradeQuote(c.userId!, b.side, b.asset, BigInt(b.amount), b.to);
  } },

  { method: 'POST', path: '/api/trades', auth: true, async handle(c) {
    const b = parse(z.object({ quoteId: z.string().uuid(), idempotencyKey: z.string().min(16).max(64) }), c.body);
    const [dup] = await db()`select reference, status from transactions where user_id = ${c.userId!} and idempotency_key = ${b.idempotencyKey}`;
    if (dup) return dup;
    await limit(`trade:${c.userId}`, 10, 60);
    return executeTrade(c.userId!, b.quoteId, b.idempotencyKey);
  } },
];
