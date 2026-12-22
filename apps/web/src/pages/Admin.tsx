import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Btn, Card, Err, Input, Note, Row, Select } from '../components/ui';
import { Logo } from '../components/Icon';
import { errorText, secure } from '../lib/api';
import { decToInt, decimals, fmt, intToDec, lagos } from '../lib/format';

type Def = { key: string; label: string; group: string; unit: string; min: number; max: number; help: string; value: number | null; editable: boolean };
const SCALE: Record<string, number> = { kobo: 2, bps: 2, usdt_micro: 6, usdc_micro: 6 };
const UNIT: Record<string, string> = { kobo: '₦', bps: '%', usdt_micro: 'USDT', usdc_micro: 'USDC', hours: 'hours', minutes: 'minutes', count: '', percent: '%' };
const scale = (u: string) => SCALE[u] ?? 0;
const H = (t: string, json = false) => ({ authorization: `Bearer ${t}`, ...(json ? { 'content-type': 'application/json' } : {}) });
const adminGet = async <T,>(path: string, token: string): Promise<T> => { const r = await fetch(path, { headers: H(token) }); const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status }); return j; };
const adminPost = async <T,>(path: string, token: string, body?: unknown): Promise<T> => { const r = await fetch(path, { method: 'POST', headers: H(token, true), body: JSON.stringify(body ?? {}) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status }); return j; };
const money = (m: string, a: string) => fmt(m, a);

export default function AdminApp() {
  const [stage, setStage] = useState<'login' | 'code' | 'in'>('login');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [code, setCode] = useState('');
  const [token, setToken] = useState(''); const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="min-h-screen bg-paper px-4 py-6 dark:bg-night">
      <div className="mx-auto mb-5 flex max-w-6xl items-center gap-4 text-xl font-bold"><Logo />Zenvora Admin{stage === 'in' && <><span className="rounded-full bg-black/5 px-3 py-1 text-xs font-semibold dark:bg-white/10">{role.replace('_', ' ')}</span><button className="ml-auto text-sm font-semibold" onClick={() => { adminPost('/api/admin/logout', token).catch(() => {}); setToken(''); setStage('login'); }}>Sign out</button></>}</div>
      {stage === 'login' && <Card className="mx-auto flex max-w-md flex-col gap-3"><b>Sign in</b><Input label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} /><Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Err>{err}</Err><Btn busy={busy} disabled={!email || password.length < 8} onClick={() => run(async () => { await secure('POST', '/api/admin/login', { email, password }); setStage('code'); })}>Continue</Btn><Note>We’ll email a code every time you sign in.</Note></Card>}
      {stage === 'code' && <Card className="mx-auto flex max-w-md flex-col gap-3"><b>Enter the code we emailed</b><Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        <Err>{err}</Err><Btn tone="acc" busy={busy} disabled={code.length !== 6} onClick={() => run(async () => { const r = await secure<{ token: string; role: string }>('POST', '/api/admin/verify', { email, code }); setToken(r.token); setRole(r.role); setPassword(''); setCode(''); setStage('in'); })}>Verify</Btn></Card>}
      {stage === 'in' && <Dashboard token={token} role={role} />}
    </div>
  );
}

const TABS = ['Overview', 'Users', 'Transactions', 'Reconciliation', 'Support', 'Assets', 'Closures', 'Settings', 'Audit'] as const;
function Dashboard({ token, role }: { token: string; role: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-full bg-black/5 p-1 dark:bg-white/10">{TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`h-10 flex-none rounded-full px-4 text-sm font-semibold ${tab === t ? 'bg-ink text-white dark:bg-white dark:text-ink' : ''}`}>{t}</button>)}</div>
      {tab === 'Overview' && <Overview token={token} />}{tab === 'Users' && <Users token={token} role={role} />}{tab === 'Transactions' && <Txs token={token} role={role} />}
      {tab === 'Reconciliation' && <Recon token={token} role={role} />}{tab === 'Support' && <SupportInbox token={token} />}{tab === 'Assets' && <Assets token={token} role={role} />}{tab === 'Closures' && <Closures token={token} role={role} />}{tab === 'Settings' && <Settings token={token} role={role} />}{tab === 'Audit' && <Audit token={token} />}
    </div>
  );
}

/** Sensitive actions: a fresh emailed code is required on top of the session. */
function Confirm({ token, label, disabled, run }: { token: string; label: string; disabled?: boolean; run: (code: string) => Promise<void> }) {
  const [sent, setSent] = useState(false); const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [ok, setOk] = useState('');
  const go = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  return (<div className="flex flex-col gap-2">{!sent ? <Btn disabled={disabled} busy={busy} onClick={() => go(async () => { await adminPost('/api/admin/step-up', token); setSent(true); })}>{label} (get code)</Btn> : (<>
    <Input label="Emailed code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
    <Btn tone="acc" busy={busy} disabled={code.length !== 6} onClick={() => go(async () => { await run(code); setOk('Done.'); setSent(false); setCode(''); })}>Confirm</Btn></>)}
    <Err>{err}</Err>{ok && <p role="status" className="text-sm text-acc">{ok}</p>}</div>);
}
function Table({ cols, rows, onRow }: { cols: [string, (r: any) => ReactNode][]; rows: any[]; onRow?: (r: any) => void }) {
  if (!rows.length) return <Note>Nothing to show.</Note>;
  return (<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-neutral-500">{cols.map(([h]) => <th key={h} className="whitespace-nowrap px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} onClick={() => onRow?.(r)} className={`border-t border-black/10 dark:border-white/10 ${onRow ? 'cursor-pointer hover:bg-black/5 dark:hover:bg-white/5' : ''}`}>{cols.map(([h, f]) => <td key={h} className="whitespace-nowrap px-2 py-2">{f(r)}</td>)}</tr>)}</tbody></table></div>);
}
const Badge = ({ s }: { s: string }) => <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${['SUCCESSFUL', 'active', 'verified', 'resolved'].includes(s) ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : ['FAILED', 'suspended', 'REQUIRES_REVIEW', 'restricted'].includes(s) ? 'bg-red-500/15 text-red-700 dark:text-red-300' : 'bg-black/5 dark:bg-white/10'}`}>{s}</span>;
const useGet = <T,>(path: string, token: string, deps: unknown[] = []) => { const [d, setD] = useState<T | null>(null); const [e, setE] = useState(''); const [n, setN] = useState(0); useEffect(() => { setE(''); adminGet<T>(path, token).then(setD).catch((x) => setE(errorText(x))); }, [path, token, n, ...deps]); return { d, e, reload: () => setN((v) => v + 1) }; };

function Overview({ token }: { token: string }) {
  const { d, e } = useGet<any>('/api/admin/overview', token);
  if (e) return <Err>{e}</Err>; if (!d) return <Note>Loading…</Note>;
  const by = (s: string) => d.transactionsByStatus.find((x: any) => x.status === s)?.n ?? 0;
  const Stat = ({ k, v, warn }: { k: string; v: ReactNode; warn?: boolean }) => <Card className={warn ? '!border-red-500/50' : ''}><p className="text-sm text-neutral-500">{k}</p><p className="text-2xl font-bold">{v}</p></Card>;
  return (<div className="flex flex-col gap-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat k="Registered users" v={d.users.total} /><Stat k="Verified users" v={d.users.verified} /><Stat k="Active (30 days)" v={d.users.active30} /><Stat k="Pending withdrawals" v={`${d.pendingWithdrawals.n}`} />
      <Stat k="Successful" v={by('SUCCESSFUL')} /><Stat k="Pending / processing" v={by('PENDING') + by('PROCESSING') + by('INITIATED')} /><Stat k="Failed" v={by('FAILED')} /><Stat k="Needs review" v={by('REQUIRES_REVIEW') + by('UNKNOWN')} warn={by('REQUIRES_REVIEW') + by('UNKNOWN') > 0} /></div>
    <div className="grid gap-4 md:grid-cols-2">
      <Card><b>Successful volume</b><Table cols={[['Type', (r) => r.type], ['Asset', (r) => r.asset], ['Count', (r) => r.n], ['Volume', (r) => money(r.volume, r.asset)], ['Fees', (r) => money(r.fees, r.asset)]]} rows={d.successfulVolume} /></Card>
      <Card><b>Revenue (fees earned)</b>{d.revenue.length ? d.revenue.map((r: any) => <Row key={r.asset} k={r.asset} v={<b>{money(r.balance, r.asset)}</b>} />) : <Note>No fees collected yet.</Note>}
        <p className="mt-3"><b>Provider settlement</b></p><Table cols={[['Account', (r) => r.kind.replace('_', ' ')], ['Asset', (r) => r.asset], ['Ledger position', (r) => money(r.balance, r.asset)]]} rows={d.providerPositions} />
        <Note>Positions are what our ledger says should be held at each provider. Compare them with provider dashboards in Reconciliation.</Note></Card></div>
    <div className="grid grid-cols-3 gap-3"><Stat k="Failed webhooks" v={d.failedWebhooks} warn={d.failedWebhooks > 0} /><Stat k="Open support" v={d.openSupport} /><Stat k="Last reconciliation" v={d.lastReconciliation ? `${d.lastReconciliation.summary.critical} critical` : 'never run'} warn={!!d.lastReconciliation?.summary.critical} /></div></div>);
}

function Users({ token, role }: { token: string; role: string }) {
  const [q, setQ] = useState(''); const [sel, setSel] = useState('');
  const { d, e } = useGet<any>(`/api/admin/users?${q ? `q=${encodeURIComponent(q)}` : ''}`, token);
  return (<div className="grid gap-4 md:grid-cols-[1fr_1.2fr]"><Card className="flex flex-col gap-3"><Input label="Search" placeholder="Full email, username or user id" value={q} onChange={(x) => setQ(x.target.value.trim())} /><Err>{e}</Err>
    <Table cols={[['User', (r) => <span><b>{r.username ?? '—'}</b><br /><small className="text-neutral-500">{r.email}</small></span>], ['Status', (r) => <Badge s={r.status} />], ['KYC', (r) => <Badge s={r.kyc} />]]} rows={d?.users ?? []} onRow={(r) => setSel(r.id)} />{d && <Note>{d.hint}</Note>}</Card>
    {sel ? <UserPanel token={token} role={role} id={sel} key={sel} /> : <Card><Note>Select a user.</Note></Card>}</div>);
}
function UserPanel({ token, role, id }: { token: string; role: string; id: string }) {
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
      <Select label="New status" value={status} onChange={(x) => setStatus(x.target.value)}><option value="active">Active</option><option value="restricted">Restricted (can sign in, cannot move money)</option><option value="suspended">Suspended (signed out everywhere)</option></Select>
      <Input label="Reason (recorded in the audit log)" value={reason} onChange={(x) => setReason(x.target.value)} /><Confirm token={token} label="Change status" disabled={reason.trim().length < 5} run={async (code) => { await secure('POST', `/api/admin/users/${id}/status`, { status, reason, code }, false, token); reload(); }} /></div>}
    {['super_admin', 'finance'].includes(role) && <div className="flex flex-col gap-2 border-t border-black/10 pt-3 dark:border-white/10"><b>Balance adjustment</b><Note>A separate, recorded ledger transaction. Posted history is never edited.</Note>
      <div className="grid grid-cols-3 gap-2"><Select label="Direction" value={dir} onChange={(x) => setDir(x.target.value)}><option value="credit">Credit</option><option value="debit">Debit</option></Select><Select label="Asset" value={asset} onChange={(x) => setAsset(x.target.value)}>{['NGN', 'USDT', 'USDC', 'BTC'].map((c) => <option key={c}>{c}</option>)}</Select><Input label="Amount" inputMode="decimal" value={amt} onChange={(x) => setAmt(x.target.value)} /></div>
      <Input label="Reason (10+ characters, recorded)" value={why} onChange={(x) => setWhy(x.target.value)} /><Confirm token={token} label="Post adjustment" disabled={!minor || minor === '0' || why.trim().length < 10} run={async (code) => { await secure('POST', '/api/admin/adjustments', { userId: id, asset, direction: dir, amount: minor, reason: why, idempotencyKey: key, code }, false, token); reload(); }} /></div>}</Card>);
}

function Txs({ token, role }: { token: string; role: string }) {
  const [f, setF] = useState({ q: '', type: '', status: '', provider: '', email: '', from: '', to: '' }); const [sel, setSel] = useState('');
  const qs = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const { d, e } = useGet<any>(`/api/admin/transactions?${qs}`, token); const set = (k: string) => (x: any) => setF({ ...f, [k]: x.target.value.trim() });
  return (<div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]"><Card className="flex flex-col gap-3">
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4"><Input label="Reference" value={f.q} onChange={set('q')} /><Select label="Type" value={f.type} onChange={set('type')}><option value="">All</option>{['deposit', 'withdrawal', 'buy', 'sell', 'crypto_deposit', 'crypto_withdrawal', 'reward', 'adjustment'].map((t) => <option key={t}>{t}</option>)}</Select>
      <Select label="Status" value={f.status} onChange={set('status')}><option value="">All</option>{['PENDING', 'PROCESSING', 'UNKNOWN', 'SUCCESSFUL', 'FAILED', 'REQUIRES_REVIEW', 'EXPIRED'].map((t) => <option key={t}>{t}</option>)}</Select>
      <Select label="Provider" value={f.provider} onChange={set('provider')}><option value="">All</option><option>korapay</option><option>bitnob</option><option>zenvora</option></Select>
      <Input label="User email (exact)" value={f.email} onChange={set('email')} /><Input label="From" type="date" value={f.from} onChange={set('from')} /><Input label="To" type="date" value={f.to} onChange={set('to')} />
      <div className="flex items-end"><Btn tone="soft" onClick={async () => { const r = await fetch(`/api/admin/reports/transactions?from=${f.from || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)}&to=${f.to || new Date().toISOString().slice(0, 10)}${f.type ? `&type=${f.type}` : ''}`, { headers: H(token) }); if (!r.ok) return; const u = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = u; a.download = 'zenvora-transactions.csv'; a.click(); }}>Export CSV</Btn></div></div>
    <Err>{e}</Err><Table cols={[['When', (r) => lagos(r.createdAt)], ['Type', (r) => r.type], ['Status', (r) => <Badge s={r.status} />], ['Amount', (r) => money(r.amount, r.asset)], ['Provider', (r) => r.provider], ['Reference', (r) => r.reference]]} rows={d?.items ?? []} onRow={(r) => setSel(r.reference)} /></Card>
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
  const [prov, setProv] = useState('korapay'); const [asset, setAsset] = useState('NGN'); const [bal, setBal] = useState(''); const [note, setNote] = useState('');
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
    {['super_admin', 'finance'].includes(role) && <Card className="flex flex-col gap-3"><b>Record a provider balance</b><Note>Copy the balance from Korapay’s or Bitnob’s own dashboard. Later reports compare how much the provider balance changed with how much our ledger says it should have. The difference is unexplained money: treasury transfers, provider fees or an error.</Note>
      <div className="grid grid-cols-3 gap-2"><Select label="Provider" value={prov} onChange={(x) => setProv(x.target.value)}><option>korapay</option><option>bitnob</option></Select><Select label="Asset" value={asset} onChange={(x) => setAsset(x.target.value)}>{['NGN', 'USDT', 'USDC', 'BTC'].map((c) => <option key={c}>{c}</option>)}</Select><Input label="Balance" inputMode="decimal" value={bal} onChange={(x) => setBal(x.target.value)} /></div>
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

function Assets({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/assets', token); const [sel, setSel] = useState<any>(null);
  return (<div className="grid gap-4 md:grid-cols-[1.3fr_1fr]"><Card className="flex flex-col gap-3"><b>Coins available to customers</b><Note>{d?.note}</Note><Err>{e}</Err>
    <Table cols={[['Coin', (r) => <span><b>{r.code}</b> <small className="text-neutral-500">{r.name}</small></span>], ['Shown to customers', (r) => <Badge s={r.enabled ? 'active' : 'off'} />], ['Buy/sell', (r) => (r.tradable ? 'yes' : '—')], ['Receive', (r) => (r.receivable ? 'yes' : 'not yet')], ['Send', (r) => (r.sendable ? 'yes' : 'not yet')], ['Customers hold', (r) => money(r.customerHoldings, r.code)]]} rows={d?.assets ?? []} onRow={setSel} /></Card>
    {sel && role === 'super_admin' ? <Card className="flex flex-col gap-3"><b>{sel.code}: {sel.enabled ? 'switch off' : 'switch on'}</b>
      <Note>{sel.enabled ? 'Customers will no longer see this coin. Their balances stay safe, but deposits of it will not be credited while it is off.' : 'Only switch on after the Bitnob sandbox checks for this coin pass and your Bitnob balance is funded.'}</Note>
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

function Settings({ token, role }: { token: string; role: string }) {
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
  const groups = [...new Set(defs.map((d) => d.group))];
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Card><b>Fees, limits and security settings</b><Note>Signed in as {role.replace('_', ' ')}. Every change needs a fresh emailed code and is recorded in the audit log.</Note></Card>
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
