import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { startRegistration } from '@simplewebauthn/browser';
import { Icon } from './Icon';
import { Btn, Card, Err, Input, Note, Spin } from './ui';
import { errorText, get, post, secure } from '../lib/api';
import { lagos } from '../lib/format';

const phone = () => (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Computer');
const Ok = ({ show, children }: { show: boolean; children: string }) => (show ? <p role="status" className="text-sm font-semibold text-acc">{children}</p> : null);

export function ChangePassword() {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState('');
  const m = useMutation({ mutationFn: () => secure('POST', '/api/security/password', { current, newPassword: next }, true), onSuccess: () => { setCurrent(''); setNext(''); } });
  return (<Card className="flex flex-col gap-3"><Input label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
    <Input label="New password (10+ characters)" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
    <Note>Other devices will be signed out, and withdrawals pause for a short safety period.</Note><Err>{m.isError && errorText(m.error)}</Err><Ok show={m.isSuccess}>Password changed.</Ok>
    <Btn tone="acc" busy={m.isPending} disabled={current.length < 10 || next.length < 10} onClick={() => m.mutate()}>Change password</Btn></Card>);
}

export function Devices() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => get<{ sessions: { id: string; label: string | null; agent: string | null; seen: string; current: boolean }[] }>('/api/security/sessions') });
  const out = useMutation({ mutationFn: () => post('/api/security/sessions/sign-out-others', {}), onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }) });
  if (q.isPending) return <Spin />;
  return (<>{q.data?.sessions.map((s) => <Card key={s.id} className="flex items-center gap-3"><Icon n="lock" /><span className="min-w-0 flex-1"><b className="block truncate">{s.label ?? s.agent?.slice(0, 40) ?? 'Unknown device'}</b><small className="text-neutral-500">{s.current ? 'This device' : `Last active ${lagos(s.seen)}`}</small></span></Card>)}
    <Err>{(q.isError && errorText(q.error)) || (out.isError && errorText(out.error))}</Err>
    <Btn tone="soft" busy={out.isPending} disabled={(q.data?.sessions.length ?? 0) < 2} onClick={() => out.mutate()}>Sign out all other devices</Btn></>);
}

export function Passkeys() {
  const qc = useQueryClient(); const [password, setPassword] = useState('');
  const q = useQuery({ queryKey: ['passkeys'], queryFn: () => get<{ passkeys: { id: string; label: string | null; created_at: string }[] }>('/api/passkeys') });
  const reload = () => qc.invalidateQueries({ queryKey: ['passkeys'] });
  const add = useMutation({ mutationFn: async () => {
    const { options, challengeId } = await secure<{ options: any; challengeId: string }>('POST', '/api/passkeys/options', { password }, true);
    const response = await startRegistration({ optionsJSON: options }).catch(() => { throw Object.assign(new Error('passkey'), { detail: { message: 'Setup was cancelled, or this device does not support passkeys.' } }); });
    await post('/api/passkeys', { challengeId, response, label: phone() });
  }, onSuccess: () => { setPassword(''); reload(); } });
  const remove = useMutation({ mutationFn: (id: string) => post('/api/passkeys/remove', { id }), onSuccess: reload });
  return (<Card className="flex flex-col gap-3"><Note>Sign in with your fingerprint, face or screen lock. Your biometric stays on your phone.</Note>
    {q.data?.passkeys.map((k) => <div key={k.id} className="flex items-center justify-between rounded-2xl bg-black/5 p-3 dark:bg-white/10"><span><b>{k.label}</b><br /><small className="text-neutral-500">Added {lagos(k.created_at)}</small></span><button className="text-sm font-semibold text-red-600" onClick={() => remove.mutate(k.id)}>Remove</button></div>)}
    <Input label="Your password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
    <Err>{(add.isError && errorText(add.error)) || (remove.isError && errorText(remove.error))}</Err><Ok show={add.isSuccess}>Passkey added.</Ok>
    <Btn tone="acc" busy={add.isPending} disabled={password.length < 10} onClick={() => add.mutate()}>Add a passkey on this device</Btn></Card>);
}

export function PushToggle() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const key = useQuery({ queryKey: ['pushkey'], queryFn: () => get<{ key: string | null }>('/api/push/key'), enabled: supported });
  const on = useMutation({ mutationFn: async () => {
    const fail = (message: string) => Object.assign(new Error('push'), { detail: { message } });
    if ((await Notification.requestPermission()) !== 'granted') throw fail('Notifications are blocked. Allow them in your browser settings.');
    const reg = await navigator.serviceWorker.ready;
    const raw = atob(key.data!.key!.replace(/-/g, '+').replace(/_/g, '/'));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await post('/api/push/subscribe', sub.toJSON());
  } });
  if (!supported) return <Card><Note>To get push alerts on iPhone, first add Zenvora to your home screen, then open it from there.</Note></Card>;
  return (<Card className="flex flex-col gap-3"><Note>Get an alert on this device for money received, withdrawals and security changes.</Note>
    {key.data && !key.data.key && <Note>Push alerts are not switched on yet.</Note>}<Err>{on.isError && errorText(on.error)}</Err><Ok show={on.isSuccess}>Alerts are on for this device.</Ok>
    <Btn tone="acc" busy={on.isPending} disabled={!key.data?.key} onClick={() => on.mutate()}>Turn on alerts</Btn></Card>);
}
