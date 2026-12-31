import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, RAW, parse, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { describe } from '../_lib/notify-text.js';
import { flushOutbox } from '../_lib/notify.js';
import { buildStatement } from '../_lib/statements.js';
import { toCsv, toPdf } from '../_lib/statement-format.js';
import { ensureReferralCode, processAllReferrals, referralBonus } from '../_lib/rewards.js';
import { getPrice } from '../_lib/prices.js';
import { CATALOG } from '../_lib/chains.js';

const mask = (e: string) => { const [a, d] = e.split('@'); return `${a.slice(0, 2)}${'*'.repeat(Math.max(2, a.length - 2))}@${d}`; };

export const engagementRoutes: Route[] = [
  // NOTIFICATIONS -------------------------------------------------------------------------------
  { method: 'GET', path: '/api/notifications', auth: true, async handle(c) {
    const q = parse(z.object({ cursor: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }), Object.fromEntries(new URL(c.req.url!, 'http://x').searchParams));
    let after: [string, string] | null = null;
    if (q.cursor) { const [ts, id] = Buffer.from(q.cursor, 'base64url').toString().split('|'); if (!ts || !id) throw new HttpError(400, 'invalid_cursor'); after = [ts, id]; }
    const sql = db();
    const rows = await sql`select id::text, kind, data, created_at::text as ts, read_at from notifications where user_id = ${c.userId!}
      ${after ? sql`and (created_at, id) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : sql``} order by created_at desc, id desc limit ${q.limit + 1}`;
    const page = rows.slice(0, q.limit), last = page[page.length - 1];
    const [u] = await sql`select count(*)::int as n from notifications where user_id = ${c.userId!} and read_at is null`;
    return { unread: u.n, nextCursor: rows.length > q.limit && last ? Buffer.from(`${last.ts}|${last.id}`).toString('base64url') : null,
      items: page.map((r) => ({ id: r.id, kind: r.kind, ...describe({ kind: r.kind, data: r.data }), reference: r.data?.reference ?? null, createdAt: r.ts, read: !!r.read_at })) };
  } },
  { method: 'POST', path: '/api/notifications/read', auth: true, async handle(c) {
    const b = parse(z.object({ ids: z.array(z.string().uuid()).max(100).optional(), all: z.boolean().optional() }), c.body);
    if (b.all) await db()`update notifications set read_at = now() where user_id = ${c.userId!} and read_at is null`;
    else if (b.ids?.length) await db()`update notifications set read_at = now() where user_id = ${c.userId!} and read_at is null and id = any(${b.ids})`;
    return { ok: true };
  } },
  { method: 'GET', path: '/api/notification-preferences', auth: true, async handle(c) {
    const [p] = await db()`select email_transactions from notification_preferences where user_id = ${c.userId!}`;
    return { emailTransactions: p?.email_transactions ?? true, note: 'Security emails (new sign-in, PIN and password changes) are always sent.' };
  } },
  { method: 'PUT', path: '/api/notification-preferences', auth: true, async handle(c) {
    const b = parse(z.object({ emailTransactions: z.boolean() }), c.body);
    await db()`insert into notification_preferences (user_id, email_transactions) values (${c.userId!}, ${b.emailTransactions}) on conflict (user_id) do update set email_transactions = excluded.email_transactions, updated_at = now()`;
    return { ok: true };
  } },

  // STATEMENTS ----------------------------------------------------------------------------------
  { method: 'GET', path: '/api/statements', auth: true, async handle(c) {
    const q = parse(z.object({ asset: z.string().regex(/^[A-Z0-9]{2,10}$/).default('NGN'), from: z.string().date(), to: z.string().date(), format: z.enum(['pdf', 'csv']) }), Object.fromEntries(new URL(c.req.url!, 'http://x').searchParams));
    await limit(`stmt:${c.userId}`, 6, 60);
    const s = await buildStatement(c.userId!, q.asset, q.from, q.to);
    const name = `zenvora-statement-${q.asset}-${q.from}_${q.to}.${q.format}`;
    c.res.setHeader('content-disposition', `attachment; filename="${name}"`);
    c.res.setHeader('content-type', q.format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8');
    c.res.status(200).send(q.format === 'pdf' ? toPdf(s) : Buffer.from(toCsv(s), 'utf8'));
    return RAW;
  } },

  // REWARDS AND REFERRALS -----------------------------------------------------------------------
  { method: 'GET', path: '/api/rewards', auth: true, async handle(c) {
    const sql = db();
    const [a] = await sql`select points::text from reward_accounts where user_id = ${c.userId!}`;
    const points = BigInt(a?.points ?? '0');
    const levels = await sql`select level, min_points::text, name from reward_levels order by level`;
    const cur = [...levels].reverse().find((l) => BigInt(l.min_points) <= points)!, next = levels.find((l) => BigInt(l.min_points) > points);
    const hist = await sql`select points::text, reason, created_at from reward_transactions where user_id = ${c.userId!} order by created_at desc limit 20`;
    const [k] = await sql`select (value #>> '{}')::numeric as v from system_settings where key = 'rewards.kobo_per_point'`;
    return { points: points.toString(), level: cur.level, levelName: cur.name, nextLevel: next ? { name: next.name, minPoints: next.min_points, remaining: (BigInt(next.min_points) - points).toString() } : null,
      rule: `1 point for every ₦${(Number(k.v) / 100).toLocaleString('en-NG')} bought or sold. Points are awarded when a trade completes and removed if it is reversed.`, history: hist.map((h) => ({ points: h.points, reason: h.reason, at: h.created_at })) };
  } },
  { method: 'GET', path: '/api/referrals', auth: true, async handle(c) {
    await processAllReferrals(20).catch(() => 0);           // pay anyone who has just qualified
    const sql = db(), code = await ensureReferralCode(c.userId!), bonus = referralBonus();
    const rows = await sql`select r.status, r.reject_reason, r.created_at, r.rewarded_at, r.bonus_kobo::text as bonus, u.email,
        exists (select 1 from kyc_records k where k.user_id = r.referred_id and k.status = 'verified') as verified from referrals r join users u on u.id = r.referred_id where r.referrer_id = ${c.userId!} order by r.created_at desc limit 100`;
    const [m] = await sql`select (value #>> '{}')::text as v from system_settings where key = 'referral.min_volume_kobo'`;
    return { enabled: !!bonus, bonusKobo: bonus?.toString() ?? null, minVolumeKobo: m.v, code, link: `${process.env.APP_ORIGIN}/?ref=${code}`,
      referrals: rows.map((r) => ({ who: mask(r.email), status: r.status === 'registered' ? (r.verified ? 'Verified, waiting for first trades' : 'Signed up, not verified yet') : r.status === 'rewarded' ? 'Reward paid' : 'Not eligible', joinedAt: r.created_at, rewardedAt: r.rewarded_at, bonusKobo: r.bonus })) };
  } },

  // PRICES AND ALERTS ---------------------------------------------------------------------------
  { method: 'GET', path: '/api/prices', auth: true, async handle() {
    const rows = await db()`select code from assets where enabled and kind = 'crypto' order by code`;
    // all coins at once; one that fails is simply left out
    const all = await Promise.allSettled(rows.filter((r) => CATALOG[r.code]?.tradable).map((r) => getPrice(r.code)));
    return { prices: all.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : [])) };
  } },
  { method: 'GET', path: '/api/price-alerts', auth: true, async handle(c) {
    const rows = await db()`select id, asset, direction, target_kobo::text as target, status, created_at, triggered_at, triggered_kobo::text as triggered from price_alerts where user_id = ${c.userId!} and status <> 'cancelled' order by created_at desc limit 50`;
    return { alerts: rows };
  } },
  { method: 'POST', path: '/api/price-alerts', auth: true, async handle(c) {
    const b = parse(z.object({ asset: z.string().regex(/^[A-Z0-9]{2,10}$/), direction: z.enum(['above', 'below']), target: z.string().regex(/^[1-9]\d{0,14}$/) }), c.body);
    await limit(`alert:${c.userId}`, 20, 3600);
    const sql = db();
    if (!(await sql`select 1 from assets where code = ${b.asset} and enabled`).length) throw new HttpError(503, 'asset_disabled');
    const [n] = await sql`select count(*)::int as n from price_alerts where user_id = ${c.userId!} and status = 'active'`;
    if (n.n >= 10) throw new HttpError(400, 'too_many_alerts', 'You can have up to 10 active alerts.');
    const [a] = await sql`insert into price_alerts (user_id, asset, direction, target_kobo) values (${c.userId!}, ${b.asset}, ${b.direction}, ${b.target}) returning id`;
    return { id: a.id };
  } },
  { method: 'DELETE', path: '/api/price-alerts/:id', auth: true, async handle(c) {
    const r = await db()`update price_alerts set status = 'cancelled' where id = ${parse(z.string().uuid(), c.params!.id)} and user_id = ${c.userId!} and status = 'active' returning id`;
    if (!r.length) throw new HttpError(404, 'not_found'); return { ok: true };
  } },

  // SUPPORT (customer side) ---------------------------------------------------------------------
  { method: 'GET', path: '/api/support/conversations', auth: true, async handle(c) {
    const rows = await db()`select id, category, subject, status, last_message_at, (select body from support_messages m where m.conversation_id = s.id order by created_at desc limit 1) as last_body
      from support_conversations s where user_id = ${c.userId!} order by last_message_at desc limit 50`;
    return { conversations: rows };
  } },
  { method: 'POST', path: '/api/support/conversations', auth: true, async handle(c) {
    const b = parse(z.object({ category: z.enum(['payments', 'withdrawals', 'trading', 'account', 'verification', 'other']), subject: z.string().trim().min(3).max(120), message: z.string().trim().min(1).max(2000) }), c.body);
    await limit(`support:new:${c.userId}`, 5, 3600);
    const sql = db();
    const id = await sql.begin(async (tx) => {
      const [s] = await tx`insert into support_conversations (user_id, category, subject) values (${c.userId!}, ${b.category}, ${b.subject}) returning id`;
      await tx`insert into support_messages (conversation_id, sender_type, sender_id, body) values (${s.id}, 'user', ${c.userId!}, ${b.message})`;
      return s.id as string;
    });
    return { id };
  } },
  { method: 'GET', path: '/api/support/conversations/:id', auth: true, async handle(c) {
    const id = parse(z.string().uuid(), c.params!.id), sql = db();
    const [s] = await sql`select id, category, subject, status from support_conversations where id = ${id} and user_id = ${c.userId!}`;   // ownership in the query
    if (!s) throw new HttpError(404, 'not_found');
    const msgs = await sql`select sender_type, body, created_at from support_messages where conversation_id = ${id} order by created_at, id limit 500`;
    return { ...s, messages: msgs.map((m) => ({ from: m.sender_type, body: m.body, at: m.created_at })) };
  } },
  { method: 'POST', path: '/api/support/conversations/:id/messages', auth: true, async handle(c) {
    const id = parse(z.string().uuid(), c.params!.id), b = parse(z.object({ message: z.string().trim().min(1).max(2000) }), c.body);
    await limit(`support:msg:${c.userId}`, 20, 3600);
    const sql = db();
    const [s] = await sql`select status from support_conversations where id = ${id} and user_id = ${c.userId!}`;
    if (!s) throw new HttpError(404, 'not_found');
    if (s.status === 'closed') throw new HttpError(409, 'conversation_closed', 'This conversation is closed. Please start a new one.');
    await sql.begin(async (tx) => {
      await tx`insert into support_messages (conversation_id, sender_type, sender_id, body) values (${id}, 'user', ${c.userId!}, ${b.message})`;
      await tx`update support_conversations set status = 'open', last_message_at = now(), updated_at = now() where id = ${id}`;
    });
    return { ok: true };
  } },
];
export { flushOutbox };
