import { ForgotPin } from '../pages/Pay';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from './Icon';
import { Btn, Card, digits, Err, Input, Modal, Note, Select, Spin } from './ui';
import { errorText, get, post, secure } from '../lib/api';
import { lagos } from '../lib/format';

export type Me = { email: string; username: string | null; kycStatus: string; pinSet: boolean; payoutRestrictedUntil: string | null };
export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/api/me') });

export const STEPS = [['identity', 'Verify identity', 'BVN and a quick face photo', 'shield'], ['pin', 'Transaction PIN', 'Protects every withdrawal', 'lock'], ['username', 'Username', 'How we greet you', 'user'], ['bank', 'Bank account', 'Where your money goes', 'bank']] as const;
export function useSetup() {
  const me = useMe();
  const banks = useQuery({ queryKey: ['payout'], queryFn: () => get<{ accounts: unknown[] }>('/api/payout-accounts') });
  const done = [me.data?.kycStatus === 'verified', !!me.data?.pinSet, !!me.data?.username, !!banks.data?.accounts.length];
  return { me: me.data, done, ready: !!me.data && !banks.isPending, count: done.filter(Boolean).length };
}

// Shrinks a photo to at most 480px. Returns JPEG base64 without the data: prefix.
function shrink(src: CanvasImageSource, w: number, h: number) {
  const k = Math.min(1, 480 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82).split(',')[1];
}

function Selfie({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null); const [err, setErr] = useState('');
  useEffect(() => { if (video.current && stream) video.current.srcObject = stream; return () => stream?.getTracks().forEach((t) => t.stop()); }, [stream]);
  const open = async () => {
    setErr(''); onChange('');
    try { setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })); }
    catch (e) { setErr((e as Error).name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in your browser’s site settings, or upload a photo instead.' : 'We could not open your camera. Upload a photo instead.'); }
  };
  const snap = () => { const v = video.current!; if (!v.videoWidth) return; onChange(shrink(v, v.videoWidth, v.videoHeight)); setStream(null); };
  const pick = async (f?: File) => { if (!f) return; setErr(''); try { const b = await createImageBitmap(f); onChange(shrink(b, b.width, b.height)); setStream(null); } catch { setErr('We could not read that photo. Please try another.'); } };
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative grid h-56 w-44 place-items-center overflow-hidden rounded-[50%] border-2 border-dashed border-acc/60 bg-black/5 dark:bg-white/5">
        {stream ? <video ref={video} autoPlay muted playsInline className="h-full w-full -scale-x-100 object-cover" /> : value ? <img src={`data:image/jpeg;base64,${value}`} alt="Your face photo" className="h-full w-full object-cover" /> : <Icon n="camera" className="h-10 w-10 text-acc" />}
      </div>
      <Btn tone="soft" type="button" onClick={stream ? snap : open}>{stream ? 'Take photo' : value ? 'Retake photo' : 'Allow camera access'}</Btn>
      <label className="cursor-pointer text-sm font-semibold text-acc">Upload a photo instead<input type="file" accept="image/*" capture="user" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} /></label>
      <Err>{err}</Err>
    </div>
  );
}

export function IdentityForm({ me }: { me: Me }) {
  const qc = useQueryClient(); const [bvn, setBvn] = useState(''); const [selfie, setSelfie] = useState('');
  const m = useMutation({ mutationFn: () => secure('POST', '/api/kyc/bvn', { bvn, selfie }, true), onSuccess: () => { setBvn(''); setSelfie(''); qc.invalidateQueries({ queryKey: ['me'] }); } });
  if (me.kycStatus === 'verified') return <Card className="flex items-center gap-3"><Icon n="check" className="h-6 w-6 text-acc" /><span><b>Identity verified</b><Note>Your face and BVN match.</Note></span></Card>;
  return (
    <Card className="flex flex-col gap-4">
      <Note>Look straight at the camera in good light, with no hat or sunglasses. We compare the photo with your BVN record and do not keep it.</Note>
      <Input label="BVN (11 digits)" inputMode="numeric" autoComplete="off" value={bvn} onChange={(e) => setBvn(digits(e.target.value, 11))} />
      <Selfie value={selfie} onChange={setSelfie} />
      <Err>{m.isError && errorText(m.error)}</Err>
      <Btn tone="acc" busy={m.isPending} disabled={bvn.length !== 11 || !selfie} onClick={() => m.mutate()}>Verify my identity</Btn>
    </Card>
  );
}

export function UsernameForm({ me }: { me: Me }) {
  const qc = useQueryClient(); const [username, setUsername] = useState('');
  const m = useMutation({ mutationFn: () => post('/api/me/username', { username }), onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }) });
  if (me.username) return <Card className="flex items-center gap-3"><Icon n="check" className="h-6 w-6 text-acc" /><span><b>@{me.username}</b><Note>Your username is set.</Note></span></Card>;
  return (
    <Card className="flex flex-col gap-3"><Input label="Choose a username" autoCapitalize="none" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24))} hint="3 to 24 letters, numbers or _. It cannot be changed later." />
      <Err>{m.isError && errorText(m.error)}</Err>
      <Btn tone="acc" busy={m.isPending} disabled={username.length < 3} onClick={() => m.mutate()}>Save username</Btn></Card>
  );
}

export function PinForm({ me }: { me: Me }) {
  const [forgot, setForgot] = useState(false);
  const qc = useQueryClient(); const [password, setPassword] = useState(''); const [pin, setPin] = useState(''); const [cur, setCur] = useState('');
  const m = useMutation({ mutationFn: () => secure('POST', '/api/security/pin', { password, pin, ...(me.pinSet ? { currentPin: cur } : {}) }, true), onSuccess: () => { setPassword(''); setPin(''); setCur(''); qc.invalidateQueries({ queryKey: ['me'] }); } });
  if (forgot) return <Card className="flex flex-col gap-3"><b>Reset your PIN</b><ForgotPin onDone={() => { setForgot(false); qc.invalidateQueries({ queryKey: ['me'] }); }} /></Card>;
  return (
    <Card className="flex flex-col gap-3"><b>{me.pinSet ? 'Change transaction PIN' : 'Create your transaction PIN'}</b>
      {me.pinSet && <Input label="Current PIN" type="password" inputMode="numeric" autoComplete="off" value={cur} onChange={(e) => setCur(digits(e.target.value, 6))} />}
      <Input label="New PIN (4–6 digits)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Input label="Account password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {me.pinSet && <Note>Changing your PIN pauses withdrawals for 24 hours.</Note>}
      <Err>{m.isError && errorText(m.error)}</Err>{m.isSuccess && <p role="status" className="text-sm text-acc">PIN saved.</p>}
      <Btn tone="acc" busy={m.isPending} disabled={password.length < 10 || pin.length < 4 || (me.pinSet && cur.length < 4)} onClick={() => m.mutate()}>{me.pinSet ? 'Change PIN' : 'Create PIN'}</Btn>{me.pinSet && <button onClick={() => setForgot(true)} className="text-sm font-semibold text-acc">Forgot PIN?</button>}</Card>
  );
}

export function Banks({ me }: { me: Me }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['payout'], queryFn: () => get<{ accounts: { id: string; bankName: string; last4: string; accountName: string; activeFrom: string; usable: boolean }[] }>('/api/payout-accounts') });
  const banks = useQuery({ queryKey: ['banks'], enabled: me.kycStatus === 'verified', queryFn: () => get<{ banks: { name: string; code: string }[] }>('/api/banks'), staleTime: 3600_000 });
  const [bank, setBank] = useState(''); const [acct, setAcct] = useState(''); const [pin, setPin] = useState('');
  const who = useQuery({ queryKey: ['resolve', bank, acct], enabled: !!bank && acct.length === 10 && me.kycStatus === 'verified', queryFn: () => post<{ accountName: string; matches: boolean }>('/api/payout-accounts/resolve', { bank, account: acct }) });
  const add = useMutation({ mutationFn: () => secure('POST', '/api/payout-accounts', { bank, account: acct, pin }, true), onSuccess: () => { setAcct(''); setPin(''); qc.invalidateQueries({ queryKey: ['payout'] }); } });
  const del = useMutation({ mutationFn: (id: string) => secure('DELETE', `/api/payout-accounts/${id}`, { pin }, true), onSuccess: () => qc.invalidateQueries({ queryKey: ['payout'] }) });
  return (
    <Card className="flex flex-col gap-3"><b>Bank accounts</b>
      {list.data?.accounts.map((a) => <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-black/5 p-3 dark:bg-white/10"><span><b>{a.bankName} ••{a.last4}</b><br /><small className="text-neutral-500">{a.accountName}{a.usable ? '' : ` · usable after ${lagos(a.activeFrom)}`}</small></span>
        <button disabled={pin.length < 4 || del.isPending} onClick={() => del.mutate(a.id)} className="rounded-full px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-40">Remove</button></div>)}
      {me.kycStatus !== 'verified' ? <Note>Verify your identity to add a bank account. The account name must match your verified name.</Note> : (<>
        <Select label="Bank" value={bank} onChange={(e) => setBank(e.target.value)}><option value="">Choose a bank</option>{banks.data?.banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</Select>
        <Input label="Account number" inputMode="numeric" value={acct} onChange={(e) => setAcct(digits(e.target.value, 10))} />
        {who.isFetching && <Note>Checking account name…</Note>}
        {who.data && <div className={`rounded-2xl p-3 text-sm ${who.data.matches ? 'bg-emerald-500/10' : 'bg-red-500/10'}`}><b>{who.data.accountName}</b><br />{who.data.matches ? 'Matches your verified name.' : 'This does not match your verified name, so it cannot be added.'}</div>}
        <Err>{who.isError && errorText(who.error)}</Err>
        <Input label="Transaction PIN (to add or remove)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
        <Err>{(add.isError && errorText(add.error)) || (del.isError && errorText(del.error))}</Err>{add.isSuccess && <p role="status" className="text-sm text-acc">Added. It becomes usable after a short safety waiting period.</p>}
        <Btn busy={add.isPending} disabled={!bank || acct.length !== 10 || pin.length < 4 || !me.pinSet || !who.data?.matches} onClick={() => add.mutate()}>Add account</Btn>{!me.pinSet && <Note>Create a PIN first.</Note>}</>)}
    </Card>
  );
}

export function SetupModal({ onClose }: { onClose: () => void }) {
  const { me, done, count, ready } = useSetup();
  const [picked, setPicked] = useState<number | null>(null);
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => { if (ready && start === null) setStart(Math.max(0, done.indexOf(false))); }, [ready]);
  const i = picked ?? start ?? 0, next = done.findIndex((d, k) => !d && k !== i);
  return (
    <Modal title="Set up your account" onClose={onClose}>
      {!ready || !me ? <Spin /> : (<>
        <div className="grid grid-cols-4 gap-2">{STEPS.map(([id, label, , icon], k) => <button key={id} onClick={() => setPicked(k)} aria-current={k === i ? 'step' : undefined} className="flex flex-col items-center gap-1.5 text-center text-xs font-semibold">
          <span className={`grid h-11 w-11 place-items-center rounded-full ${done[k] ? 'bg-acc text-white' : k === i ? 'ring-2 ring-acc text-acc' : 'bg-black/5 text-neutral-500 dark:bg-white/10'}`}><Icon n={done[k] ? 'check' : icon} /></span>{label}</button>)}</div>
        <div><h3 className="text-lg font-bold">Step {i + 1}: {STEPS[i][1]}</h3><Note>{STEPS[i][2]}</Note></div>
        {i === 0 && <IdentityForm me={me} />}{i === 1 && <PinForm me={me} />}{i === 2 && <UsernameForm me={me} />}{i === 3 && <Banks me={me} />}
        {count === 4 ? <Btn tone="acc" onClick={onClose}>All done</Btn> : next >= 0 && <button onClick={() => setPicked(next)} className="text-sm font-semibold text-neutral-500">{done[i] ? 'Continue' : 'Skip for now'} →</button>}
      </>)}
    </Modal>
  );
}
