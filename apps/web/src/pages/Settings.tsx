import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Btn, Card, digits, Err, Input, Note, Page, Select } from '../components/ui';
import { errorText, get, logout, post, secure } from '../lib/api';
import { lagos } from '../lib/format';

type Me = { email: string; username: string | null; kycStatus: string; pinSet: boolean; payoutRestrictedUntil: string | null };

function Pin({ me }: { me: Me }) {
  const qc = useQueryClient(); const [password, setPassword] = useState(''); const [pin, setPin] = useState(''); const [cur, setCur] = useState('');
  const m = useMutation({ mutationFn: () => secure('POST', '/api/security/pin', { password, pin, ...(me.pinSet ? { currentPin: cur } : {}) }, true), onSuccess: () => { setPassword(''); setPin(''); setCur(''); qc.invalidateQueries({ queryKey: ['me'] }); } });
  return (
    <Card className="flex flex-col gap-3"><b>{me.pinSet ? 'Change transaction PIN' : 'Create your transaction PIN'}</b>
      {me.pinSet && <Input label="Current PIN" type="password" inputMode="numeric" autoComplete="off" value={cur} onChange={(e) => setCur(digits(e.target.value, 6))} />}
      <Input label="New PIN (4–6 digits)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Input label="Account password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {me.pinSet && <Note>Changing your PIN pauses withdrawals for 24 hours.</Note>}
      <Err>{m.isError && errorText(m.error)}</Err>{m.isSuccess && <p role="status" className="text-sm text-acc">PIN saved.</p>}
      <Btn tone="acc" busy={m.isPending} disabled={password.length < 10 || pin.length < 4 || (me.pinSet && cur.length < 4)} onClick={() => m.mutate()}>{me.pinSet ? 'Change PIN' : 'Create PIN'}</Btn></Card>
  );
}

// Shrinks the photo in the browser (max 480px) so it uploads fast on mobile data. Returns JPEG base64 without the data: prefix.
async function toSelfie(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82).split(',')[1];
}
function Kyc({ me }: { me: Me }) {
  const qc = useQueryClient(); const [bvn, setBvn] = useState(''); const [selfie, setSelfie] = useState(''); const [prep, setPrep] = useState(''); const [pe, setPe] = useState('');
  const m = useMutation({ mutationFn: () => secure('POST', '/api/kyc/bvn', { bvn, selfie }, true), onSuccess: () => { setBvn(''); setSelfie(''); qc.invalidateQueries({ queryKey: ['me'] }); } });
  const pick = async (f?: File) => { setPe(''); if (!f) return; try { const b64 = await toSelfie(f); setSelfie(b64); setPrep('data:image/jpeg;base64,' + b64); } catch { setPe('We could not read that photo. Please try again.'); } };
  if (me.kycStatus === 'verified') return <Card><b>Identity verified</b><Note>Your face and BVN match. You can now add bank accounts and withdraw.</Note></Card>;
  return (
    <Card className="flex flex-col gap-3"><b>Verify your identity</b>
      <Note>Enter your BVN and take a clear selfie. We compare it with the photo on your BVN record. Face the camera in good light, with no hat or sunglasses. We use the photo only for this check and do not keep it.</Note>
      <Input label="BVN" inputMode="numeric" autoComplete="off" value={bvn} onChange={(e) => setBvn(digits(e.target.value, 11))} />
      <label className="flex flex-col gap-1.5 text-sm font-medium">Selfie
        <input type="file" accept="image/*" capture="user" onChange={(e) => pick(e.target.files?.[0])} className="block w-full rounded-2xl border border-black/15 p-3 text-base font-normal file:mr-3 file:rounded-full file:border-0 file:bg-ink file:px-4 file:py-2 file:font-semibold file:text-white dark:border-white/20" /></label>
      {prep && <img src={prep} alt="Your selfie preview" className="mx-auto h-40 w-40 rounded-3xl object-cover" />}
      <Err>{pe || (m.isError && errorText(m.error))}</Err>
      <Btn tone="acc" busy={m.isPending} disabled={bvn.length !== 11 || !selfie} onClick={() => m.mutate()}>Verify</Btn></Card>
  );
}

function Banks({ me }: { me: Me }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['payout'], queryFn: () => get<{ accounts: { id: string; bankName: string; last4: string; accountName: string; activeFrom: string; usable: boolean }[] }>('/api/payout-accounts') });
  const banks = useQuery({ queryKey: ['banks'], enabled: me.kycStatus === 'verified', queryFn: () => get<{ banks: { name: string; code: string }[] }>('/api/banks'), staleTime: 3600_000 });
  const [bank, setBank] = useState(''); const [acct, setAcct] = useState(''); const [pin, setPin] = useState('');
  const add = useMutation({ mutationFn: () => secure('POST', '/api/payout-accounts', { bank, account: acct, pin }, true), onSuccess: () => { setAcct(''); setPin(''); qc.invalidateQueries({ queryKey: ['payout'] }); } });
  const del = useMutation({ mutationFn: (id: string) => secure('DELETE', `/api/payout-accounts/${id}`, { pin }, true), onSuccess: () => qc.invalidateQueries({ queryKey: ['payout'] }) });
  return (
    <Card className="flex flex-col gap-3"><b>Bank accounts</b>
      {list.data?.accounts.map((a) => <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-black/5 p-3 dark:bg-white/10"><span><b>{a.bankName} ••{a.last4}</b><br /><small className="text-neutral-500">{a.accountName}{a.usable ? '' : ` · usable after ${lagos(a.activeFrom)}`}</small></span>
        <button disabled={pin.length < 4 || del.isPending} onClick={() => del.mutate(a.id)} className="rounded-full px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-40">Remove</button></div>)}
      {me.kycStatus !== 'verified' ? <Note>Verify your identity to add a bank account. The account name must match your verified name.</Note> : (<>
        <Select label="Bank" value={bank} onChange={(e) => setBank(e.target.value)}><option value="">Choose a bank</option>{banks.data?.banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</Select>
        <Input label="Account number" inputMode="numeric" value={acct} onChange={(e) => setAcct(digits(e.target.value, 10))} />
        <Input label="Transaction PIN (to add or remove)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
        <Err>{(add.isError && errorText(add.error)) || (del.isError && errorText(del.error))}</Err>{add.isSuccess && <p role="status" className="text-sm text-acc">Added. It becomes usable after a short safety waiting period.</p>}
        <Btn busy={add.isPending} disabled={!bank || acct.length !== 10 || pin.length < 4 || !me.pinSet} onClick={() => add.mutate()}>Add account</Btn>{!me.pinSet && <Note>Create a PIN first.</Note>}</>)}
    </Card>
  );
}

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

export default function Settings({ go }: { go: (v: string) => void }) {
  const qc = useQueryClient(); const me = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/api/me') });
  if (!me.data) return <Page title="Settings" onBack={() => go('home')}><Note>Loading…</Note></Page>;
  return (
    <Page title="Settings" onBack={() => go('home')}>
      <Card><b>{me.data.username ?? 'Your account'}</b><Note>{me.data.email}</Note></Card>
      <Card className="grid grid-cols-2 gap-2">{([['notifications', 'Notifications'], ['statements', 'Statements'], ['alerts', 'Price alerts'], ['support', 'Help & support']] as const).map(([v, l]) => <button key={v} onClick={() => go(v)} className="h-12 rounded-2xl bg-black/5 font-semibold dark:bg-white/10">{l}</button>)}</Card>
      <Kyc me={me.data} /><Pin me={me.data} /><Banks me={me.data} /><Wallets me={me.data} /><Closure />
      <Btn tone="soft" onClick={async () => { await logout(); qc.clear(); }}>Sign out</Btn>
    </Page>
  );
}
