import { useState, type ReactNode } from 'react';
import { Btn, Card, Err, Input, Note, Select } from '../components/ui';
import { errorText, secure } from '../lib/api';
import { fmt, lagos } from '../lib/format';
import { Badge, Confirm, Table, UserPanel, adminPost, useGet } from './Admin';

const cell = (v: any): ReactNode => (v?.m !== undefined ? fmt(v.m, v.a) : v?.t ? lagos(v.t) : typeof v === 'string' && /^([A-Z_]{6,}|active|restricted|suspended|verified)$/.test(v) ? <Badge s={v} /> : v);
const SEARCHABLE = /^(customers|crypto-users|api-logs|kyc)/;
const csv = (t: any) => {
  const esc = (v: any) => { const s = v?.m !== undefined ? fmt(v.m, v.a) : v?.t ?? String(v); return `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[t.columns, ...t.rows.map((r: any) => r.c)].map((r: any[]) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = `${t.title}.csv`; a.click();
};

export function Report({ name, token, role, go }: { name: string; token: string; role: string; go: (v: string) => void }) {
  const [q, setQ] = useState(''); const [sel, setSel] = useState('');
  const { d, e, reload } = useGet<any>(`/api/admin/page/${name}${q ? `?q=${encodeURIComponent(q)}` : ''}`, token);
  return (<div className="flex flex-col gap-4">
    {SEARCHABLE.test(name) && <Input label="Search" placeholder={name === 'api-logs' ? 'Path, error, status or request ID' : 'Email or username'} value={q} onChange={(x) => setQ(x.target.value.trim())} />}
    <Err>{e}</Err>{!d && !e && <Note>Loading…</Note>}
    {d?.note && <Note>{d.note}</Note>}
    {!!d?.stats?.length && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{d.stats.map((s: any) => <Card key={s.label}><p className="text-sm text-neutral-500">{s.label}</p><p className="break-words text-xl font-bold">{cell(s.value)}</p></Card>)}</div>}
    {!!d?.charts?.length && <div className="grid gap-3 lg:grid-cols-2">{d.charts.map((c: any) => { const max = Math.max(1, ...c.points.map((p: any) => p[1])); return (
      <Card key={c.title} className="flex flex-col gap-1.5"><b>{c.title}</b>{c.points.length ? c.points.map(([k, v]: [string, number]) => <div key={k} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-2 text-xs"><span className="truncate">{k}</span><span className="h-2 rounded-full bg-black/5 dark:bg-white/10"><span className="block h-2 rounded-full bg-acc" style={{ width: `${(v / max) * 100}%` }} /></span><span className="text-right">{v}</span></div>) : <Note>No data yet.</Note>}</Card>); })}</div>}
    {sel && (name === 'kyc' ? <KycFix token={token} role={role} id={sel} done={reload} close={() => setSel('')} /> : <><button className="self-end text-sm font-semibold underline" onClick={() => setSel('')}>Close customer</button><UserPanel token={token} role={role} id={sel} key={sel} /></>)}
    {d?.tables?.map((t: any) => <Card key={t.title} className="flex flex-col gap-2"><div className="flex justify-between gap-2"><b>{t.title}</b>{!!t.rows.length && t.kind !== 'nav' && <button className="text-sm font-semibold underline" onClick={() => csv(t)}>Export CSV</button>}</div>
      <Table cols={t.columns.map((h: string, i: number) => [h, (r: any) => cell(r.c[i])])} rows={t.rows} onRow={t.kind ? (r: any) => (t.kind === 'nav' ? go(r.id) : (setSel(r.id), window.scrollTo(0, 0))) : undefined} /></Card>)}
  </div>);
}

function KycFix({ token, role, id, done, close }: { token: string; role: string; id: string; done: () => void; close: () => void }) {
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const fix = async (action: string, ok: string) => { setErr(''); setMsg(''); try { await adminPost(`/api/admin/kyc/${id}/fix`, token, { action }); setMsg(ok); done(); } catch (x) { setErr(errorText(x)); } };
  return (<Card className="flex flex-col gap-3"><div className="flex justify-between"><b>Fix verification</b><button className="text-sm underline" onClick={close}>Close</button></div>
    {['super_admin', 'compliance', 'support'].includes(role) ? <><Btn tone="soft" onClick={() => fix('reset_attempts', 'They can try the BVN check again now.')}>Reset today’s BVN attempts</Btn><Btn tone="soft" onClick={() => fix('remind', 'Reminder sent.')}>Send a reminder</Btn></> : <Note>Your role can view but not change this.</Note>}
    {['super_admin', 'compliance'].includes(role) && <><Input label="Why are you confirming their email? (recorded)" value={note} onChange={(x) => setNote(x.target.value)} />
      <Confirm token={token} label="Mark email verified" disabled={note.trim().length < 5} run={async (code) => { await secure('POST', `/api/admin/kyc/${id}/verify-email`, { note, code }, false, token); done(); }} /></>}
    <Err>{err}</Err>{msg && <p role="status" className="text-sm text-acc">{msg}</p>}</Card>);
}

export function Services({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/services', token);
  return (<div className="flex flex-col gap-3"><Note>Pausing blocks new requests only. Payments already in progress still settle. {role !== 'super_admin' && 'Only a super admin can change these.'}</Note><Err>{e}</Err>
    {d?.services.map((s: any) => <Card key={s.key} className="flex flex-col gap-2"><div className="flex items-center justify-between"><b>{s.label}</b><Badge s={s.on ? 'active' : 'suspended'} /></div>
      {role === 'super_admin' && <Confirm key={String(s.on)} token={token} label={s.on ? 'Pause' : 'Resume'} run={async (code) => { await secure('POST', '/api/admin/services', { key: s.key, on: !s.on, code }, false, token); reload(); }} />}</Card>)}</div>);
}

const ROLES = ['super_admin', 'operations', 'finance', 'compliance', 'support', 'auditor'];
export function Team({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/team', token); const [sel, setSel] = useState<any>(null);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [r, setR] = useState('support');
  const roleSelect = (value: string, set: (v: string) => void) => <Select label="Role" value={value} onChange={(x) => set(x.target.value)}>{ROLES.map((v) => <option key={v} value={v}>{v.replace('_', ' ')}</option>)}</Select>;
  return (<div className="flex flex-col gap-4"><Card><b>Team</b><Err>{e}</Err><Table cols={[['Email', (m) => m.email], ['Role', (m) => m.role.replace('_', ' ')], ['Access', (m) => <Badge s={m.status} />], ['Added', (m) => lagos(m.created_at)]]} rows={d?.members ?? []} onRow={role === 'super_admin' ? (m) => setSel({ ...m }) : undefined} /></Card>
    {sel && <Card className="flex flex-col gap-3"><b>{sel.email}</b>{roleSelect(sel.role, (v) => setSel({ ...sel, role: v }))}<Select label="Access" value={sel.status} onChange={(x) => setSel({ ...sel, status: x.target.value })}><option value="active">Active</option><option value="disabled">Disabled</option></Select>
      <Confirm key={sel.id} token={token} label="Save" run={async (code) => { await secure('POST', `/api/admin/team/${sel.id}`, { role: sel.role, status: sel.status, code }, false, token); setSel(null); reload(); }} /></Card>}
    {role === 'super_admin' && <Card className="flex flex-col gap-3"><b>Add a team member</b><Input label="Email" type="email" autoComplete="off" value={email} onChange={(x) => setEmail(x.target.value.trim())} /><Input label="Temporary password (14+ characters)" type="password" autoComplete="new-password" value={password} onChange={(x) => setPassword(x.target.value)} />{roleSelect(r, setR)}
      <Confirm token={token} label="Add member" disabled={!email.includes('@') || password.length < 14} run={async (code) => { await secure('POST', '/api/admin/team', { email, password, role: r, code }, false, token); setEmail(''); setPassword(''); reload(); }} /></Card>}</div>);
}

export function Campaigns({ token, role }: { token: string; role: string }) {
  const { d, e, reload } = useGet<any>('/api/admin/campaigns', token);
  const [audience, setAudience] = useState('all'); const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [email, setEmail] = useState(false);
  return (<div className="flex flex-col gap-4">{['super_admin', 'operations'].includes(role) && <Card className="flex flex-col gap-3"><b>New campaign</b>
    <Select label="Audience" value={audience} onChange={(x) => setAudience(x.target.value)}><option value="all">All customers</option><option value="verified">Verified</option><option value="unverified">Not yet verified</option></Select>
    <Input label="Title" maxLength={80} value={title} onChange={(x) => setTitle(x.target.value)} /><Input label="Message" maxLength={600} value={body} onChange={(x) => setBody(x.target.value)} />
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={email} onChange={(x) => setEmail(x.target.checked)} />Also send by email (queued in small batches, so large lists take days)</label>
    <Confirm token={token} label="Send campaign" disabled={title.trim().length < 3 || body.trim().length < 10} run={async (code) => { await secure('POST', '/api/admin/campaigns', { audience, title, body, email, code }, false, token); setTitle(''); setBody(''); reload(); }} /></Card>}
    <Card><b>Sent</b><Err>{e}</Err><Table cols={[['When', (c) => lagos(c.created_at)], ['Title', (c) => c.meta.title], ['Audience', (c) => c.meta.audience], ['Recipients', (c) => c.meta.recipients], ['Email', (c) => (c.meta.email ? 'yes' : 'no')]]} rows={d?.items ?? []} /></Card></div>);
}
