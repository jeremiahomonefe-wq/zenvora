import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { SetupModal, STEPS, useSetup } from '../components/Setup';
import { Card, Coin, Eye, Note } from '../components/ui';
import { errorText, get } from '../lib/api';
import { fmt, lagos } from '../lib/format';
import { Recent } from './Activity';

type Wallet = { balances: { asset: string; availableMinor: string; reservedMinor: string }[] };
const TAKES = ['Takes 1 minute', 'Takes 30 seconds', 'Takes 10 seconds', 'Takes 30 seconds'];

export default function Home({ go }: { go: (v: string) => void }) {
  const { me, done, count, ready } = useSetup();
  const w = useQuery({ queryKey: ['wallet'], queryFn: () => get<Wallet>('/api/wallet'), refetchInterval: 15000 });
  const [setup, setSetup] = useState(false); const [show, setShow] = useState(true);
  const ngn = w.data?.balances.find((b) => b.asset === 'NGN');
  const [whole, dec] = fmt(ngn?.availableMinor ?? '0', 'NGN').split('.');
  const coins = w.data?.balances.filter((b) => b.asset !== 'NGN' && b.availableMinor !== '0') ?? [];
  const restricted = me?.payoutRestrictedUntil && new Date(me.payoutRestrictedUntil) > new Date();
  return (
    <div className="mx-auto w-full max-w-xl">
      <div className="-mx-4 -mt-5 bg-gradient-to-b from-[#0d5248] to-[#06231f] px-5 pb-14 pt-5 text-white md:mx-0 md:mt-0 md:rounded-[2rem]">
        <button onClick={() => go('settings')} className="flex items-center gap-3 text-left"><span className="grid h-12 w-12 place-items-center rounded-full bg-white/15 text-lg font-bold uppercase">{(me?.username ?? me?.email ?? 'z')[0]}</span><span><b className="block text-xl font-extrabold">Hello {me?.username ?? 'there'}</b><small className="text-white/60">Good to see you</small></span></button>
        <div className="mt-8 flex flex-col items-center gap-2"><span className="rounded-full bg-black/25 px-4 py-1.5 text-xs font-semibold text-white/80">Naira balance</span>
          <div className="flex items-center gap-1"><p className="text-5xl font-extrabold tracking-tight">{!w.data ? (w.isError ? '—' : '…') : show ? <>{whole}<span className="text-2xl text-white/60">.{dec}</span></> : '••••••'}</p><Eye show={show} onClick={() => setShow(!show)} /></div>
          {w.isError && <p className="text-sm text-red-200">{errorText(w.error)}</p>}
          {ngn && ngn.reservedMinor !== '0' && <p className="text-sm text-white/60">On hold {fmt(ngn.reservedMinor, 'NGN')}</p>}
          <div className="mt-3 flex gap-3"><button onClick={() => go('topup')} className="rounded-full bg-[#f5a524] px-7 py-3 font-bold text-black shadow-lift">Add money</button><button onClick={() => go('withdraw')} className="rounded-full bg-white px-7 py-3 font-bold text-[#06231f]">Withdraw</button></div></div>
      </div>
      <div className="relative -mx-4 -mt-7 flex flex-col gap-6 rounded-t-[2rem] bg-paper px-4 pt-6 dark:bg-night md:mx-0">
        <div className="grid grid-cols-4 gap-2">{([['swap', 'Convert', 'trade:buy:USDT'], ['wallet', 'Wallets', 'markets'], ['list', 'Activity', 'history'], ['plus', 'Rewards', 'rewards']] as const).map(([icon, label, to]) =>
          <button key={to} onClick={() => go(to)} className="flex flex-col items-center gap-2 text-xs font-semibold"><span className="grid h-14 w-14 place-items-center rounded-2xl border border-black/5 bg-white text-acc dark:border-white/10 dark:bg-panel"><Icon n={icon} className="h-6 w-6" /></span>{label}</button>)}</div>
        {ready && count < STEPS.length && <Card className="!p-0">
          <div className="p-5 pb-3"><div className="flex items-center justify-between"><div><b className="text-lg font-extrabold">{done[0] ? 'Finish setting up' : 'Verify your identity'}</b><small className="block text-neutral-500">{count} of {STEPS.length} done</small></div><button onClick={() => setSetup(true)} className="rounded-full bg-black/5 px-5 py-2.5 text-sm font-semibold dark:bg-white/10">Continue</button></div>
            <span className="mt-3 block h-2.5 rounded-full bg-black/10 dark:bg-white/10"><span className="block h-2.5 rounded-full bg-emerald-500" style={{ width: `${(count / STEPS.length) * 100}%` }} /></span></div>
          {STEPS.map(([id, label, , icon], i) => !done[i] && <button key={id} onClick={() => setSetup(true)} className="flex w-full items-center gap-3 border-t border-black/5 px-5 py-4 text-left dark:border-white/10"><span className="grid h-12 w-12 place-items-center rounded-full bg-acc/15 text-acc"><Icon n={icon} /></span><span className="flex-1"><b className="block">{label}</b><small className="text-neutral-500">{TAKES[i]}</small></span><Icon n="chevron" className="h-4 w-4 text-neutral-400" /></button>)}
        </Card>}
        {restricted && <Card><Note>Withdrawals are paused until <b>{lagos(me!.payoutRestrictedUntil!)}</b> after your recent security change.</Note></Card>}
        {!!coins.length && <div className="flex gap-3 overflow-x-auto">{coins.map((b) => <button key={b.asset} onClick={() => go('coin:' + b.asset)} className="card flex flex-none items-center gap-3 !p-3"><Coin code={b.asset} size="h-9 w-9 text-base" /><b className="text-sm">{show ? fmt(b.availableMinor, b.asset) : '••••'}</b></button>)}</div>}
        <section><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-extrabold text-neutral-500">Recent activity</h2><button onClick={() => go('history')} className="flex items-center gap-2 rounded-full bg-black/5 px-4 py-2 text-sm font-semibold dark:bg-white/10">View all<Icon n="chevron" className="h-3 w-3" /></button></div><Card className="!py-1"><Recent go={go} /></Card></section>
      </div>
      {setup && <SetupModal onClose={() => setSetup(false)} />}
    </div>
  );
}
