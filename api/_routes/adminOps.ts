import { DECIMALS } from '../_lib/money.js';
import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, RAW, parse, type Route, type Ctx } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { checkOtp } from '../_lib/otp.js';
import { notify } from '../_lib/notify.js';
import { revokeAllSessions } from '../_lib/session.js';
import { csvText } from '../_lib/statement-format.js';
import { ledgerMovement, runReconciliation } from '../_lib/recon.js';
import { CATALOG, isCoinCode, SEND } from '../_lib/chains.js';
import { br } from '../_lib/providers.js';
import { nairaPrice } from '../_lib/trading.js';

const ALL = ['super_admin', 'operations', 'finance', 'compliance', 'support', 'auditor'];
const FIN = ['super_admin', 'finance'], OPS = ['super_admin', 'operations', 'compliance'], SUP = ['super_admin', 'operations', 'support'];
const code = z.string().regex(/^\d{6}$/), uuid = z.string().uuid();
const qs = (c: Ctx) => Object.fromEntries(new URL(c.req.url!, 'http://x').searchParams);
const mask = (e: string) => { const [a, d] = e.split('@'); return `${a.slice(0, 2)}${'*'.repeat(Math.max(2, a.length - 2))}@${d}`; };
const stepUp = (c: Ctx, v: string) => checkOtp(c.adminEmail!, 'admin_action', v);     // sensitive actions need a fresh emailed code
const audit = (c: Ctx, action: string, target: string | null, meta: object = {}) =>
  db()`insert into audit_logs (actor_type, actor_id, action, target, meta, ip) values ('admin', ${c.adminId!}, ${action}, ${target}, ${db().json(meta as never)}, ${c.ip === 'unknown' ? null : c.ip})`;
const cursorOf = (rows: any[], limit: number, ts = 'ts') => { const l = rows[Math.min(rows.length, limit) - 1]; return rows.length > limit && l ? Buffer.from(`${l[ts]}|${l.id}`).toString('base64url') : null; };
const after = (cur?: string): [string, string] | null => { if (!cur) return null; const [t, i] = Buffer.from(cur, 'base64url').toString().split('|'); if (!t || !i) throw new HttpError(400, 'invalid_cursor'); return [t, i]; };

export const adminOpsRoutes: Route[] = [
  // OVERVIEW ------------------------------------------------------------------------------------
  { method: 'GET', path: '/api/admin/overview', admin: ALL, async handle() {
    const sql = db();
    const [u] = await sql`select (select count(*)::int from users) as total, (select count(*)::int from kyc_records where status = 'verified') as verified,
      (select count(distinct user_id)::int from user_sessions where last_used_at > now() - interval '30 days') as active30`;
    const byStatus = await sql`select status, count(*)::int as n from transactions group by status`;
    const volume = await sql`select type, asset, count(*)::int as n, sum(amount)::text as volume, sum(fee)::text as fees from transactions where status = 'SUCCESSFUL' group by type, asset order by type, asset`;
    const pendingW = await sql`select count(*)::int as n, coalesce(sum(amount), 0)::text as amount from transactions where type in ('withdrawal','crypto_withdrawal') and status in ('PENDING','PROCESSING','UNKNOWN','INITIATED')`;
    const revenue = await sql`select asset, balance::text from ledger_accounts where owner_user_id is null and kind = 'platform_fees' order by asset`;
    const clearing = await sql`select kind, asset, balance::text from ledger_accounts where owner_user_id is null and kind in ('provider_clearing','trade_clearing') order by kind, asset`;
    const [w] = await sql`select count(*)::int as n from webhook_events where status = 'failed'`;
    const [sp] = await sql`select count(*)::int as n from support_conversations where status in ('open','pending')`;
    const [rr] = await sql`select run_at, summary from reconciliation_reports order by run_at desc limit 1`;
    return { users: u, transactionsByStatus: byStatus, successfulVolume: volume, pendingWithdrawals: pendingW[0], revenue, providerPositions: clearing, ledgerMovementByProvider: await ledgerMovement(),
      failedWebhooks: w.n, openSupport: sp.n, lastReconciliation: rr ?? null };
  } },

  // USERS ---------------------------------------------------------------------------------------
  { method: 'GET', path: '/api/admin/users', admin: ALL, async handle(c) {
    const q = parse(z.object({ q: z.string().trim().max(80).optional(), cursor: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(50).default(25) }), qs(c));
    const sql = db(), a = after(q.cursor);
    const term = q.q?.toLowerCase();
    const rows = await sql`select u.id::text as id, u.email, u.status, u.created_at::text as ts, p.username, coalesce(k.status, 'none') as kyc from users u join user_profiles p on p.user_id = u.id left join kyc_records k on k.user_id = u.id
      where true ${term ? (term.includes('@') ? sql`and u.email = ${term}` : /^[0-9a-f-]{36}$/.test(term) ? sql`and u.id = ${term}::uuid` : sql`and p.username like ${term.replace(/[%_]/g, '') + '%'}`) : sql``}
      ${a ? sql`and (u.created_at, u.id) < (${a[0]}::timestamptz, ${a[1]}::uuid)` : sql``} order by u.created_at desc, u.id desc limit ${q.limit + 1}`;
    return { users: rows.slice(0, q.limit).map((r) => ({ id: r.id, email: mask(r.email), username: r.username, status: r.status, kyc: r.kyc, createdAt: r.ts })), nextCursor: cursorOf(rows, q.limit),
      hint: 'Emails are masked. Search by the full email address, username start, or user id.' };
  } },
  { method: 'GET', path: '/api/admin/users/:id', admin: ALL, async handle(c) {
    const id = parse(uuid, c.params!.id), reveal = qs(c).reveal === '1', sql = db();
    if (reveal && !['super_admin', 'compliance', 'support'].includes(c.adminRole!)) throw new HttpError(403, 'forbidden');
    const [u] = await sql`select u.email, u.status, u.created_at, u.email_verified_at, p.username, p.level, coalesce(k.status, 'none') as kyc, s.payout_restricted_until, s.pin_locked_until, (s.pin_hash is not null) as pin_set
      from users u join user_profiles p on p.user_id = u.id join user_security s on s.user_id = u.id left join kyc_records k on k.user_id = u.id where u.id = ${id}`;
    if (!u) throw new HttpError(404, 'not_found');
    if (reveal) await audit(c, 'admin.pii_viewed', id);
    const balances = await sql`select asset, kind, balance::text from ledger_accounts where owner_user_id = ${id} and kind like 'user_%' order by asset, kind`;
    const tx = await sql`select reference, type, status, asset, amount::text as amount, created_at from transactions where user_id = ${id} order by created_at desc limit 10`;
    const [dv] = await sql`select (select count(*)::int from user_devices where user_id = ${id}) as devices, (select count(*)::int from user_sessions where user_id = ${id} and revoked_at is null and expires_at > now()) as sessions`;
    const [ref] = await sql`select status from referrals where referred_id = ${id}`;
    return { id, email: reveal ? u.email : mask(u.email), username: u.username, status: u.status, level: u.level, kyc: u.kyc, pinSet: u.pin_set, payoutRestrictedUntil: u.payout_restricted_until, pinLockedUntil: u.pin_locked_until,
      createdAt: u.created_at, emailVerified: !!u.email_verified_at, devices: dv.devices, activeSessions: dv.sessions, referralStatus: ref?.status ?? null, balances, recentTransactions: tx };
  } },
  { method: 'POST', path: '/api/admin/users/:id/status', admin: OPS, secure: true, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ status: z.enum(['active', 'restricted', 'suspended']), reason: z.string().trim().min(5).max(300), code }), c.body);
    await limit(`admin:status:${c.adminId}`, 20, 3600); await stepUp(c, b.code);
    const [old] = await db()`select status from users where id = ${id}`; if (!old) throw new HttpError(404, 'not_found');
    if (old.status === 'closed') throw new HttpError(409, 'account_closed');
    await db()`update users set status = ${b.status} where id = ${id}`;
    if (b.status === 'suspended') await revokeAllSessions(id, 'admin_suspended');
    await audit(c, 'user.status_changed', id, { from: old.status, to: b.status, reason: b.reason });
    await notify(id, 'security', { event: 'account_status' });
    return { ok: true, status: b.status };
  } },

  // TRANSACTIONS --------------------------------------------------------------------------------
  { method: 'GET', path: '/api/admin/transactions', admin: ALL, async handle(c) {
    const q = parse(z.object({ q: z.string().regex(/^[A-Za-z0-9-]{3,60}$/).optional(), type: z.string().max(24).optional(), status: z.string().regex(/^[A-Z_]{4,20}$/).optional(), provider: z.enum(['safehaven', 'breet', 'zenvora']).optional(),
      email: z.string().email().optional(), from: z.string().date().optional(), to: z.string().date().optional(), cursor: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(50).default(25) }), qs(c));
    const sql = db(), a = after(q.cursor);
    const rows = await sql`select t.id::text as id, t.reference, t.type, t.status, t.asset, t.amount::text as amount, t.fee::text as fee, t.provider, t.provider_ref, t.created_at::text as ts, t.user_id::text as user_id, u.email
      from transactions t join users u on u.id = t.user_id where true
      ${q.q ? sql`and (t.reference ilike ${q.q + '%'} or t.provider_ref = ${q.q})` : sql``} ${q.type === 'crypto' ? sql`and t.type in ('buy','sell','crypto_deposit','crypto_withdrawal')` : q.type ? sql`and t.type = ${q.type}` : sql``} ${q.status ? sql`and t.status = ${q.status}` : sql``} ${q.provider ? sql`and t.provider = ${q.provider}` : sql``}
      ${q.email ? sql`and u.email = ${q.email.toLowerCase()}` : sql``} ${q.from ? sql`and t.created_at >= (${q.from}::date::timestamp at time zone 'Africa/Lagos')` : sql``} ${q.to ? sql`and t.created_at < ((${q.to}::date + 1)::timestamp at time zone 'Africa/Lagos')` : sql``}
      ${a ? sql`and (t.created_at, t.id) < (${a[0]}::timestamptz, ${a[1]}::uuid)` : sql``} order by t.created_at desc, t.id desc limit ${q.limit + 1}`;
    return { items: rows.slice(0, q.limit).map((r) => ({ reference: r.reference, type: r.type, status: r.status, asset: r.asset, amount: r.amount, fee: r.fee, provider: r.provider, providerRef: r.provider_ref, createdAt: r.ts, userId: r.user_id, email: mask(r.email) })), nextCursor: cursorOf(rows, q.limit) };
  } },
  { method: 'GET', path: '/api/admin/transactions/:ref', admin: ALL, async handle(c) {
    const sql = db();
    const [t] = await sql`select id::text as id, reference, type, status, asset, amount::text as amount, fee::text as fee, provider, provider_ref, user_id::text as user_id, metadata, created_at, completed_at, last_checked_at from transactions where reference = ${c.params!.ref}`;
    if (!t) throw new HttpError(404, 'not_found');
    const events = await sql`select from_status, to_status, source, detail, created_at from transaction_events where transaction_id = ${t.id} order by id`;
    const prov = await sql`select provider, status, amount::text as amount, checked_at from provider_transactions where provider_ref = ${t.reference} or provider_ref = ${t.provider_ref ?? ''}`;
    const journals = await sql`select j.reference, j.type, j.posted_at, (select jsonb_agg(jsonb_build_object('account', a.kind, 'asset', e.asset, 'side', e.side, 'amount', e.amount::text)) from ledger_entries e join ledger_accounts a on a.id = e.account_id where e.journal_id = j.id) as entries
      from ledger_journals j where j.user_id = ${t.user_id} and j.reference like ${'JRN-' + t.reference + '%'} order by j.posted_at`;
    return { ...t, events, providerRecords: prov, journals };
  } },
  { method: 'POST', path: '/api/admin/transactions/:ref/resolve', admin: FIN, secure: true, async handle(c) {
    const b = parse(z.object({ action: z.enum(['settle', 'release']), note: z.string().trim().min(5).max(300), code }), c.body);
    await limit(`admin:resolve:${c.adminId}`, 20, 3600); await stepUp(c, b.code);
    const sql = db();
    const [t] = await sql`select id::text as id, type, status, amount::text as amount, reference, provider_ref from transactions where reference = ${c.params!.ref}`;
    if (!t) throw new HttpError(404, 'not_found');
    if (!['REQUIRES_REVIEW', 'UNKNOWN'].includes(t.status)) throw new HttpError(409, 'not_reviewable', 'Only transactions under review or awaiting a result can be resolved.');
    let res: string;
    try {
      if (t.type === 'withdrawal' || t.type === 'crypto_withdrawal') [{ r: res }] = b.action === 'settle' ? await sql`select settle_withdrawal(${t.id}, 'admin') as r` : await sql`select fail_withdrawal(${t.id}, 'admin', ${b.note}) as r`;
      else if (t.type === 'buy' || t.type === 'sell') [{ r: res }] = b.action === 'settle' ? await sql`select settle_trade(${t.id}, 'admin', ${t.provider_ref}) as r` : await sql`select fail_trade(${t.id}, 'admin', ${b.note}) as r`;
      else if (t.type === 'deposit') { if (b.action === 'settle') [{ r: res }] = await sql`select credit_deposit(${t.id}, ${t.reference}, ${t.amount}, 'admin') as r`; else { await sql`select set_tx_status(${t.id}, 'FAILED', 'admin', ${sql.json({ note: b.note })})`; res = 'failed'; } }
      else throw new HttpError(400, 'not_resolvable');
    } catch (e: any) {
      if (e?.code === '23514') throw new HttpError(409, 'funds_not_held', 'The money for this transaction is no longer on hold. Use a documented balance adjustment instead.');
      throw e;
    }
    await audit(c, 'transaction.resolved', t.reference, { action: b.action, note: b.note, result: res });
    return { ok: true, result: res };
  } },

  { method: 'POST', path: '/api/admin/adjustments', admin: FIN, secure: true, async handle(c) {
    const b = parse(z.object({ userId: uuid, asset: z.string().regex(/^[A-Z0-9]{2,10}$/), direction: z.enum(['credit', 'debit']), amount: z.string().regex(/^[1-9]\d{0,17}$/), reason: z.string().trim().min(10).max(300), idempotencyKey: z.string().min(16).max(64), code }), c.body);
    await limit(`admin:adjust:${c.adminId}`, 10, 3600); await stepUp(c, b.code);
    let tid: string;
    try { [{ r: tid }] = await db()`select admin_adjust(${c.adminId!}, ${b.userId}, ${b.asset}, ${b.direction}, ${b.amount}, ${b.reason}, ${'adj:' + b.idempotencyKey}) as r`; }
    catch (e: any) { if (e?.code === '23514') throw new HttpError(400, 'insufficient_funds'); if (e?.code === '23503') throw new HttpError(404, 'user_not_found'); throw e; }
    await audit(c, 'ledger.adjustment', tid, { userId: b.userId, asset: b.asset, direction: b.direction, amount: b.amount, reason: b.reason });
    return { ok: true, transactionId: tid };
  } },

  { method: 'GET', path: '/api/admin/audit', admin: ALL, async handle(c) {
    const q = parse(z.object({ cursor: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), action: z.string().max(60).optional() }), qs(c));
    const sql = db();
    const rows = await sql`select id, actor_type, actor_id, action, target, meta, created_at from audit_logs where true ${q.action ? sql`and action = ${q.action}` : sql``} ${q.cursor ? sql`and id < ${q.cursor}::bigint` : sql``} order by id desc limit ${q.limit + 1}`;
    return { items: rows.slice(0, q.limit), nextCursor: rows.length > q.limit ? String(rows[q.limit - 1].id) : null };
  } },

  { method: 'GET', path: '/api/admin/reports/transactions', admin: ['super_admin', 'finance', 'operations', 'auditor'], async handle(c) {
    const q = parse(z.object({ from: z.string().date(), to: z.string().date(), type: z.string().max(24).optional() }), qs(c));
    await limit(`admin:report:${c.adminId}`, 6, 60);
    const sql = db();
    const rows = await sql`select to_char(t.created_at at time zone 'Africa/Lagos', 'YYYY-MM-DD HH24:MI') as at, t.reference, t.user_id::text as user_id, t.type, t.status, t.provider, t.provider_ref, t.asset, t.amount::text as amount, t.fee::text as fee
      from transactions t where t.created_at >= (${q.from}::date::timestamp at time zone 'Africa/Lagos') and t.created_at < ((${q.to}::date + 1)::timestamp at time zone 'Africa/Lagos') ${q.type === 'crypto' ? sql`and t.type in ('buy','sell','crypto_deposit','crypto_withdrawal')` : q.type ? sql`and t.type = ${q.type}` : sql``} order by t.created_at limit 50001`;
    if (rows.length > 50000) throw new HttpError(413, 'range_too_large');
    const head = ['Date (Africa/Lagos)', 'Reference', 'User', 'Type', 'Status', 'Provider', 'Provider reference', 'Asset', 'Amount (minor units)', 'Fee (minor units)'];
    const csv = '\ufeff' + [head.map(csvText).join(','), ...rows.map((r) => [r.at, r.reference, r.user_id, r.type, r.status, r.provider, r.provider_ref, r.asset, r.amount, r.fee].map(csvText).join(','))].join('\r\n') + '\r\n';
    await audit(c, 'report.exported', 'transactions', { from: q.from, to: q.to, rows: rows.length });
    c.res.setHeader('content-type', 'text/csv; charset=utf-8'); c.res.setHeader('content-disposition', `attachment; filename="zenvora-transactions-${q.from}_${q.to}.csv"`);
    c.res.status(200).send(Buffer.from(csv, 'utf8')); return RAW;
  } },

  // RECONCILIATION ------------------------------------------------------------------------------
  { method: 'GET', path: '/api/admin/reconciliation', admin: ALL, async handle() {
    const sql = db();
    const [latest] = await sql`select id::text as id, run_at, run_by, summary, findings from reconciliation_reports order by run_at desc limit 1`;
    const history = await sql`select id::text as id, run_at, run_by, summary from reconciliation_reports order by run_at desc limit 14`;
    const snaps = await sql`select provider, asset, balance::text, note, created_at from provider_balance_snapshots order by created_at desc limit 20`;
    return { latest: latest ?? null, history, snapshots: snaps };
  } },
  { method: 'POST', path: '/api/admin/reconciliation/run', admin: ['super_admin', 'finance', 'operations'], async handle(c) {
    await limit(`admin:recon:${c.adminId}`, 6, 3600);
    const r = await runReconciliation(c.adminEmail!); await audit(c, 'reconciliation.run', r.id, r.summary); return r;
  } },
  // The admin copies each provider's own dashboard balance here. Later reports compare provider change with ledger change.
  { method: 'POST', path: '/api/admin/provider-balances', admin: FIN, secure: true, async handle(c) {
    const b = parse(z.object({ provider: z.enum(['safehaven', 'breet']), asset: z.string().regex(/^[A-Z0-9]{2,10}$/), balance: z.string().regex(/^\d{1,18}$/), note: z.string().max(200).optional(), code }), c.body);
    await stepUp(c, b.code);
    const mv = (await ledgerMovement()).find((m) => m.provider === b.provider && m.asset === b.asset)?.net ?? '0';
    await db()`insert into provider_balance_snapshots (provider, asset, balance, ledger_movement, note, entered_by) values (${b.provider}, ${b.asset}, ${b.balance}, ${mv}, ${b.note ?? null}, ${c.adminId!})`;
    await audit(c, 'provider_balance.recorded', `${b.provider}:${b.asset}`, { balance: b.balance });
    return { ok: true };
  } },

  // ASSETS: which coins customers can see and use ------------------------------------------------
  { method: 'GET', path: '/api/admin/assets', admin: ALL, async handle() {
    const rows = await db()`select a.code, a.enabled, (select coalesce(sum(balance), 0)::text from ledger_accounts l where l.asset = a.code and l.owner_user_id is not null and l.kind = 'user_available') as customer_holdings
      from assets a where a.kind = 'crypto' order by a.code`;
    return { assets: rows.map((r) => ({ code: r.code, name: CATALOG[r.code]?.name ?? r.code, enabled: r.enabled, customerHoldings: r.customer_holdings, tradable: !!CATALOG[r.code]?.tradable, receivable: !!CATALOG[r.code]?.receivable, sendable: !!CATALOG[r.code]?.sendable })),
      note: 'Switch a coin on only after its Breet test checks pass. Switching it off hides it from customers; deposits of a switched-off coin are not credited.' };
  } },
  // Adds every coin Breet lists, switched OFF. Switching one on is a separate, confirmed step.
  { method: 'POST', path: '/api/admin/assets/sync', admin: ['super_admin'], async handle(c) {
    let list;
    try { list = await br().assets(); } catch { throw new HttpError(503, 'provider_unavailable', 'Could not read the coin list from Breet. Check the BREET_* settings.'); }
    const codes = [...new Set(list.map((a) => a.symbol))].filter(isCoinCode);
    let added = 0;
    for (const code of codes) {
      added += (await db()`insert into assets (code, kind, decimals, enabled) values (${code}, 'crypto', ${DECIMALS[code]}, false) on conflict (code) do nothing returning code`).length;
      if (!(code in SEND)) continue;
      const [have] = await db()`select 1 from system_settings where key = ${'crypto_withdrawal.min.' + code}`;
      if (have) continue;
      let price: bigint;
      try { price = await nairaPrice(code); } catch { continue; } // no price, no sending until the next load
      const usdt = await nairaPrice('USDT'), unit = 10n ** BigInt(DECIMALS[code]);
      const worth = (usd: bigint) => ((usd * usdt * unit) / price).toString(); // that many dollars, in this coin
      for (const [k, v] of [['min', worth(11n)], ['fee', '0'], ['daily_limit', worth(2000n)]]) await db()`insert into system_settings (key, value) values (${`crypto_withdrawal.${k}.${code}`}, ${Number(v)}) on conflict (key) do nothing`;
    }
    await audit(c, 'asset.synced', 'breet', { added });
    return { added, listed: codes.length };
  } },
  { method: 'POST', path: '/api/admin/assets/:code/enabled', admin: ['super_admin'], secure: true, async handle(c) {
    const b = parse(z.object({ enabled: z.boolean(), code }), c.body);
    const asset = parse(z.string().regex(/^[A-Z0-9]{2,10}$/), c.params!.code);
    if (!CATALOG[asset]) throw new HttpError(404, 'not_found');
    await stepUp(c, b.code);
    await db()`select set_asset_enabled(${asset}, ${b.enabled})`;
    await audit(c, b.enabled ? 'asset.enabled' : 'asset.disabled', asset);
    return { ok: true };
  } },

  // SUPPORT INBOX -------------------------------------------------------------------------------
  { method: 'GET', path: '/api/admin/support', admin: ALL, async handle(c) {
    const q = parse(z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), mine: z.enum(['1']).optional(), escalated: z.enum(['1']).optional() }), qs(c));
    const sql = db();
    const rows = await sql`select s.id::text as id, s.category, s.subject, s.status, s.escalated, s.assigned_admin::text as assigned, s.last_message_at, u.email from support_conversations s join users u on u.id = s.user_id where true
      ${q.status ? sql`and s.status = ${q.status}` : sql``} ${q.mine ? sql`and s.assigned_admin = ${c.adminId!}` : sql``} ${q.escalated ? sql`and s.escalated` : sql``} order by s.escalated desc, s.last_message_at desc limit 100`;
    return { conversations: rows.map((r) => ({ ...r, email: mask(r.email), mine: r.assigned === c.adminId })) };
  } },
  { method: 'GET', path: '/api/admin/support/:id', admin: ALL, async handle(c) {
    const id = parse(uuid, c.params!.id), sql = db();
    const [s] = await sql`select s.id::text as id, s.category, s.subject, s.status, s.escalated, s.assigned_admin::text as assigned, s.user_id::text as user_id, u.email from support_conversations s join users u on u.id = s.user_id where s.id = ${id}`;
    if (!s) throw new HttpError(404, 'not_found');
    const msgs = await sql`select sender_type, body, created_at from support_messages where conversation_id = ${id} order by created_at, id`;
    return { ...s, email: mask(s.email), messages: msgs.map((m) => ({ from: m.sender_type, body: m.body, at: m.created_at })) };
  } },
  { method: 'POST', path: '/api/admin/support/:id/reply', admin: SUP, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ message: z.string().trim().min(1).max(2000) }), c.body), sql = db();
    const [s] = await sql`select user_id::text as user_id, subject, status from support_conversations where id = ${id}`;
    if (!s) throw new HttpError(404, 'not_found'); if (s.status === 'closed') throw new HttpError(409, 'conversation_closed');
    await sql.begin(async (tx) => {
      await tx`insert into support_messages (conversation_id, sender_type, sender_id, body) values (${id}, 'admin', ${c.adminId!}, ${b.message})`;
      await tx`update support_conversations set status = 'pending', last_message_at = now(), updated_at = now(), assigned_admin = coalesce(assigned_admin, ${c.adminId!}) where id = ${id}`;
    });
    await notify(s.user_id, 'support', { subject: s.subject, conversation: id });     // the customer is told in-app and by email
    await audit(c, 'support.replied', id);
    return { ok: true };
  } },
  { method: 'POST', path: '/api/admin/support/:id/assign', admin: SUP, async handle(c) {
    const id = parse(uuid, c.params!.id); const r = await db()`update support_conversations set assigned_admin = ${c.adminId!}, updated_at = now() where id = ${id} returning id`;
    if (!r.length) throw new HttpError(404, 'not_found'); await audit(c, 'support.assigned', id); return { ok: true };
  } },
  { method: 'POST', path: '/api/admin/support/:id/status', admin: SUP, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']) }), c.body);
    const r = await db()`update support_conversations set status = ${b.status}, updated_at = now() where id = ${id} returning id`;
    if (!r.length) throw new HttpError(404, 'not_found'); await audit(c, 'support.status', id, { status: b.status }); return { ok: true };
  } },
  { method: 'POST', path: '/api/admin/support/:id/escalate', admin: SUP, async handle(c) {
    const id = parse(uuid, c.params!.id); const r = await db()`update support_conversations set escalated = true, updated_at = now() where id = ${id} returning id`;
    if (!r.length) throw new HttpError(404, 'not_found'); await audit(c, 'support.escalated', id); return { ok: true };
  } },
];
