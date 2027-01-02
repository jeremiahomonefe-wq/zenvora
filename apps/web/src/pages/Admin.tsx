import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Btn, Card, Err, Input, Note, Row, Select } from '../components/ui';
import { Icon, Logo } from '../components/Icon';
import { errorText, failure, secure } from '../lib/api';
import { Campaigns, Report, Services, Team } from './AdminPages';
import { decToInt, decimals, fmt, intToDec, lagos } from '../lib/format';

type Def = { key: string; label: string; group: string; unit: string; min: number; max: number; help: string; value: number | null; editable: boolean };
const SCALE: Record<string, number> = { kobo: 2, bps: 2, usdt_micro: 6, usdc_micro: 6, coin8: 8 };
const UNIT: Record<string, string> = { kobo: '₦', bps: '%', usdt_micro: 'USDT', usdc_micro: 'USDC', coin8: 'coins', hours: 'hours', minutes: 'minutes', count: '', percent: '%' };
const scale = (u: string) => SCALE[u] ?? 0;
const H = (t: string, json = false) => ({ authorization: `Bearer ${t}`, ...(json ? { 'content-type': 'application/json' } : {}) });
const adminGet = async <T,>(path: string, token: string): Promise<T> => { const r = await fetch(path, { headers: H(token) }); const j = await r.json(); if (!r.ok) throw failure(r.status, j); return j; };
export const adminPost = async <T,>(path: string, token: string, body?: unknown): Promise<T> => { const r = await fetch(path, { method: 'POST', headers: H(token, true), body: JSON.stringify(body ?? {}) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw failure(r.status, j); return j; };
const money = (m: string, a: string) => fmt(m, a);

export default function AdminApp() {
  const [stage, setStage] = useState<'login' | 'code' | 'in'>('login');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [code, setCode] = useState('');
  const [token, setToken] = useState(''); const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { fetch('/api/admin/resume', { method: 'POST', credentials: 'include', headers: { 'x-zv-csrf': '1' } }).then((r) => (r.ok ? r.json() : null)).then((r) => { if (r) { setToken(r.token); setRole(r.role); setStage('in'); } }).catch(() => {}); }, []);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  if (stage === 'in') return <Dashboard token={token} role={role} signOut={() => { adminPost('/api/admin/logout', token).catch(() => {}); setToken(''); setStage('login'); }} />;
  return (
    <div className="grid min-h-screen content-center bg-[radial-gradient(120%_80%_at_50%_110%,#0f6a5e_0,#071513_55%)] px-4 py-8">
      <div className="mx-auto mb-6 flex items-center gap-4 text-2xl font-bold text-white"><Logo />Zenvora Admin</div>
      {stage === 'login' && <Card className="mx-auto flex max-w-md flex-col gap-3"><b>Sign in</b><Input label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} /><Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Err>{err}</Err><Btn busy={busy} disabled={!email || password.length < 8} onClick={() => run(async () => { await secure('POST', '/api/admin/login', { email, password }); setStage('code'); })}>Continue</Btn><Note>We’ll email a code every time you sign in.</Note></Card>}
      {stage === 'code' && <Card className="mx-auto flex max-w-md flex-col gap-3"><b>Enter the code we emailed</b><Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        <Err>{err}</Err><Btn tone="acc" busy={busy} disabled={code.length !== 6} onClick={() => run(async () => { const r = await secure<{ token: string; role: string }>('POST', '/api/admin/verify', { email, code }); setToken(r.token); setRole(r.role); setPassword(''); setCode(''); setStage('in'); })}>Verify</Btn></Card>}
    </div>
  );
}

const NAVICON: Record<string, string> = { dashboard: 'home', notifications: 'bell', kyc: 'shield', 'customers-all': 'user', 'customers-verified': 'check', 'customers-pending': 'clock', 'customers-nodebit': 'lock',
  'tx-all': 'list', 'tx-deposit': 'down', 'tx-withdrawal': 'up', 'tx-buy': 'plus', 'tx-sell': 'swap', 'tx-review': 'clock', 'tx-analytics': 'trade', 'crypto-overview': 'globe', 'crypto-users': 'user', 'tx-crypto': 'swap', 'crypto-pnl': 'trade', assets: 'wallet',
  treasury: 'wallet', fraud: 'lock', 'org-ledger': 'bank', 'ledger-audit': 'shield', pnl: 'trade', fees: 'gear', recon: 'check', services: 'gear', 'api-logs': 'doc', campaigns: 'send', support: 'help', closures: 'x', team: 'user', audit: 'doc', settings: 'gear' };
const MENU: [string, [string, string][]][] = [
  ['', [['dashboard', 'Dashboard'], ['notifications', 'Notifications']]],
  ['Customers', [['customers-all', 'All customers'], ['customers-verified', 'Verified'], ['customers-pending', 'Pending'], ['customers-nodebit', 'No debit'], ['kyc', 'Pending KYC']]],
  ['Transactions', [['tx-all', 'All transactions'], ['tx-deposit', 'Deposits'], ['tx-withdrawal', 'Withdrawals'], ['tx-buy', 'Buys'], ['tx-sell', 'Sells'], ['tx-review', 'Needs review'], ['tx-analytics', 'Analytics']]],
  ['Crypto', [['crypto-overview', 'Overview'], ['crypto-users', 'Crypto users'], ['tx-crypto', 'Crypto transactions'], ['crypto-pnl', 'Crypto profit & loss'], ['assets', 'Coins']]],
  ['Finance', [['org-ledger', 'Organization ledger'], ['ledger-audit', 'Ledger audit'], ['pnl', 'Profit & loss'], ['treasury', 'Treasury'], ['fees', 'Fee and limits'], ['recon', 'Reconciliation']]],
  ['Operations', [['fraud', 'Fraud review'], ['services', 'Service control'], ['api-logs', 'API logs'], ['campaigns', 'Campaigns'], ['support', 'Support'], ['closures', 'Closures']]],
  ['Administration', [['team', 'Team'], ['audit', 'Audit'], ['settings', 'Settings']]],
];
function Dashboard({ token, role, signOut }: { token: string; role: string; signOut: () => void }) {
  const [view, setView] = useState('dashboard'); const [open, setOpen] = useState(false);
  const go = (v: string) => { setView(v); setOpen(false); window.scrollTo(0, 0); };
  const title = MENU.flatMap((g) => g[1]).find(([id]) => id === view)?.[1];
  const tx = view.startsWith('tx-') && view !== 'tx-analytics' ? view.slice(3) : '';
  const nav = MENU.map(([group, items]) => <div key={group} className="mb-4">{group && <p className="px-3 pb-1 text-[11px] font-bold uppercase tracking-widest text-white/40">{group}</p>}
    {items.map(([id, label]) => <button key={id} onClick={() => go(id)} aria-current={view === id ? 'page' : undefined} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium transition ${view === id ? 'bg-acc text-white shadow-lift' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}><Icon n={NAVICON[id]} className="h-4 w-4 flex-none" />{label}</button>)}</div>);
  const brand = <div className="mb-6 flex items-center gap-4 px-3 text-lg font-bold text-white"><Logo />Zenvora Admin</div>;
  const account = <div className="mt-2 border-t border-white/10 px-3 pt-4 text-white"><p className="text-sm font-semibold capitalize">{role.replace('_', ' ')}</p><button className="mt-2 flex items-center gap-2 text-sm text-white/60" onClick={signOut}><Icon n="out" className="h-4 w-4" />Sign out</button></div>;
  return (
    <div className="min-h-screen bg-paper dark:bg-night md:flex">
      <aside className="sticky top-0 hidden h-screen w-64 flex-none overflow-y-auto bg-[#071513] p-4 md:block">{brand}<nav>{nav}</nav>{account}</aside>
      {open && <div className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={() => setOpen(false)}>
        <div className="h-full w-72 max-w-[85%] overflow-y-auto bg-[#071513] p-4" onClick={(e) => e.stopPropagation()}><button className="mb-3 flex items-center gap-2 px-3 text-sm font-semibold text-white" onClick={() => setOpen(false)}><Icon n="x" />Close menu</button>{brand}<nav>{nav}</nav>{account}</div></div>}
      <main className="min-w-0 flex-1 p-4 md:p-8"><div className="mx-auto max-w-6xl">
        <div className="mb-5 flex items-center gap-3">
          <button className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-[#071513] text-white md:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}><Icon n="menu" /></button>
          <div className="min-w-0 flex-1"><h1 className="truncate text-2xl font-bold tracking-tight">{title}</h1><p className="text-xs text-neutral-500">{new Date().toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'full' })}</p></div>
          <button aria-label="Alerts" onClick={() => go('notifications')} className="grid h-11 w-11 flex-none place-items-center rounded-full bg-black/5 dark:bg-white/10"><Icon n="bell" /></button></div>
        {tx ? <Txs key={view} token={token} role={role} type={tx === 'all' || tx === 'review' ? '' : tx} status={tx === 'review' ? 'REQUIRES_REVIEW' : ''} />
        : view === 'recon' ? <Recon token={token} role={role} /> : view === 'support' ? <SupportInbox token={token} /> : view === 'assets' ? <Assets token={token} role={role} />
        : view === 'closures' ? <Closures token={token} role={role} /> : view === 'audit' ? <Audit token={token} /> : view === 'fees' || view === 'settings' ? <Settings key={view} token={token} role={role} fees={view === 'fees'} />
        : view === 'services' ? <Services token={token} role={role} /> : view === 'team' ? <Team token={token} role={role} /> : view === 'campaigns' ? <Campaigns token={token} role={role} />
        : <Report key={view} name={view} token={token} role={role} go={go} />}
      </div></main>
    </div>
  );
}

/** Sensitive actions: a fresh emailed code is required on top of the session. */
export function Confirm({ token, label, disabled, run }: { token: string; label: string; disabled?: boolean; run: (code: string) => Promise<void> }) {
  const [sent, setSent] = useState(false); const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [ok, setOk] = useState('');
  const go = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  return (<div className="flex flex-col gap-2">{!sent ? <Btn disabled={disabled} busy={busy} onClick={() => go(async () => { await adminPost('/api/admin/step-up', token); setSent(true); })}>{label} (get code)</Btn> : (<>
    <Input label="Emailed code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
    <Btn tone="acc" busy={busy} disabled={code.length !== 6} onClick={() => go(async () => { await run(code); setOk('Done.'); setSent(false); setCode(''); })}>Confirm</Btn></>)}
    <Err>{err}</Err>{ok && <p role="status" className="text-sm text-acc">{ok}</p>}</div>);
}
export function Table({ cols, rows, onRow }: { cols: [string, (r: any) => ReactNode][]; rows: any[]; onRow?: (r: any) => void }) {
  if (!rows.length) return <p className="rounded-2xl border border-dashed border-black/15 py-8 text-center text-sm text-neutral-500 dark:border-white/15">Nothing to show yet.</p>;
  return (<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="bg-black/[.04] text-xs uppercase tracking-wide text-neutral-500 dark:bg-white/5">{cols.map(([h]) => <th key={h} className="whitespace-nowrap px-3 py-2.5 font-semibold first:rounded-l-xl last:rounded-r-xl">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} onClick={() => onRow?.(r)} className={`border-t border-black/10 dark:border-white/10 ${onRow ? 'cursor-pointer hover:bg-black/5 dark:hover:bg-white/5' : ''}`}>{cols.map(([h, f]) => <td key={h} className="whitespace-nowrap px-3 py-3">{f(r)}</td>)}</tr>)}</tbody></table></div>);
}
export const Badge = ({ s }: { s: string }) => <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${['SUCCESSFUL', 'active', 'verified', 'resolved'].includes(s) ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : ['FAILED', 'suspended', 'REQUIRES_REVIEW', 'restricted'].includes(s) ? 'bg-red-500/15 text-red-700 dark:text-red-300' : 'bg-black/5 dark:bg-white/10'}`}>{s}</span>;
export const useGet = <T,>(path: string, token: string, deps: unknown[] = []) => { const [d, setD] = useState<T | null>(null); const [e, setE] = useState(''); const [n, setN] = useState(0); useEffect(() => { setE(''); adminGet<T>(path, token).then(setD).catch((x) => setE(errorText(x))); }, [path, token, n, ...deps]); return { d, e, reload: () => setN((v) => v + 1) }; };

export function UserPanel({ token, role, id }: { token: string; role: string; id: string }) {
  const [reveal, setReveal] = useState(false); const { d, e, reload } = useGet<any>(`/api/admin/users/${id}${reveal ? '?reveal=1' : ''}`, token, [reveal]);
  const [status, setStatus] = useState('restricted'); const [reason, setReason] = useState('');
  const [dir, setDir] = useState('credit'); const [asset, setAsset] = useState('NGN'); const [amt, setAmt] = useState(''); const [why, setWhy] = useState(''); const [key] = useState(() => crypto.randomUUID());
  const minor = decToInt(amt, decimals(asset));
  if (e) return <Err>{e}</Err>; if (!d) return <Card><Note>Loading…</Note></Card>;
  return (<Card className="flex flex-col gap-3"><div className="flex items-center justify-between"><b>{d.username ?? 'User'} · {d.email}</b><Badge s={d.status} /></div>
    {['super_admin', 'compliance', 'support'].includes(role) && !reveal && <button onClick={() => setReveal(true)} className="self-start text-sm font-semibold underline">Show full email (logged)</button>}
    <Row k="Verification" v={<Badge s={d.kyc} />} /><Row k="Level" v={d.level} /><Row k="Joined" v={lagos(d.createdAt)} /><Row k="Devices / active sessions" v={`${d.devices} / ${d.activeSessions}`} /><Row k="PIN set" v={d.pinSet ? 'Yes' : 'No'} />
    {d.payoutRestrictedUntil && new Date(d.payoutRestrictedUntil) > new Date() && <Row k="Withdrawals paused until" v={lagos(d.payoutRestrictedUntil)} />}
    <b>Balances</b><Table cols={[['Asset', (r) => r.asset], ['Account', (r) => r.kind.replace('user_', '')], ['Balance', (r) => money(r.balance, r.asset)]]} rows={d.balances} />
    <b>Recent activity</b><Table cols={[['When', (r) => lagos(r.created_at)], ['Type', (r) => r.type], ['Status', (r) => <Badge s={r.status} />], ['Amount', (r) => money(r.amount, r.asset)], ['Ref', (r) => r.reference]]} rows={d.recentTransactions} />
    {['super_admin', 'operations', 'compliance'].includes(role) && <div className="flex flex-col gap-2 border-t border-black/10 pt-3 dark:border-white/10"><b>Change account status</b>
      <Select label="New status" value={status} onChange={(x) => setStatus(x.target.value)}><option value="active">Active</option><option value="restricted">No debit (can sign in, cannot move money out)</option><option value="suspended">Suspended (signed out everywhere)</option></Select>
      <Input label="Reason (recorded in the audit log)" value={reason} onChange={(x) => setReason(x.target.value)} /><Confirm token={token} label="Change status" disabled={reason.trim().length < 5} run={async (code) => { await secure('POST', `/api/admin/users/${id}/status`, { status, reason, code }, false, token); reload(); }} /></div>}
    {['super_admin', 'finance'].includes(role) && <div className="flex flex-col gap-2 border-t border-black/10 pt-3 dark:border-white/10"><b>Balance adjustment</b><Note>A separate, recorded ledger transaction. Posted history is never edited.</Note>
      <div className="grid grid-cols-3 gap-2"><Select label="Direction" value={dir} onChange={(x) => setDir(x.target.value)}><option value="credit">Credit</option><option value="debit">Debit</option></Select><Select label="Asset" value={asset} onChange={(x) => setAsset(x.target.value)}>{['NGN', 'USDT', 'USDC', 'BTC'].map((c) => <option key={c}>{c}</option>)}</Select><Input label="Amount" inputMode="decimal" value={amt} onChange={(x) => setAmt(x.target.value)} /></div>
      <Input label="Reason (10+ characters, recorded)" value={why} onChange={(x) => setWhy(x.target.value)} /><Confirm token={token} label="Post adjustment" disabled={!minor || minor === '0' || why.trim().length < 10} run={async (code) => { await secure('POST', '/api/admin/adjustments', { userId: id, asset, direction: dir, amount: minor, reason: why, idempotencyKey: key, code }, false, token); reload(); }} /></div>}</Card>);
}

function Txs({ token, role, type, status }: { token: string; role: string; type: string; status: string }) {
  const [f, setF] = useState({ q: '', type, status, provider: '', email: '', from: '', to: '' }); const [sel, setSel] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const filters = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const cursor = pages[pages.length - 1];
  const qs = filters + (cursor ? `&cursor=${cursor}` : '');
  const { d, e } = useGet<any>(`/api/admin/transactions?${qs}`, token); const set = (k: string) => (x: any) => { setF({ ...f, [k]: x.target.value.trim() }); setPages([]); };
  return (<div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]"><Card className="flex flex-col gap-3">
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4"><Input label="Reference" value={f.q} onChange={set('q')} /><Select label="Type" value={f.type} onChange={set('type')}><option value="">All</option>{['crypto', 'deposit', 'withdrawal', 'buy', 'sell', 'crypto_deposit', 'crypto_withdrawal', 'reward', 'adjustment'].map((t) => <option key={t}>{t}</option>)}</Select>
      <Select label="Status" value={f.status} onChange={set('status')}><option value="">All</option>{['PENDING', 'PROCESSING', 'UNKNOWN', 'SUCCESSFUL', 'FAILED', 'REQUIRES_REVIEW', 'EXPIRED'].map((t) => <option key={t}>{t}</option>)}</Select>
      <Select label="Provider" value={f.provider} onChange={set('provider')}><option value="">All</option><option>safehaven</option><option>breet</option><option>zenvora</option></Select>
      <Input label="User email (exact)" value={f.email} onChange={set('email')} /><Input label="From" type="date" value={f.from} onChange={set('from')} /><Input label="To" type="date" value={f.to} onChange={set('to')} />
      <div className="flex items-end">{f.type !== 'crypto' && <Btn tone="soft" onClick={async () => { const r = await fetch(`/api/admin/reports/transactions?from=${f.from || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)}&to=${f.to || new Date().toISOString().slice(0, 10)}${f.type ? `&type=${f.type}` : ''}`, { headers: H(token) }); if (!r.ok) return; const u = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = u; a.download = 'zenvora-transactions.csv'; a.click(); }}>Export CSV</Btn>}</div></div>
    <Err>{e}</Err><Table cols={[['When', (r) => lagos(r.createdAt)], ['Type', (r) => r.type], ['Status', (r) => <Badge s={r.status} />], ['Amount', (r) => money(r.amount, r.asset)], ['Provider', (r) => r.provider], ['Reference', (r) => r.reference]]} rows={d?.items ?? []} onRow={(r) => setSel(r.reference)} /><Pager page={pages.length} hasNext={!!d?.nextCursor} prev={() => setPages(pages.slice(0, -1))} next={() => setPages([...pages, d.nextCursor])} /></Card>
    {sel ? <TxPanel token={token} role={role} refId={sel} key={sel} /> : <Card><Note>Select a transaction to see its history, provider records and ledger entries.</Note></Card>}</div>);
}
function TxPanel({ token, role, refId }: { token: string; role: string; refId: string }) {
  const { d, e, reload } = useGet<any>(`/api/admin/transactions/${refId}`, token); const [note, setNote] = useState(''); const [action, setAction] = useState('release');
  if (e) return <Err>{e}</Err>; if (!d) return <Card><Note>Loading…</Note></Card>;
  const open = ['REQUIRES_REVIEW', 'UNKNOWN'].includes(d.status);
  return (<Card className="flex flex-col gap-3"><div className="flex items-center justify-between"><b className="break-all">{d.reference}</b><Badge s={d.status} /></div>
    <Row k="Type" v={d.type} /><Row k="Amount" v={money(d.amount, d.asset)} /><Row k="Fee" v={money(d.fee, d.asset)} /><Row k="Provider ref" v={d.provider_ref ?? '—'} /><Row k="Created" v={lagos(d.created_at)} />
    <b>History</b>{d.events.map((x: any, i: number) => <p key={i} className="text-sm">{lagos(x.created_at)} · {x.from_status ?? '—'} → <b>{x.to_status}</b> <span className="text-neutral-500">({x.source}{x.detail?.reason ? `: ${x.detail.reason}` : ''})</span></p>)}
    <b>Provider records</b>{d.providerRecords.length ? d.providerRecords.map((p: any, i: number) => <p key={i} className="text-sm">{p.provider}: {p.status}{p.amount ? ` · ${money(p.amount, d.asset)}` : ''} <span className="text-neutral-500">(checked {lagos(p.checked_at)})</span></p>) : <Note>No provider confirmation stored.</Note>}
    <b>Ledger entries</b>{d.journals.map((j: any, i: number) => <div key={i} className="rounded-2xl bg-black/5 p-2 text-xs dark:bg-white/10"><b>{j.reference}</b> ({j.type}){(j.entries ?? []).map((en: any, k: number) => <p key={k}>{en.side === 'D' ? 'Debit' : 'Credit'} {en.account.replace('user_', 'customer ')} {money(en.amount, en.asset)}</p>)}</div>)}
    {open && ['super_admin', 'finance'].includes(role) && <div className="flex flex-col gap-2 border-t border-black/10 pt-3 dark:border-white/10"><b>Resolve</b><Note>Check the provider’s own dashboard first. “Release” returns held money to the customer; “Mark successful” completes it. Each can happen only once.</Note>
      <Select label="Decision" value={action} onChange={(x) => setAction(x.target.value)}><option value="release">Release (it did not happen)</option><option value="settle">Mark successful (it did happen)</option></Select><Input label="Note (recorded)" value={note} onChange={(x) => setNote(x.target.value)} />
      <Confirm token={token} label="Resolve" disabled={note.trim().length < 5} run={async (code) => { await secure('POST', `/api/admin/transactions/${d.reference}/resolve`, { action, note, code }, false, token); reload(); }} /></div>}</Card>);
}

function Recon({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/reconciliation', token); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [prov, setProv] = useState('safehaven'); const [asset, setAsset] = useState('NGN'); const [bal, setBal] = useState(''); const [note, setNote] = useState('');
  const minor = decToInt(bal, decimals(asset));
  if (e) return <Err>{e}</Err>; if (!d) return <Note>Loading…</Note>;
  const L = d.latest, S = L?.summary, F = L?.findings;
  const Sec = ({ title, rows, cols }: { title: string; rows: any[]; cols: [string, (r: any) => ReactNode][] }) => rows?.length ? <Card><b>{title} ({rows.length})</b><Table cols={cols} rows={rows} /></Card> : null;
  return (<div className="flex flex-col gap-4">
    <Card className="flex flex-wrap items-center justify-between gap-3"><span><b>Reconciliation</b><br /><small className="text-neutral-500">{L ? `Last run ${lagos(L.run_at)} by ${L.run_by}` : 'Never run'}. Read-only: it never changes a financial record.</small></span>
      {['super_admin', 'finance', 'operations'].includes(role) && <Btn tone="acc" className="!w-auto" busy={busy} onClick={async () => { setBusy(true); setErr(''); try { await adminPost('/api/admin/reconciliation/run', token); reload(); } catch (x) { setErr(errorText(x)); } finally { setBusy(false); } }}>Run now</Btn>}</Card>
    <Err>{err}</Err>
    {S && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Card className={S.critical ? '!border-red-500/60' : ''}><p className="text-sm text-neutral-500">Critical</p><p className="text-2xl font-bold">{S.critical}</p></Card><Card><p className="text-sm text-neutral-500">Needs attention</p><p className="text-2xl font-bold">{S.attention}</p></Card>
      <Card><p className="text-sm text-neutral-500">Unbalanced journals</p><p className="text-2xl font-bold">{S.ledgerUnbalanced}</p></Card><Card><p className="text-sm text-neutral-500">Confirmed by webhook only</p><p className="text-2xl font-bold">{S.successfulTradesAndCryptoConfirmedBySignedWebhookOnly}</p></Card></div>}
    {F && <>
      <Sec title="Provider says paid, ledger does not agree" rows={F.providerPaidButNotCredited} cols={[['Reference', (r) => r.provider_ref], ['Type', (r) => r.type], ['Our status', (r) => <Badge s={r.our_status} />], ['Amount', (r) => r.amount]]} />
      <Sec title="Amount differences" rows={F.amountMismatches} cols={[['Reference', (r) => r.reference], ['Ours', (r) => r.ours], ['Provider', (r) => r.provider]]} />
      <Sec title="Credited without provider confirmation" rows={F.creditedWithoutProviderConfirmation} cols={[['Reference', (r) => r.reference], ['Type', (r) => r.type], ['Amount', (r) => r.amount], ['When', (r) => lagos(r.created_at)]]} />
      <Sec title="Waiting more than 24 hours" rows={F.stuckOver24h} cols={[['Reference', (r) => r.reference], ['Type', (r) => r.type], ['Status', (r) => <Badge s={r.status} />], ['Since', (r) => lagos(r.created_at)]]} />
      <Sec title="Under review" rows={F.needsReview} cols={[['Reference', (r) => r.reference], ['Type', (r) => r.type], ['Amount', (r) => r.amount], ['Since', (r) => lagos(r.updated_at)]]} />
      <Sec title="Duplicate provider references" rows={F.duplicateProviderRefs} cols={[['Provider', (r) => r.provider], ['Reference', (r) => r.provider_ref], ['Count', (r) => r.n]]} />
      <Sec title="Failed webhooks" rows={F.failedWebhooks} cols={[['Provider', (r) => r.provider], ['Event', (r) => r.event_type], ['Error', (r) => r.error], ['When', (r) => lagos(r.received_at)]]} />
      <Sec title="Ledger accounts that drifted" rows={F.ledgerDrift} cols={[['Account', (r) => r.id], ['Stored', (r) => r.balance], ['From entries', (r) => r.computed]]} />
      <Sec title="Provider balance checks" rows={F.providerBalanceChecks} cols={[['Provider:asset', (r) => r.key], ['Provider change', (r) => r.providerDelta], ['Ledger change', (r) => r.ledgerDelta], ['Unexplained', (r) => <b>{r.unexplained}</b>]]} />
      {!S.critical && !S.attention && <Card><b>All clear.</b> <Note>Nothing needs attention in the last run.</Note></Card>}</>}
    {['super_admin', 'finance'].includes(role) && <Card className="flex flex-col gap-3"><b>Record a provider balance</b><Note>Copy the balance from Safe Haven’s or Quidax’s own dashboard. Later reports compare how much the provider balance changed with how much our ledger says it should have. The difference is unexplained money: treasury transfers, provider fees or an error.</Note>
      <div className="grid grid-cols-3 gap-2"><Select label="Provider" value={prov} onChange={(x) => setProv(x.target.value)}><option>safehaven</option><option>breet</option></Select><Select label="Asset" value={asset} onChange={(x) => setAsset(x.target.value)}>{['NGN', 'USDT', 'USDC', 'BTC'].map((c) => <option key={c}>{c}</option>)}</Select><Input label="Balance" inputMode="decimal" value={bal} onChange={(x) => setBal(x.target.value)} /></div>
      <Input label="Note (optional)" value={note} onChange={(x) => setNote(x.target.value)} /><Confirm token={token} label="Save balance" disabled={!minor} run={async (code) => { await secure('POST', '/api/admin/provider-balances', { provider: prov, asset, balance: minor, note: note || undefined, code }, false, token); reload(); }} /></Card>}
    <Card><b>History</b><Table cols={[['Run', (r) => lagos(r.run_at)], ['By', (r) => r.run_by], ['Critical', (r) => r.summary.critical], ['Attention', (r) => r.summary.attention]]} rows={d.history} /></Card></div>);
}

function SupportInbox({ token }: { token: string }) {
  const [status, setStatus] = useState(''); const [sel, setSel] = useState(''); const list = useGet<any>(`/api/admin/support${status ? `?status=${status}` : ''}`, token);
  return (<div className="grid gap-4 md:grid-cols-[1fr_1.3fr]"><Card className="flex flex-col gap-3"><Select label="Status" value={status} onChange={(x) => setStatus(x.target.value)}><option value="">All</option>{['open', 'pending', 'resolved', 'closed'].map((s) => <option key={s}>{s}</option>)}</Select><Err>{list.e}</Err>
    <Table cols={[['Subject', (r) => <span>{r.escalated ? '⚑ ' : ''}<b>{r.subject}</b><br /><small className="text-neutral-500">{r.email} · {r.category}</small></span>], ['Status', (r) => <Badge s={r.status} />]]} rows={list.d?.conversations ?? []} onRow={(r) => setSel(r.id)} /></Card>
    {sel ? <Thread token={token} id={sel} key={sel} onChange={list.reload} /> : <Card><Note>Select a conversation.</Note></Card>}</div>);
}
function Thread({ token, id, onChange }: { token: string; id: string; onChange: () => void }) {
  const { d, e, reload } = useGet<any>(`/api/admin/support/${id}`, token); const [text, setText] = useState(''); const [err, setErr] = useState('');
  const act = async (path: string, body?: unknown) => { setErr(''); try { await adminPost(`/api/admin/support/${id}/${path}`, token, body); reload(); onChange(); } catch (x) { setErr(errorText(x)); } };
  if (e) return <Err>{e}</Err>; if (!d) return <Card><Note>Loading…</Note></Card>;
  return (<Card className="flex flex-col gap-3"><div className="flex flex-wrap items-center justify-between gap-2"><b>{d.subject}</b><Badge s={d.status} /></div><Note>{d.email} · {d.category}{d.escalated ? ' · escalated' : ''}</Note>
    <div className="flex flex-col gap-2">{d.messages.map((m: any, i: number) => <div key={i} className={`max-w-[88%] rounded-3xl px-4 py-2 ${m.from === 'admin' ? 'self-end bg-acc text-white' : 'self-start bg-black/5 dark:bg-white/10'}`}><p className="whitespace-pre-wrap break-words">{m.body}</p><small className="opacity-70">{lagos(m.at)}</small></div>)}</div>
    <textarea aria-label="Reply" rows={3} value={text} onChange={(x) => setText(x.target.value)} maxLength={2000} className="w-full rounded-2xl border border-black/15 bg-transparent p-3 outline-none focus-visible:ring-2 focus-visible:ring-acc dark:border-white/20" /><Err>{err}</Err>
    <div className="grid grid-cols-2 gap-2"><Btn tone="acc" disabled={!text.trim()} onClick={async () => { await act('reply', { message: text }); setText(''); }}>Reply</Btn><Btn tone="soft" onClick={() => act('assign')}>Assign to me</Btn>
      <Btn tone="soft" onClick={() => act('status', { status: 'resolved' })}>Mark resolved</Btn><Btn tone="soft" onClick={() => act('escalate')}>Escalate</Btn><Btn tone="soft" className="col-span-2" onClick={() => act('status', { status: 'closed' })}>Close</Btn></div></Card>);
}

function SyncCoins({ token, done }: { token: string; done: () => void }) {
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  return <div className="flex flex-col gap-1"><Btn tone="soft" busy={busy} onClick={async () => { setBusy(true); setMsg(''); try { const r = await adminPost<{ added: number; listed: number }>('/api/admin/assets/sync', token); setMsg(`Breet lists ${r.listed} coins. ${r.added} new, switched off.`); done(); } catch (x) { setMsg(errorText(x)); } finally { setBusy(false); } }}>Load coins from Breet</Btn>{msg && <Note>{msg}</Note>}</div>;
}
function Assets({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/assets', token); const [sel, setSel] = useState<any>(null);
  return (<div className="grid gap-4 md:grid-cols-[1.3fr_1fr]"><Card className="flex flex-col gap-3"><b>Coins available to customers</b><Note>{d?.note}</Note><Err>{e}</Err>{role === 'super_admin' && <SyncCoins token={token} done={reload} />}
    <Table cols={[['Coin', (r) => <span><b>{r.code}</b> <small className="text-neutral-500">{r.name}</small></span>], ['Shown to customers', (r) => <Badge s={r.enabled ? 'active' : 'off'} />], ['Buy/sell', (r) => (r.tradable ? 'yes' : '—')], ['Receive', (r) => (r.receivable ? 'yes' : 'not yet')], ['Send', (r) => (r.sendable ? 'yes' : 'not yet')], ['Customers hold', (r) => money(r.customerHoldings, r.code)]]} rows={d?.assets ?? []} onRow={setSel} /></Card>
    {sel && role === 'super_admin' ? <Card className="flex flex-col gap-3"><b>{sel.code}: {sel.enabled ? 'switch off' : 'switch on'}</b>
      <Note>{sel.enabled ? 'Customers will no longer see this coin. Their balances stay safe, but deposits of it will not be credited while it is off.' : 'Only switch on after your Breet sandbox checks for this coin pass and your Quidax balance is funded.'}</Note>
      <Confirm token={token} label={sel.enabled ? 'Switch off' : 'Switch on'} run={async (code) => { await secure('POST', `/api/admin/assets/${sel.code}/enabled`, { enabled: !sel.enabled, code }, false, token); setSel(null); reload(); }} /></Card> : <Card><Note>{role === 'super_admin' ? 'Select a coin.' : 'Only a super admin can switch coins on or off.'}</Note></Card>}</div>);
}

function Closures({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/deletions', token); const [sel, setSel] = useState<any>(null); const [note, setNote] = useState(''); const [approve, setApprove] = useState('true');
  const can = ['super_admin', 'compliance'].includes(role);
  return (<div className="grid gap-4 md:grid-cols-[1.2fr_1fr]"><Card><b>Account closure requests</b><Note>Approval is refused automatically if the customer still has a balance or unfinished transactions. Ledger, transactions and identity records are always kept.</Note><Err>{e}</Err>
    <Table cols={[['Requested', (r) => lagos(r.created_at)], ['Status', (r) => <Badge s={r.status} />], ['Customer', (r) => String(r.user_id).slice(0, 8)], ['Reason', (r) => r.reason ?? '—']]} rows={d?.requests ?? []} onRow={setSel} /></Card>
    {sel && sel.status === 'pending' && can ? <Card className="flex flex-col gap-3"><b>Decide</b><Select label="Decision" value={approve} onChange={(x) => setApprove(x.target.value)}><option value="true">Approve and close the account</option><option value="false">Reject</option></Select><Input label="Note (recorded)" value={note} onChange={(x) => setNote(x.target.value)} />
      <Confirm token={token} label="Submit decision" disabled={note.trim().length < 5} run={async (code) => { await secure('POST', `/api/admin/deletions/${sel.id}/decide`, { approve: approve === 'true', note, code }, false, token); setSel(null); reload(); }} /></Card> : <Card><Note>{sel ? 'This request has been decided.' : 'Select a pending request.'}</Note></Card>}</div>);
}

function Audit({ token }: { token: string }) {
  const { d, e } = useGet<any>('/api/admin/audit?limit=100', token);
  return (<Card><b>Audit log</b><Note>Append-only. Nobody can edit or delete these records.</Note><Err>{e}</Err><Table cols={[['When', (r) => lagos(r.created_at)], ['Who', (r) => `${r.actor_type}${r.actor_id ? ' ' + String(r.actor_id).slice(0, 8) : ''}`], ['Action', (r) => <b>{r.action}</b>], ['Target', (r) => r.target ?? '—'], ['Details', (r) => <span className="text-xs text-neutral-500">{JSON.stringify(r.meta).slice(0, 90)}</span>]]} rows={d?.items ?? []} /></Card>);
}

function Settings({ token, role, fees }: { token: string; role: string; fees: boolean }) {
  const [defs, setDefs] = useState<Def[]>([]); const [draft, setDraft] = useState<Record<string, string>>({});
  const [step, setStep] = useState<'edit' | 'confirm'>('edit'); const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const load = () => adminGet<{ settings: Def[] }>('/api/admin/settings', token).then((r) => { setDefs(r.settings); setDraft({}); }).catch((e) => setErr(errorText(e)));
  useEffect(() => { load(); }, []);
  const changes = useMemo(() => { const out: Record<string, number> = {}; let bad = '';
    for (const d of defs) { const raw = draft[d.key]; if (raw === undefined) continue; const n = decToInt(raw, scale(d.unit)); if (n === null) { bad = d.label; continue; } if (d.value === null || Number(n) !== d.value) out[d.key] = Number(n); }
    return { out, bad }; }, [defs, draft]);
  const n = Object.keys(changes.out).length;
  const send = async () => { setBusy(true); setErr(''); try { await adminPost('/api/admin/step-up', token); setStep('confirm'); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  const save = async () => { setBusy(true); setErr(''); try { await secure('PUT', '/api/admin/settings', { changes: changes.out, code }, false, token); setOk(`Saved ${n} change${n > 1 ? 's' : ''}. New fees apply to new quotes and transactions only.`); setStep('edit'); setCode(''); await load(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  const groups = [...new Set(defs.map((d) => d.group))].filter((g) => (g === 'Fees') === fees);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Card><b>{fees ? 'Fee configuration' : 'Limits, security and rewards'}</b><Note>Signed in as {role.replace('_', ' ')}. Every change needs a fresh emailed code and is recorded in the audit log.</Note></Card>
      {groups.map((g) => <Card key={g} className="flex flex-col gap-4"><h2 className="text-lg font-bold">{g}</h2>
        {defs.filter((d) => d.group === g).map((d) => { const cur = d.value === null ? '' : intToDec(d.value, scale(d.unit)); const shown = draft[d.key] ?? cur;
          return <div key={d.key}><Input label={`${d.label} (${UNIT[d.unit]})`} inputMode="decimal" disabled={!d.editable} value={shown} onChange={(e) => setDraft({ ...draft, [d.key]: e.target.value })}
            hint={`${d.help ? d.help + ' ' : ''}Allowed: ${intToDec(d.min, scale(d.unit))} to ${intToDec(d.max, scale(d.unit))}.${d.editable ? '' : ' Your role can’t change this.'}`} />
            {draft[d.key] !== undefined && decToInt(draft[d.key], scale(d.unit)) === null && <Err>Enter a number with at most {scale(d.unit)} decimals.</Err>}</div>; })}</Card>)}
      <Err>{err || (changes.bad && `Check “${changes.bad}”.`)}</Err>{ok && <p role="status" className="text-sm text-acc">{ok}</p>}
      {step === 'edit' ? <Btn tone="acc" busy={busy} disabled={!n || !!changes.bad} onClick={send}>{n ? `Review ${n} change${n > 1 ? 's' : ''} and get code` : 'No changes yet'}</Btn> : (
        <Card className="flex flex-col gap-3"><b>Confirm {n} change{n > 1 ? 's' : ''}</b>{defs.filter((d) => d.key in changes.out).map((d) => <p key={d.key} className="text-sm">{d.label}: <s>{intToDec(d.value ?? 0, scale(d.unit))}</s> → <b>{intToDec(changes.out[d.key], scale(d.unit))} {UNIT[d.unit]}</b></p>)}
          <Input label="Emailed code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          <Btn tone="acc" busy={busy} disabled={code.length !== 6} onClick={save}>Apply changes</Btn><Btn tone="soft" onClick={() => setStep('edit')}>Back</Btn></Card>)}
    </div>
  );
}

export const Pager = ({ page, hasNext, prev, next }: { page: number; hasNext: boolean; prev: () => void; next: () => void }) => (
  <div className="flex items-center justify-between gap-3 text-sm font-semibold"><button disabled={!page} onClick={prev} className="rounded-full bg-black/5 px-4 py-2 disabled:opacity-40 dark:bg-white/10">← Previous</button><span>Page {page + 1}</span><button disabled={!hasNext} onClick={next} className="rounded-full bg-black/5 px-4 py-2 disabled:opacity-40 dark:bg-white/10">Next →</button></div>
);
