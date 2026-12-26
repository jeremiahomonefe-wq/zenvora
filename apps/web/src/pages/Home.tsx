import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { SetupModal, STEPS, useSetup } from '../components/Setup';
import { Card, Eye, Note } from '../components/ui';
import { errorText, get } from '../lib/api';
import { fmt, lagos } from '../lib/format';
import { Recent } from './Activity';

type Wallet = { balances: { asset: string; availableMinor: string; pendingMinor: string; reservedMinor: string }[] };

export default function Home({ go }: { go: (v: string) => void }) {
  const { me, done, count, ready } = useSetup();
  const w = useQuery({ queryKey: ['wallet'], queryFn: () => get<Wallet>('/api/wallet'), refetchInterval: 15000 });
  const [setup, setSetup] = useState(false); const [show, setShow] = useState(true);
  const bal = (a: string, k: 'availableMinor' | 'reservedMinor' = 'availableMinor') => w.data?.balances.find((b) => b.asset === a)?.[k] ?? '0';
  const money = (m: string, a: string) => (show ? fmt(m, a) : '••••••');
  const next = STEPS[done.indexOf(false)];
  const restricted = me?.payoutRestrictedUntil && new Date(me.payoutRestrictedUntil) > new Date();
  return (
    <div className="mx-auto w-full max-w-xl pt-14 md:max-w-4xl md:pt-0">
      <p className="mb-4 text-2xl font-bold tracking-tight">Hi{me?.username ? `, ${me.username}` : ' there'}</p>
      <div className="grid gap-6 md:grid-cols-[1.3fr_1fr]">
        <section className="flex min-w-0 flex-col gap-4">
          {ready && next && <button onClick={() => setSetup(true)} className="card flex items-center gap-3 !border-acc/30 !bg-acc/10 text-left">
            <span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-acc text-white"><Icon n={next[3]} /></span>
            <span className="min-w-0 flex-1"><b className="block">{done[0] ? `Next: ${next[1]}` : 'Verify your identity'}</b><small className="text-neutral-500">{count} of {STEPS.length} steps done</small>
              <span className="mt-2 flex gap-1">{done.map((d, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${d ? 'bg-acc' : 'bg-black/10 dark:bg-white/15'}`} />)}</span></span>
            <Icon n="chevron" className="h-5 w-5 text-acc" /></button>}
          <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0f5e53] via-[#0a2f2a] to-[#050807] p-6 text-white shadow-lift">
            <div className="absolute -bottom-20 -right-14 h-56 w-56 rounded-full border border-white/10 shadow-[0_0_0_36px_rgb(255_255_255/.03),0_0_0_72px_rgb(255_255_255/.02)]" />
            <div className="relative flex items-center justify-between"><p className="text-white/70">Naira balance</p><span className="[&_button]:text-white/80"><Eye show={show} onClick={() => setShow(!show)} /></span></div>
            <p className="relative text-4xl font-bold tracking-tight md:text-5xl">{w.data ? money(bal('NGN'), 'NGN') : w.isError ? '—' : 'Loading…'}</p>
            {w.isError && <p className="mt-2 text-sm text-red-200">{errorText(w.error)}</p>}
            <div className="relative mt-4 flex flex-wrap gap-2 text-sm">{(w.data?.balances ?? []).filter((b) => b.asset !== 'NGN' && b.availableMinor !== '0').map((b) => <span key={b.asset} className="rounded-full bg-white/10 px-3 py-1">{money(b.availableMinor, b.asset)}</span>)}
              {bal('NGN', 'reservedMinor') !== '0' && <span className="rounded-full bg-white/10 px-3 py-1">On hold {money(bal('NGN', 'reservedMinor'), 'NGN')}</span>}</div>
          </div>
          <div className="grid grid-cols-4 gap-2">{([['plus', 'Add money', 'topup'], ['bank', 'To bank', 'withdraw'], ['swap', 'Convert', 'trade:buy:USDT'], ['wallet', 'Wallets', 'markets']] as const).map(([icon, label, to]) =>
            <button key={to} onClick={() => go(to)} className="card flex flex-col items-center gap-2 !p-3 text-xs font-semibold"><span className="grid h-11 w-11 place-items-center rounded-full bg-acc/10 text-acc"><Icon n={icon} /></span>{label}</button>)}</div>
          {restricted && <Card><Note>Withdrawals are paused until <b>{lagos(me!.payoutRestrictedUntil!)}</b> after your recent security change.</Note></Card>}
        </section>
        <section className="flex min-w-0 flex-col gap-2"><div className="flex items-baseline justify-between"><h2 className="text-lg font-bold">Recent activity</h2><button onClick={() => go('history')} className="text-sm font-semibold text-acc">View all</button></div><Card className="!py-2"><Recent go={go} /></Card></section>
      </div>
      {setup && <SetupModal onClose={() => setSetup(false)} />}
    </div>
  );
}
