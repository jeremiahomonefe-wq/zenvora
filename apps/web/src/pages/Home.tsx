import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { Card, Note, Spin } from '../components/ui';
import { get } from '../lib/api';
import { fmt, lagos } from '../lib/format';
import { Recent } from './Activity';

type Me = { email: string; username: string | null; level: number; kycStatus: string; payoutRestrictedUntil: string | null };
type Wallet = { balances: { asset: string; availableMinor: string; pendingMinor: string; reservedMinor: string }[] };

export default function Home({ go }: { go: (v: string) => void }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/api/me') });
  const w = useQuery({ queryKey: ['wallet'], queryFn: () => get<Wallet>('/api/wallet'), refetchInterval: 15000 });
  const bal = (a: string, k: 'availableMinor' | 'reservedMinor' = 'availableMinor') => w.data?.balances.find((b) => b.asset === a)?.[k] ?? '0';
  const restricted = me.data?.payoutRestrictedUntil && new Date(me.data.payoutRestrictedUntil) > new Date();
  const Action = ({ icon, label, to }: { icon: 'plus' | 'swap' | 'up' | 'down' | 'wallet' | 'bank'; label: string; to: string }) => (
    <button onClick={() => go(to)} className="flex flex-col items-center gap-2 text-sm font-semibold"><span className="grid h-14 w-14 place-items-center rounded-[1.25rem] border border-black/10 bg-black/[.04] dark:border-white/10 dark:bg-panel"><Icon n={icon} /></span>{label}</button>
  );
  return (
    <div className="mx-auto w-full max-w-xl pt-14 md:max-w-3xl md:pt-0">
      <div className="grid gap-6 md:grid-cols-[1.3fr_1fr]">
        <section className="flex flex-col gap-4">
          <div className="relative overflow-hidden rounded-[1.75rem] border border-white/10 bg-gradient-to-br from-[#1d2726] to-[#060808] p-6 text-white shadow-lift">
            <div className="absolute -bottom-20 -right-14 h-56 w-56 rounded-full border border-white/10 shadow-[0_0_0_36px_rgb(255_255_255/.03),0_0_0_72px_rgb(255_255_255/.02)]" />
            <p className="text-white/60">Hi{me.data?.username ? `, ${me.data.username}` : ''} · Naira balance</p>
            {w.isPending ? <p className="mt-2 text-white/50">Loading…</p> : <p className="mt-1 text-4xl font-bold tracking-tight md:text-5xl">{fmt(bal('NGN'), 'NGN')}</p>}
            <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">{(w.data?.balances ?? []).filter((b) => b.asset !== 'NGN' && b.availableMinor !== '0').map((b) => <div key={b.asset}><p className="text-white/55">{b.asset}</p><b>{fmt(b.availableMinor, b.asset)}</b></div>)}
              {bal('NGN', 'reservedMinor') !== '0' && <div><p className="text-white/55">On hold</p><b>{fmt(bal('NGN', 'reservedMinor'), 'NGN')}</b></div>}</div>
          </div>
          <div className="grid grid-cols-4 gap-1"><Action icon="plus" label="Top up" to="topup" /><Action icon="swap" label="Crypto" to="markets" /><Action icon="bank" label="Withdraw" to="withdraw" /><Action icon="wallet" label="Activity" to="history" /></div>
          {me.data && me.data.kycStatus !== 'verified' && <button onClick={() => go('settings')} className="card text-left"><b>Verify your identity</b><Note>Needed before you can add a bank account and withdraw.</Note></button>}
          {restricted && <Card><Note>Withdrawals are paused until <b>{lagos(me.data!.payoutRestrictedUntil!)}</b> after your recent security change.</Note></Card>}
        </section>
        <section className="flex flex-col gap-2"><div className="flex items-baseline justify-between"><h2 className="text-lg font-bold">Activity</h2><button onClick={() => go('history')} className="text-sm font-semibold">View all</button></div><Card><Recent go={go} /></Card></section>
      </div>
      {me.isPending && <Spin />}
    </div>
  );
}
