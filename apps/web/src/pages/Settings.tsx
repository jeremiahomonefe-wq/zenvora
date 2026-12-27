import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { ChangePassword, Devices, Passkeys, PushToggle } from '../components/Security';
import { applyTheme, getTheme, type Theme } from '../lib/theme';
import { canInstall, isInstalled, promptInstall } from '../lib/nav';
import { Banks, IdentityForm, PinForm, SetupModal, UsernameForm, useMe, type Me } from '../components/Setup';
import { Btn, Card, digits, Err, Input, Modal, Note, Page, Select, Spin } from '../components/ui';
import { errorText, get, logout, post, secure } from '../lib/api';
import { lagos } from '../lib/format';

function Wallets({ me }: { me: Me }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['caddr'], queryFn: () => get<{ addresses: { id: string; asset: string; chainLabel: string; address: string; label: string | null; usable: boolean; activeFrom: string }[] }>('/api/crypto-addresses') });
  const coins = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: { code: string; sendable: boolean }[] }>('/api/assets') });
  const [coin, setCoin] = useState('USDT');
  const nets = useQuery({ queryKey: ['nets', coin], queryFn: () => get<{ networks: { id: string; label: string }[] }>(`/api/crypto/networks?asset=${coin}`) });
  const [chain, setChain] = useState(''); const [addr, setAddr] = useState(''); const [label, setLabel] = useState(''); const [pin, setPin] = useState('');
  const add = useMutation({ mutationFn: () => secure('POST', '/api/crypto-addresses', { asset: coin, chain, address: addr.trim(), label: label || undefined, pin }, true), onSuccess: () => { setAddr(''); setLabel(''); qc.invalidateQueries({ queryKey: ['caddr'] }); } });
  const del = useMutation({ mutationFn: (id: string) => secure('DELETE', `/api/crypto-addresses/${id}`, { pin }, true), onSuccess: () => qc.invalidateQueries({ queryKey: ['caddr'] }) });
  const label2 = nets.data?.networks.find((n) => n.id === chain)?.label;
  return (
    <Card className="flex flex-col gap-3"><b>Saved crypto addresses</b>
      {list.data?.addresses.map((a) => <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-black/5 p-3 dark:bg-white/10"><span className="min-w-0"><b>{a.label ?? 'Address'} · {a.asset} · {a.chainLabel}</b><br /><small className="break-all text-neutral-500">{a.address}{a.usable ? '' : ` · usable after ${lagos(a.activeFrom)}`}</small></span>
        <button disabled={pin.length < 4 || del.isPending} onClick={() => del.mutate(a.id)} className="rounded-full px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-40">Remove</button></div>)}
      <Select label="Coin" value={coin} onChange={(e) => { setCoin(e.target.value); setChain(''); }}>{coins.data?.assets.filter((a) => a.sendable).map((a) => <option key={a.code}>{a.code}</option>)}</Select>
      <Select label="Network" value={chain} onChange={(e) => setChain(e.target.value)}><option value="">Choose the network</option>{nets.data?.networks.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</Select>
      {label2 && <p role="note" className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-900">This address must accept {coin} on <b>{label2}</b>. A wrong network means lost funds.</p>}
      <Input label="Wallet address" value={addr} onChange={(e) => setAddr(e.target.value)} /><Input label="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
      <Input label="Transaction PIN (to add or remove)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Err>{(add.isError && errorText(add.error)) || (del.isError && errorText(del.error))}</Err>{add.isSuccess && <p role="status" className="text-sm text-acc">Saved. It becomes usable after a short safety waiting period.</p>}
      <Btn busy={add.isPending} disabled={!chain || addr.length < 26 || pin.length < 4 || !me.pinSet} onClick={() => add.mutate()}>Save address</Btn></Card>
  );
}

function Closure() {
  const qc = useQueryClient(); const [open, setOpen] = useState(false); const [pw, setPw] = useState('');
  const q = useQuery({ queryKey: ['closure'], queryFn: () => get<{ request: { status: string; decision_note: string | null } | null; blockers: string[] }>('/api/account/deletion-request') });
  const ask = useMutation({ mutationFn: () => secure('POST', '/api/account/deletion-request', { password: pw }, true), onSuccess: () => { setPw(''); setOpen(false); qc.invalidateQueries({ queryKey: ['closure'] }); } });
  const cancel = useMutation({ mutationFn: () => post('/api/account/deletion-request/cancel', {}), onSuccess: () => qc.invalidateQueries({ queryKey: ['closure'] }) });
  const pending = q.data?.request?.status === 'pending';
  return (
    <Card className="flex flex-col gap-3"><b>Close my account</b>
      <Note>We close your account and remove your optional details. By law we must keep transaction and identity records for a set period, so those are retained securely and are not used for anything else.</Note>
      {pending ? (<><p role="status" className="text-sm text-acc">Your request is being reviewed.</p><Btn tone="soft" busy={cancel.isPending} onClick={() => cancel.mutate()}>Cancel my request</Btn></>) : q.data?.request?.status === 'rejected' ? <Note>Your last request was not approved{q.data.request.decision_note ? `: ${q.data.request.decision_note}` : '.'}</Note> : null}
      {!pending && q.data?.blockers.map((b) => <p key={b} className="text-sm text-neutral-500">• {b}</p>)}
      {!pending && !open && <Btn tone="soft" disabled={!!q.data?.blockers.length} onClick={() => setOpen(true)}>Request account closure</Btn>}
      {open && !pending && (<><Input label="Confirm with your password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /><Err>{ask.isError && errorText(ask.error)}</Err><Btn busy={ask.isPending} disabled={pw.length < 10} onClick={() => ask.mutate()}>Send request</Btn></>)}
    </Card>
  );
}

const GROUPS: [string, [string, string, string, string][]][] = [
  ['Account', [['identity', 'shield', 'Identity verification', 'BVN and face check'], ['username', 'user', 'Username', 'How we greet you']]],
  ['Security', [['pin', 'lock', 'Transaction PIN', 'Required for withdrawals'], ['password', 'shield', 'Password', 'Change your password'], ['passkeys', 'camera', 'Fingerprint or Face ID', 'Sign in without typing'], ['devices', 'list', 'Signed-in devices', 'Sign out other devices']]],
  ['Payments', [['bank', 'bank', 'Bank accounts', 'For withdrawals'], ['wallets', 'wallet', 'Crypto addresses', 'Saved wallets']]],
  ['Preferences', [['theme', 'theme', 'Theme', 'Light, dark or automatic'], ['push', 'bell', 'Push alerts', 'On this device'], ['install', 'plus', 'Install app', 'Add to your home screen'], ['go:notifications', 'bell', 'Notifications', 'Your alerts and messages'], ['go:alerts', 'clock', 'Price alerts', 'Watch coin prices'], ['go:statements', 'doc', 'Statements', 'Download your history']]],
  ['Help', [['go:support', 'help', 'Help and support', 'Talk to our team'], ['closure', 'x', 'Close account', 'Request account closure']]],
];

export default function Settings({ go }: { go: (v: string) => void }) {
  const qc = useQueryClient(); const me = useMe(); const [open, setOpen] = useState(''); const [theme, setTheme] = useState(getTheme);
  if (!me.data) return <Page title="Settings" onBack={() => go('home')}>{me.isError ? <Err>{errorText(me.error)}</Err> : <Spin />}</Page>;
  const d = me.data, title = GROUPS.flatMap((g) => g[1]).find((r) => r[0] === open)?.[2] ?? '';
  const status: Record<string, string> = { identity: d.kycStatus === 'verified' ? 'Verified' : 'Not verified', username: d.username ? `@${d.username}` : 'Not set', pin: d.pinSet ? 'Set' : 'Not set' };
  const TINT = ['#ec4899', '#f97316', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#0ea5e9', '#f59e0b'];
  const steps = [d.kycStatus === 'verified', d.pinSet, !!d.username];
  return (
    <Page title="My account" onBack={() => go('home')}>
      <div className="flex flex-col items-center gap-2 rounded-[2rem] bg-[#15181a] px-5 py-7 text-center text-white">
        <span className="grid h-24 w-24 place-items-center rounded-full bg-gradient-to-br from-[#14b39d] to-acc-deep text-4xl font-extrabold uppercase">{(d.username ?? d.email)[0]}</span>
        <b className="text-2xl font-extrabold">{d.username ? `@${d.username}` : 'Your account'}</b><span className="text-sm text-white/50">{d.email}</span>
        <span className={`rounded-full border px-4 py-1.5 text-xs font-semibold ${d.kycStatus === 'verified' ? 'border-emerald-500/50 text-emerald-300' : 'border-amber-500/50 text-amber-300'}`}>{d.kycStatus === 'verified' ? 'Verified account' : 'Not verified yet'}</span>
      </div>
      {steps.includes(false) && <Card className="flex flex-col gap-3"><div className="flex items-center justify-between"><b className="text-lg">Finish setting up</b><button onClick={() => setOpen('setup')} className="rounded-full bg-black/5 px-5 py-2 text-sm font-semibold dark:bg-white/10">Continue</button></div><span className="block h-2.5 rounded-full bg-black/10 dark:bg-white/10"><span className="block h-2.5 rounded-full bg-emerald-500" style={{ width: `${(steps.filter(Boolean).length / 3) * 100}%` }} /></span></Card>}
      <Card className="flex items-center gap-3"><span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-blue-600 text-white"><Icon n="user" /></span><span className="flex-1"><b className="block">Refer a friend</b><small className="text-neutral-500">Share your invite link</small></span><button onClick={() => go('rewards')} className="rounded-full bg-acc px-5 py-2.5 text-sm font-semibold text-white">Start</button></Card>
      <Card className="!py-3"><b className="block py-2 text-lg font-extrabold">Appearance</b>{([['dark', 'Dark', 'Black, easy on the eyes'], ['light', 'Light', 'Bright background'], ['system', 'Automatic', 'Follows your phone']] as const).map(([k, label, sub]) =>
        <button key={k} role="radio" aria-checked={theme === k} onClick={() => { applyTheme(k); setTheme(k); }} className="flex w-full items-center gap-3 py-3 text-left"><span className="flex-1"><b className="block">{label}</b><small className="text-neutral-500">{sub}</small></span><span className={`grid h-6 w-6 place-items-center rounded-full ${theme === k ? 'bg-emerald-500 text-white' : 'border-2 border-neutral-500'}`}>{theme === k && <Icon n="check" className="h-3.5 w-3.5" />}</span></button>)}</Card>
      {GROUPS.map(([group, rows], g) => <Card key={group} className="!py-3"><b className="block py-2 text-lg font-extrabold">{group}</b><div className="divide-y divide-black/5 dark:divide-white/10">
        {rows.filter(([id]) => id !== 'theme').map(([id, icon, label], i) => <button key={id} onClick={() => (id.startsWith('go:') ? go(id.slice(3)) : setOpen(id))} className="flex w-full items-center gap-4 py-3.5 text-left">
          <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl text-white" style={{ background: TINT[(g * 3 + i) % TINT.length] }}><Icon n={icon} /></span><b className="min-w-0 flex-1 font-semibold">{label}</b>
          {status[id] && <span className={`text-xs font-semibold ${/^Not/.test(status[id]) ? 'text-amber-500' : 'text-neutral-500'}`}>{status[id]}</span>}<Icon n="chevron" className="h-4 w-4 text-neutral-400" /></button>)}</div></Card>)}
      <button onClick={async () => { await logout(); qc.clear(); }} className="card flex items-center gap-4 !py-4 text-left font-semibold text-red-500"><span className="grid h-11 w-11 place-items-center rounded-2xl bg-red-600 text-white"><Icon n="out" /></span>Log out</button>
      {open === 'setup' && <SetupModal onClose={() => setOpen('')} />}
      {open && open !== 'setup' && <Modal title={title} onClose={() => setOpen('')}>
        {open === 'identity' && <IdentityForm me={d} />}{open === 'username' && <UsernameForm me={d} />}{open === 'pin' && <PinForm me={d} />}{open === 'bank' && <Banks me={d} />}{open === 'wallets' && <Wallets me={d} />}{open === 'closure' && <Closure />}{open === 'password' && <ChangePassword />}{open === 'passkeys' && <Passkeys />}{open === 'devices' && <Devices />}{open === 'push' && <PushToggle />}
        {open === 'install' && <Card className="flex flex-col gap-3">{isInstalled() ? <Note>Zenvora is already installed on this device.</Note> : canInstall() ? <Btn tone="acc" onClick={promptInstall}>Install Zenvora</Btn> : <Note><b>iPhone:</b> in Safari, tap Share, then “Add to Home Screen”.<br /><b>Android:</b> open the Chrome menu, then tap “Install app” or “Add to Home screen”.</Note>}</Card>}
      </Modal>}
    </Page>
  );
}
