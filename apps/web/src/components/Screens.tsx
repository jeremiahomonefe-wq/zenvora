import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon, Logo } from './Icon';
import { Modal } from './ui';
import { ForgotPin } from '../pages/Pay';
import { errorText, get, logout, secure } from '../lib/api';

export const Splash = () => (
  <div className="grid min-h-screen place-items-center bg-black text-white"><div className="flex items-center gap-5 text-3xl font-extrabold"><Logo className="h-14 w-14 animate-pulse" />Zenvora</div></div>
);

// Original artwork: a globe with money orbiting it.
export const Art = () => (
  <svg viewBox="0 0 300 260" className="w-full max-w-xs" aria-hidden>
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2fd1b9" /><stop offset="1" stopColor="#0a4f45" /></linearGradient></defs>
    <circle cx="150" cy="130" r="82" fill="url(#g)" />
    <g fill="none" stroke="#fff" strokeOpacity=".25"><ellipse cx="150" cy="130" rx="38" ry="82" /><ellipse cx="150" cy="130" rx="82" ry="30" /><path d="M150 48v164" /></g>
    <ellipse cx="150" cy="130" rx="138" ry="46" fill="none" stroke="#fff" strokeOpacity=".35" strokeDasharray="3 8" transform="rotate(-18 150 130)" />
    {([[30, 168, '#f5a524', '₦'], [262, 80, '#f7931a', '₿'], [232, 196, '#26a17b', '₮'], [62, 56, '#2775ca', '$']] as const).map(([x, y, c, t]) => <g key={t}><circle cx={x} cy={y} r="22" fill={c} /><text x={x} y={y + 7} textAnchor="middle" fontSize="20" fontWeight="800" fill="#fff">{t}</text></g>)}
  </svg>
);

/** Shown when a saved session is reopened and the person has a PIN. */
export function PinLock({ onOpen }: { onOpen: () => void }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<{ email: string; username: string | null; pinSet: boolean }>('/api/me') });
  const [pin, setPin] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [forgot, setForgot] = useState(false);
  useEffect(() => { if (me.data && !me.data.pinSet) onOpen(); }, [me.data]);
  const submit = async (value: string) => {
    setBusy(true); setErr('');
    try { await secure('POST', '/api/security/pin/verify', { pin: value }, true); onOpen(); }
    catch (e) { setErr(errorText(e)); setPin(''); } finally { setBusy(false); }
  };
  const press = (k: string) => { if (!busy && !forgot) setPin((p) => (k === '<' ? p.slice(0, -1) : (p + k).slice(0, 6))); };
  useEffect(() => { const f = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) press(e.key); if (e.key === 'Backspace') press('<'); }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, [busy]);
  if (!me.data?.pinSet) return me.isError ? <div className="grid min-h-screen place-items-center bg-black p-6 text-center text-white"><div><p>{errorText(me.error)}</p><button className="mt-4 font-bold underline" onClick={() => me.refetch()}>Try again</button></div></div> : <Splash />;
  const key = 'grid h-20 w-20 place-items-center rounded-full border border-white/20 bg-white/10 text-3xl font-bold active:scale-95';
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-[#0b4a41] to-[#021411] px-6 py-10 text-white"><div className="mx-auto flex w-full max-w-sm flex-1 flex-col">
      <span className="grid h-20 w-20 place-items-center rounded-full bg-white/15 text-3xl font-extrabold uppercase">{(me.data.username ?? me.data.email)[0]}</span>
      <h1 className="mt-6 text-3xl font-extrabold">{me.data.username ?? 'Welcome back'},</h1>
      <p className="mt-1 text-white/70">Enter your PIN to open Zenvora. Not you? <button className="font-bold text-white" onClick={() => logout()}>Log out</button></p>
      <div role="status" aria-label={`${pin.length} digits entered`} className="mt-6 flex w-fit gap-4 rounded-2xl border border-white/30 bg-white/10 px-7 py-5">{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={`h-4 w-4 rounded-full ${i < pin.length ? 'bg-white' : 'bg-white/30'}`} />)}</div>
      <button className="mt-3 w-fit text-sm font-bold underline" onClick={() => setForgot(true)}>Forgot PIN?</button>
      {forgot && <Modal title="Reset your PIN" onClose={() => setForgot(false)}><ForgotPin onDone={() => { setForgot(false); setPin(''); setErr('PIN reset. Enter your new PIN.'); }} /></Modal>}
      <p role="alert" className="mt-3 min-h-5 text-sm text-red-300">{err}</p>
      <div className="mt-auto grid grid-cols-3 justify-items-center gap-4">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => <button key={k} className={key} onClick={() => press(k)}>{k}</button>)}
        <button className="text-sm font-bold" disabled={pin.length < 4 || busy} onClick={() => submit(pin)}>{busy ? '…' : pin.length >= 4 ? 'Unlock' : ''}</button>
        <button className={key} onClick={() => press('0')}>0</button>
        <button className={key} aria-label="Delete" onClick={() => press('<')}><Icon n="back" /></button>
      </div></div>
    </div>
  );
}

export function Fab({ go }: { go: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (<div className="fixed bottom-24 right-4 z-20 flex flex-col items-end gap-2 md:bottom-8">
    {open && ([['down', 'Add money', 'topup'], ['up', 'Withdraw', 'withdraw'], ['swap', 'Convert', 'trade:buy:USDT']] as const).map(([i, l, to]) => <button key={to} onClick={() => go(to)} className="flex items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-black shadow-lift"><Icon n={i} className="h-4 w-4" />{l}</button>)}
    <button aria-label="Quick actions" aria-expanded={open} onClick={() => setOpen(!open)} className="grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-[#14b39d] to-acc-deep text-white shadow-lift"><Icon n={open ? 'x' : 'plus'} className="h-7 w-7" /></button></div>);
}
