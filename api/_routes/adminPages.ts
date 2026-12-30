import { z } from 'zod';
import { db } from '../_lib/db.js';
import { HttpError, parse, type Ctx, type Route } from '../_lib/http.js';
import { limit } from '../_lib/ratelimit.js';
import { checkOtp } from '../_lib/otp.js';
import { notify } from '../_lib/notify.js';
import { hashPassword } from '../_lib/secrets.js';
import { SERVICES } from '../_lib/services.js';

const ALL = ['super_admin', 'operations', 'finance', 'compliance', 'support', 'auditor'];
const ROLES = z.enum(['super_admin', 'operations', 'finance', 'compliance', 'support', 'auditor']);
const code = z.string().regex(/^\d{6}$/), uuid = z.string().uuid();
const stepUp = (c: Ctx, v: string) => checkOtp(c.adminEmail!, 'admin_action', v);
const audit = (c: Ctx, action: string, target: string | null, meta: object = {}) =>
  db()`insert into audit_logs (actor_type, actor_id, action, target, meta, ip) values ('admin', ${c.adminId!}, ${action}, ${target}, ${db().json(meta as never)}, ${c.ip === 'unknown' ? null : c.ip})`;
const mask = (e: string) => e.replace(/^(.{2})[^@]*/, '$1***');
const money = (m: unknown, a: string) => ({ m: String(m ?? 0), a });
const when = (d: unknown) => (d ? { t: new Date(d as string).toISOString() } : '—');
const row = (c: unknown[], id?: string) => ({ id, c });
const table = (title: string, columns: string[], rows: ReturnType<typeof row>[], kind?: string) => ({ title, columns, rows, kind });
const stat = (label: string, value: unknown) => ({ label, value });
const bars = (title: string, rows: any[]) => ({ title, points: rows.map((r) => [r.k, Number(r.v)]) });

type Q = { q: string; offset?: number };
type Page = { stats?: ReturnType<typeof stat>[]; charts?: ReturnType<typeof bars>[]; tables?: ReturnType<typeof table>[]; note?: string; total?: number };

async function customers(filter: 'all' | 'verified' | 'pending' | 'nodebit' | 'crypto', { q, offset = 0 }: Q): Promise<Page> {
  const sql = db(), like = `%${q.toLowerCase().replace(/[%_\\]/g, '')}%`;
  const where = { all: sql`true`, verified: sql`k.status = 'verified'`, pending: sql`coalesce(k.status, 'none') <> 'verified' and u.status <> 'closed'`, nodebit: sql`u.status = 'restricted'`,
    crypto: sql`(exists (select 1 from crypto_deposit_addresses x where x.user_id = u.id) or exists (select 1 from transactions t where t.user_id = u.id and t.type in ('buy','sell','crypto_deposit','crypto_withdrawal')))` }[filter];
  const rows = await sql`select u.id::text as id, u.email, u.status, u.created_at, p.username, coalesce(k.status, 'none') as kyc,
      (select balance::text from ledger_accounts l where l.owner_user_id = u.id and l.kind = 'user_available' and l.asset = 'NGN') as ngn, count(*) over()::int as total
    from users u join user_profiles p on p.user_id = u.id left join kyc_records k on k.user_id = u.id
    where ${where} and (${q} = '' or u.email like ${like} or p.username like ${like}) order by u.created_at desc limit 50 offset ${offset}`;
  return { stats: [stat('Matching customers', rows[0]?.total ?? 0)], note: filter === 'nodebit' ? 'No-debit customers can sign in but cannot move money out. Open a customer to place or lift it.' : 'Newest first, 50 per page.', total: rows[0]?.total ?? 0,
    tables: [table('Customers', ['Customer', 'Email', 'Status', 'KYC', 'Naira balance', 'Joined'], rows.map((r) => row([r.username ?? '—', mask(r.email), r.status, r.kyc, money(r.ngn, 'NGN'), when(r.created_at)], r.id)), 'user')] };
}

async function entries(title: string, where: any) {
  const rows = await db()`select j.posted_at, j.reference, j.type, a.kind, e.side, e.asset, e.amount::text as amount from ledger_entries e join ledger_journals j on j.id = e.journal_id join ledger_accounts a on a.id = e.account_id where ${where} order by e.id desc limit 200`;
  return table(title, ['When', 'Journal', 'Type', 'Account', 'Side', 'Amount'], rows.map((r) => row([when(r.posted_at), r.reference, r.type, r.kind.replace(/_/g, ' '), r.side === 'D' ? 'Debit' : 'Credit', money(r.amount, r.asset)])));
}

async function pnl(cryptoOnly: boolean): Promise<Page> {
  const sql = db();
  const only = cryptoOnly ? sql`and t.type in ('buy','sell','crypto_withdrawal','crypto_deposit')` : sql``;
  const income = await sql`select to_char(date_trunc('month', t.created_at at time zone 'Africa/Lagos'), 'YYYY-MM') as month, t.type, t.asset, count(*)::int as n, sum(t.fee)::text as fees from transactions t where t.status = 'SUCCESSFUL' and t.fee > 0 ${only} group by 1, 2, 3 order by 1 desc, 2 limit 120`;
  const costs = await sql`select t.asset, coalesce(sum(p.fee), 0)::text as fee from provider_transactions p join transactions t on t.provider = p.provider and t.provider_ref = p.provider_ref where t.status = 'SUCCESSFUL' ${only} group by t.asset`;
  const [ref] = await sql`select coalesce(sum(bonus_kobo), 0)::text as bonus from referrals where status = 'rewarded'`;
  const totals = new Map<string, bigint>();
  for (const r of income) totals.set(r.asset, (totals.get(r.asset) ?? 0n) + BigInt(r.fees));
  for (const r of costs) totals.set(r.asset, (totals.get(r.asset) ?? 0n) - BigInt(r.fee));
  if (!cryptoOnly) totals.set('NGN', (totals.get('NGN') ?? 0n) - BigInt(ref.bonus));
  return { note: 'Gross margin from recorded data: customer fees minus provider fees' + (cryptoOnly ? '' : ' and referral bonuses') + '. Exchange spread, salaries, hosting and other operating costs are not recorded here. Each currency is shown separately.',
    stats: [...totals].map(([a, v]) => stat(`Net (${a})`, money(v, a))),
    tables: [table('Fee income by month', ['Month', 'Type', 'Count', 'Fees'], income.map((r) => row([r.month, r.type, r.n, money(r.fees, r.asset)]))),
      table('Costs', ['Cost', 'Amount'], [...costs.filter((r) => r.fee !== '0').map((r) => row(['Provider fees', money(r.fee, r.asset)])), ...(cryptoOnly ? [] : [row(['Referral bonuses', money(ref.bonus, 'NGN')])])])] };
}

async function analytics(cryptoOnly: boolean): Promise<Page> {
  const sql = db();
  const only = cryptoOnly ? sql`and type in ('buy','sell','crypto_deposit','crypto_withdrawal')` : sql``;
  const daily = await sql`select to_char(d, 'DD Mon') as k, (select count(*) from transactions where (created_at at time zone 'Africa/Lagos')::date = d::date ${only})::int as v from generate_series((now() at time zone 'Africa/Lagos')::date - 13, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d`;
  const types = await sql`select type as k, count(*)::int as v from transactions where true ${only} group by type order by v desc`;
  const status = await sql`select status as k, count(*)::int as v from transactions where true ${only} group by status order by v desc`;
  const vol = await sql`select type, asset, count(*)::int as n, sum(amount)::text as volume, sum(fee)::text as fees from transactions where status = 'SUCCESSFUL' ${only} group by type, asset order by type`;
  const total = status.reduce((n, r) => n + r.v, 0), ok = status.find((r) => r.k === 'SUCCESSFUL')?.v ?? 0;
  return { stats: [stat('Transactions', total), stat('Success rate', total ? `${Math.round((ok / total) * 100)}%` : '—')], charts: [bars('Transactions, last 14 days', daily), bars('By type', types), bars('By status', status)],
    tables: [table('Successful volume', ['Type', 'Count', 'Volume', 'Fees'], vol.map((r) => row([r.type, r.n, money(r.volume, r.asset), money(r.fees, r.asset)])))] };
}

const PAGES: Record<string, (p: Q) => Promise<Page>> = {
  dashboard: async () => {
    const sql = db();
    const [s] = await sql`select (select count(*)::int from users) as users, (select count(*)::int from users where created_at > now() - interval '7 days') as new7,
      (select count(*)::int from kyc_records where status = 'verified') as verified, (select count(*)::int from users where status = 'restricted') as nodebit,
      (select count(*)::int from transactions where created_at > now() - interval '24 hours') as tx24, (select count(*)::int from transactions where status in ('REQUIRES_REVIEW','UNKNOWN')) as review,
      (select count(*)::int from support_conversations where status in ('open','pending')) as support, (select count(*)::int from webhook_events where status = 'failed') as hooks`;
    const signups = await sql`select to_char(d, 'DD Mon') as k, (select count(*) from users where (created_at at time zone 'Africa/Lagos')::date = d::date)::int as v from generate_series((now() at time zone 'Africa/Lagos')::date - 13, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d`;
    const balances = await sql`select a.code, coalesce((select sum(balance) from ledger_accounts where asset = a.code and owner_user_id is not null), 0)::text as held, coalesce((select sum(balance) from ledger_accounts where asset = a.code and owner_user_id is null and kind = 'platform_fees'), 0)::text as fees from assets a order by (a.code <> 'NGN'), a.code`;
    const volume = await sql`select to_char(d, 'DD Mon') as k, (select coalesce(sum(amount), 0) / 100 from transactions where status = 'SUCCESSFUL' and asset = 'NGN' and (created_at at time zone 'Africa/Lagos')::date = d::date)::float8 as v from generate_series((now() at time zone 'Africa/Lagos')::date - 13, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d`;
    const a = await analytics(false);
    const recent = await sql`select reference, type, status, asset, amount::text as amount, created_at from transactions order by created_at desc limit 8`;
    const ngn = balances.find((r) => r.code === 'NGN');
    return { stats: [stat('Customer funds', money(ngn?.held, 'NGN')), stat('Fees earned', money(ngn?.fees, 'NGN')), stat('Customers', s.users), stat('Transactions (24h)', s.tx24),
        stat('New (7 days)', s.new7), stat('Verified', s.verified), stat('No debit', s.nodebit), stat('Need review', s.review), stat('Open support', s.support), stat('Failed webhooks', s.hooks)],
      charts: [bars('Naira volume (₦), last 14 days', volume), bars('New sign-ups, last 14 days', signups), a.charts![2], a.charts![1]],
      tables: [table('Latest transactions', ['When', 'Type', 'Status', 'Amount', 'Reference'], recent.map((r) => row([when(r.created_at), r.type, r.status, money(r.amount, r.asset), r.reference]))),
        table('Wallets', ['Asset', 'Customers hold', 'Fees earned'], balances.map((r) => row([r.code, money(r.held, r.code), money(r.fees, r.code)])))] };
  },
  'customers-all': (p) => customers('all', p), 'customers-verified': (p) => customers('verified', p), 'customers-pending': (p) => customers('pending', p), 'customers-nodebit': (p) => customers('nodebit', p),
  'tx-analytics': () => analytics(false),
  'org-ledger': async () => {
    const rows = await db()`select kind, asset, balance::text as balance from ledger_accounts where owner_user_id is null order by kind, asset`;
    return { tables: [table('Company accounts', ['Account', 'Balance'], rows.map((r) => row([r.kind.replace(/_/g, ' '), money(r.balance, r.asset)]))), await entries('Latest company entries', db()`a.owner_user_id is null`)] };
  },
  'ledger-audit': async () => {
    const sql = db();
    const unbalanced = await sql`select j.reference, e.asset, sum(case when e.side = 'D' then e.amount else -e.amount end)::text as diff from ledger_entries e join ledger_journals j on j.id = e.journal_id group by j.reference, e.asset having sum(case when e.side = 'D' then e.amount else -e.amount end) <> 0 limit 100`;
    const drift = await sql`select a.id::text as id, a.kind, a.asset, a.balance::text as stored, coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0)::text as computed from ledger_accounts a left join ledger_entries e on e.account_id = a.id group by a.id having a.balance <> coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0) limit 100`;
    return { stats: [stat('Unbalanced journals', unbalanced.length), stat('Accounts that drifted', drift.length)], note: 'Both numbers should be 0. Anything else needs a finance review before more money moves.',
      tables: [table('Unbalanced journals', ['Journal', 'Difference'], unbalanced.map((r) => row([r.reference, money(r.diff, r.asset)]))), table('Drifted accounts', ['Account', 'Stored', 'From entries'], drift.map((r) => row([`${r.kind} ${r.id.slice(0, 8)}`, money(r.stored, r.asset), money(r.computed, r.asset)]))), await entries('Latest ledger entries', sql`true`)] };
  },
  pnl: () => pnl(false), 'crypto-pnl': () => pnl(true),
  'crypto-overview': async (p) => {
    const sql = db();
    const held = await sql`select a.code, a.enabled, coalesce(sum(l.balance), 0)::text as held, count(distinct l.owner_user_id) filter (where l.balance > 0)::int as holders from assets a left join ledger_accounts l on l.asset = a.code and l.owner_user_id is not null where a.kind = 'crypto' group by a.code order by a.code`;
    const a = await analytics(true);
    return { stats: a.stats, charts: a.charts, tables: [table('Coins', ['Coin', 'Switched on', 'Customers hold', 'Holders'], held.map((r) => row([r.code, r.enabled ? 'yes' : 'no', money(r.held, r.code), r.holders]))), ...a.tables!] };
  },
  'crypto-users': (p) => customers('crypto', p),
  'api-logs': async ({ q, offset = 0 }) => {
    const sql = db(), like = `%${q.replace(/[%_\\]/g, '')}%`;
    const [s] = await sql`select count(*)::int as n, count(*) filter (where status >= 500)::int as server, count(*) filter (where status between 400 and 499)::int as client, coalesce(round(avg(ms)), 0)::int as ms from api_logs where created_at > now() - interval '24 hours'`;
    const rows = await sql`select created_at, method, path, status, ms, code, request_id from api_logs where ${q} = '' or path ilike ${like} or code ilike ${like} or status::text = ${q} or request_id = ${q} order by created_at desc limit 50 offset ${offset}`;
    const [m] = await sql`select count(*)::int as n from api_logs where ${q} = '' or path ilike ${like} or code ilike ${like} or status::text = ${q} or request_id = ${q}`;
    return { total: m.n, stats: [stat('Logged (24h)', s.n), stat('Server errors', s.server), stat('Rejected requests', s.client), stat('Average ms', s.ms)], note: 'Changes and failed requests are recorded. Successful reads are not. No request bodies are stored. Kept for 14 days.',
      tables: [table('Requests', ['When', 'Method', 'Path', 'Status', 'ms', 'Error', 'Request ID'], rows.map((r) => row([when(r.created_at), r.method, r.path, r.status, r.ms, r.code ?? '—', r.request_id])))] };
  },
  treasury: async () => {
    const { treasury } = await import('../_lib/sweep.js');
    let t; try { t = await treasury(); } catch { throw new HttpError(503, 'provider_unavailable', 'Could not read balances from Breet. Check the BREET_* settings.'); }
    const short = t.owedKobo > t.haveKobo;
    return { note: short ? 'WARNING: Breet holds less than customers are owed. Top up Breet.' : 'Breet covers what customers hold at current rates. Prices move, so keep a buffer.',
      stats: [stat('Customers are owed', money(t.owedKobo, 'NGN')), stat('Breet holds', money(t.haveKobo, 'NGN')), stat(short ? 'Shortfall' : 'Surplus', money(short ? t.owedKobo - t.haveKobo : t.haveKobo - t.owedKobo, 'NGN')), stat('Breet USD', t.usd.toFixed(2))],
      tables: [table('Coins held by customers', ['Coin', 'Amount', 'Value now'], t.coins.map((c) => row([c.coin, money(c.held, c.coin), money(c.valueKobo, 'NGN')])))] };
  },
  fraud: async () => {
    const rows = await db()`select f.id::text as id, u.email, f.rule, f.detail, f.status, f.created_at from fraud_flags f join users u on u.id = f.user_id order by (f.status = 'open') desc, f.created_at desc limit 100`;
    return { note: 'While a case is open the customer cannot move money out. Select a case to decide it.',
      tables: [table('Held for review', ['Email', 'Rule', 'Amount', 'Status', 'When'], rows.map((r) => row([mask(r.email), r.rule.replace(/_/g, ' '), money(r.detail.kobo, 'NGN'), r.status, when(r.created_at)], r.id)), 'fraud')] };
  },
  notifications: async () => {
    const [s] = await db()`select (select count(*)::int from transactions where status in ('REQUIRES_REVIEW','UNKNOWN')) as review, (select count(*)::int from fraud_flags where status = 'open') as fraud, (select count(*)::int from webhook_events where status = 'failed') as hooks,
      (select count(*)::int from support_conversations where status = 'open') as support, (select count(*)::int from account_deletion_requests where status = 'pending') as closures,
      (select count(*)::int from api_logs where status >= 500 and created_at > now() - interval '24 hours') as errors, (select count(*)::int from email_outbox where status = 'failed') as mail,
      (select count(*)::int from users where email_verified_at is null and created_at < now() - interval '1 hour') as stuck`;
    const list: [number, string, string][] = [[s.fraud, 'accounts are held by fraud rules', 'fraud'], [s.review, 'transactions need review', 'tx-review'], [s.hooks, 'payment webhooks failed', 'recon'], [s.errors, 'server errors in the last 24 hours', 'api-logs'], [s.support, 'support messages are unanswered', 'support'], [s.closures, 'account closure requests are waiting', 'closures'], [s.mail, 'emails could not be sent', 'api-logs'], [s.stuck, 'sign-ups never verified their email', 'kyc']];
    const open = list.filter(([n]) => n > 0);
    return { note: open.length ? 'Click an alert to open it.' : 'All clear. Nothing needs your attention.', tables: [table('Alerts', ['Alert'], open.map(([n, label, to]) => row([`${n} ${label}`], to)), 'nav')] };
  },
  kyc: async ({ q, offset = 0 }) => {
    const like = `%${q.toLowerCase().replace(/[%_\\]/g, '')}%`;
    const rows = await db()`select u.id::text as id, u.email, u.email_verified_at, u.created_at, coalesce(k.status, 'none') as kyc, coalesce(r.hits, 0) as hits,
        (select meta->>'reason' from audit_logs a where a.actor_id = u.id::text and a.action = 'kyc.failed' order by a.id desc limit 1) as reason
      from users u left join kyc_records k on k.user_id = u.id left join rate_limits r on r.key = 'kyc:user:' || u.id::text and r.window_start > now() - interval '24 hours'
      where u.status <> 'closed' and (u.email_verified_at is null or coalesce(k.status, 'none') <> 'verified') and (${q} = '' or u.email like ${like})
      order by (r.hits is not null) desc, u.created_at desc limit 50 offset ${offset}`;
    const [m] = await db()`select count(*)::int as n from users u left join kyc_records k on k.user_id = u.id where u.status <> 'closed' and (u.email_verified_at is null or coalesce(k.status, 'none') <> 'verified') and (${q} = '' or u.email like ${like})`;
    return { total: m.n, note: 'Select a customer to fix a stuck verification. Identity itself can only be verified by the BVN and selfie check.',
      tables: [table('Verification problems', ['Email', 'Email verified', 'KYC', 'Attempts today', 'Last failure', 'Joined'], rows.map((r) => row([mask(r.email), r.email_verified_at ? 'yes' : 'no', r.kyc, r.hits, r.reason ?? '—', when(r.created_at)], r.id)), 'kyc')] };
  },
};

export const adminPageRoutes: Route[] = [
  { method: 'GET', path: '/api/admin/page/:name', admin: ALL, async handle(c) {
    const page = PAGES[c.params!.name]; if (!page || !Object.hasOwn(PAGES, c.params!.name)) throw new HttpError(404, 'not_found');
    const sp = new URL(c.req.url!, 'http://x').searchParams;
    return page({ q: (sp.get('q') ?? '').trim().slice(0, 80), offset: Math.min(100000, Math.max(0, Number(sp.get('page')) || 0)) * 50 });
  } },

  { method: 'POST', path: '/api/admin/kyc/:id/fix', admin: ['super_admin', 'compliance', 'support'], async handle(c) {
    const id = parse(uuid, c.params!.id), { action } = parse(z.object({ action: z.enum(['reset_attempts', 'remind']) }), c.body);
    await limit(`admin:kycfix:${c.adminId}`, 60, 3600);
    if (action === 'reset_attempts') await db()`delete from rate_limits where key = ${'kyc:user:' + id}`;
    else { await limit(`admin:remind:${id}`, 1, 86400); await notify(id, 'system', { title: 'Finish verifying your account', body: 'Open Settings and complete identity verification with your BVN and a clear selfie taken in good light.' }); }
    await audit(c, `kyc.${action}`, id);
    return { ok: true };
  } },
  { method: 'POST', path: '/api/admin/kyc/:id/verify-email', admin: ['super_admin', 'compliance'], secure: true, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ code, note: z.string().trim().min(5).max(300) }), c.body);
    await stepUp(c, b.code);
    await db()`update users set email_verified_at = coalesce(email_verified_at, now()) where id = ${id}`;
    await audit(c, 'user.email_verified_by_admin', id, { note: b.note });
    return { ok: true };
  } },

  { method: 'POST', path: '/api/admin/fraud/:id', admin: ['super_admin', 'compliance'], secure: true, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ decision: z.enum(['cleared', 'confirmed']), code }), c.body);
    await stepUp(c, b.code);
    await db()`update fraud_flags set status = ${b.decision}, decided_at = now(), decided_by = ${c.adminId!} where id = ${id}`;
    await audit(c, `fraud.${b.decision}`, id);
    return { ok: true };
  } },

  { method: 'GET', path: '/api/admin/services', admin: ALL, async handle() {
    const rows = await db()`select key, (value #>> '{}') as value from system_settings where key like 'service.%'`;
    const off = new Set(rows.filter((r) => r.value === '0').map((r) => r.key.slice(8)));
    return { services: Object.entries(SERVICES).map(([key, s]) => ({ key, label: s.label, on: !off.has(key) })) };
  } },
  { method: 'POST', path: '/api/admin/services', admin: ['super_admin'], secure: true, async handle(c) {
    const b = parse(z.object({ key: z.enum(Object.keys(SERVICES) as [string, ...string[]]), on: z.boolean(), code }), c.body);
    await stepUp(c, b.code);
    await db()`insert into system_settings (key, value, updated_at) values (${'service.' + b.key}, ${b.on ? 1 : 0}, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`;
    await audit(c, b.on ? 'service.resumed' : 'service.paused', b.key);
    return { ok: true };
  } },

  { method: 'GET', path: '/api/admin/team', admin: ALL, async handle() {
    return { members: await db()`select id::text as id, email, role, status, created_at from admin_users order by created_at` };
  } },
  { method: 'POST', path: '/api/admin/team', admin: ['super_admin'], secure: true, async handle(c) {
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(14).max(128), role: ROLES, code }), c.body);
    await stepUp(c, b.code);
    const hash = await hashPassword(b.password);
    try { await db()`insert into admin_users (email, password_hash, role) values (${b.email}, ${hash}, ${b.role})`; }
    catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'admin_exists'); throw e; }
    await audit(c, 'team.added', b.email, { role: b.role });
    return { ok: true };
  } },
  { method: 'POST', path: '/api/admin/team/:id', admin: ['super_admin'], secure: true, async handle(c) {
    const id = parse(uuid, c.params!.id), b = parse(z.object({ role: ROLES, status: z.enum(['active', 'disabled']), code }), c.body);
    if (id === c.adminId) throw new HttpError(409, 'self_change'); // also guarantees one super admin always remains
    await stepUp(c, b.code);
    await db()`update admin_users set role = ${b.role}, status = ${b.status} where id = ${id}`;
    await db()`update admin_sessions set revoked_at = now() where admin_id = ${id} and revoked_at is null`;
    await audit(c, 'team.changed', id, { role: b.role, status: b.status });
    return { ok: true };
  } },

  { method: 'GET', path: '/api/admin/campaigns', admin: ALL, async handle() {
    return { items: await db()`select created_at, meta from audit_logs where action = 'campaign.sent' order by id desc limit 50` };
  } },
  { method: 'POST', path: '/api/admin/campaigns', admin: ['super_admin', 'operations'], secure: true, async handle(c) {
    const b = parse(z.object({ audience: z.enum(['all', 'verified', 'unverified']), title: z.string().trim().min(3).max(80), body: z.string().trim().min(10).max(600), email: z.boolean(), code }), c.body);
    await stepUp(c, b.code);
    const sql = db();
    const who = { all: sql`true`, verified: sql`k.status = 'verified'`, unverified: sql`coalesce(k.status, 'none') <> 'verified'` }[b.audience];
    const [r] = await sql`with n as (insert into notifications (user_id, kind, data)
        select u.id, 'system', ${sql.json({ title: b.title, body: b.body })} from users u left join kyc_records k on k.user_id = u.id where u.status in ('active','restricted') and u.email_verified_at is not null and ${who} returning id),
      m as (insert into email_outbox (notification_id) select id from n where ${b.email})
      select count(*)::int as sent from n`;
    await audit(c, 'campaign.sent', null, { audience: b.audience, title: b.title, email: b.email, recipients: r.sent });
    return { sent: r.sent };
  } },
];
