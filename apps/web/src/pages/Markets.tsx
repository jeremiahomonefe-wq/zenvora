import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { Card, Coin, Empty, Err, Hero, Page, Spin } from '../components/ui';
import { errorText, get } from '../lib/api';
import { fmt } from '../lib/format';

type Asset = { code: string; name: string; decimals: number; tradable: boolean; receivable: boolean; sendable: boolean };

// Every coin an admin has switched on, with what you can do with it.
export default function Markets({ go }: { go: (v: string) => void }) {
  const assets = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: Asset[] }>('/api/assets') });
  const prices = useQuery({ queryKey: ['prices'], queryFn: () => get<{ prices: { asset: string; priceKobo: string; stale: boolean }[] }>('/api/prices'), refetchInterval: 60000 });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => get<{ balances: { asset: string; availableMinor: string; decimals?: number }[] }>('/api/wallet') });
  const held = (code: string) => wallet.data?.balances.find((b) => b.asset === code)?.availableMinor ?? '0';
  const price = (code: string) => prices.data?.prices.find((x) => x.asset === code);
  // Never show a total that silently leaves out a coin the person holds.
  const unpriced = (assets.data?.assets ?? []).some((a) => held(a.code) !== '0' && !price(a.code));
  let total = 0n;
  for (const a of assets.data?.assets ?? []) { const p = price(a.code); if (p) total += (BigInt(held(a.code)) * BigInt(p.priceKobo)) / 10n ** BigInt(a.decimals); }
  return (
    <Page title="Crypto" onBack={() => go('home')}>
      <Hero><p className="text-white/70">Estimated crypto value</p><p className="text-4xl font-bold tracking-tight">{prices.data && wallet.data && assets.data && !unpriced ? fmt(total, 'NGN') : '—'}</p></Hero>
      {assets.isPending ? <Spin /> : assets.isError ? <Err>{errorText(assets.error)}</Err> : !assets.data.assets.length ? <Empty icon="swap" title="No coins yet">Coins appear here as soon as they are switched on.</Empty> : assets.data.assets.map((a) => {
        const p = price(a.code);
        const actions: [string, string, string][] = [...(a.tradable ? [['plus', 'Buy', `trade:buy:${a.code}`], ['swap', 'Sell', `trade:sell:${a.code}`]] : []), ...(a.receivable ? [['down', 'Receive', `receive:${a.code}`]] : []), ...(a.sendable ? [['up', 'Send', `send:${a.code}`]] : [])] as [string, string, string][];
        return (
          <Card key={a.code} className="flex flex-col gap-4">
            <div className="flex items-center gap-3"><Coin code={a.code} /><span className="min-w-0 flex-1"><b className="block">{a.name}</b><small className="text-neutral-500">{p ? `${fmt(p.priceKobo, 'NGN')}${p.stale ? ' · delayed' : ''}` : 'Price unavailable'}</small></span><span className="text-right"><b className="block">{fmt(held(a.code), a.code)}</b><small className="text-neutral-500">You hold</small></span></div>
            <div className="grid auto-cols-fr grid-flow-col gap-2">{actions.map(([icon, label, to]) => <button key={to} onClick={() => go(to)} className="flex flex-col items-center gap-1.5 rounded-2xl bg-black/[.04] py-3 text-xs font-semibold dark:bg-white/5"><Icon n={icon} className="h-5 w-5 text-acc" />{label}</button>)}</div>
          </Card>
        );
      })}
    </Page>
  );
}
