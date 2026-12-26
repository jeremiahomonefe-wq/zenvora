import { useQuery } from '@tanstack/react-query';
import { Card, Note, Page, Spin } from '../components/ui';
import { get } from '../lib/api';
import { fmt } from '../lib/format';

type Asset = { code: string; name: string; decimals: number; tradable: boolean; receivable: boolean; sendable: boolean };
const COLOR: Record<string, string> = { USDT: '#3a9490', USDC: '#2775ca', BTC: '#e8803a' };
const SYMBOL: Record<string, string> = { USDT: '₮', USDC: '$', BTC: '₿' };

// Every coin an admin has switched on, with what you can do with it. Nothing here is hard-coded: switch a coin on in Admin and it appears.
export default function Markets({ go }: { go: (v: string) => void }) {
  const assets = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: Asset[] }>('/api/assets') });
  const prices = useQuery({ queryKey: ['prices'], queryFn: () => get<{ prices: { asset: string; priceKobo: string; stale: boolean }[] }>('/api/prices'), refetchInterval: 60000 });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => get<{ balances: { asset: string; availableMinor: string }[] }>('/api/wallet') });
  const Btn = ({ label, to, tone }: { label: string; to: string; tone?: boolean }) => <button onClick={() => go(to)} className={`h-10 flex-1 rounded-full text-sm font-semibold ${tone ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-black/5 dark:bg-white/10'}`}>{label}</button>;
  return (
    <Page title="Crypto" onBack={() => go('home')}>
      {assets.isPending ? <Spin /> : !assets.data?.assets.length ? <Card><b>No coins are available yet.</b><Note>Coins appear here as soon as they are switched on.</Note></Card> : assets.data.assets.map((a) => {
        const p = prices.data?.prices.find((x) => x.asset === a.code), bal = wallet.data?.balances.find((b) => b.asset === a.code)?.availableMinor ?? '0';
        return (
          <Card key={a.code} className="flex flex-col gap-3">
            <div className="flex items-center gap-3"><span className="grid h-12 w-12 flex-none place-items-center rounded-full font-bold text-white" style={{ background: COLOR[a.code] ?? '#555' }}>{SYMBOL[a.code] ?? a.code.slice(0, 1)}</span>
              <span className="min-w-0 flex-1"><b className="block">{a.name}</b><small className="text-neutral-500">{a.code}</small></span>
              <span className="text-right"><b className="block">{p ? fmt(p.priceKobo, 'NGN') : '—'}</b><small className="text-neutral-500">You hold {fmt(bal, a.code)}</small></span></div>
            <div className="flex gap-2">{a.tradable && <><Btn label="Buy" to={`trade:buy:${a.code}`} tone /><Btn label="Sell" to={`trade:sell:${a.code}`} /></>}{a.receivable && <Btn label="Receive" to={`receive:${a.code}`} />}{a.sendable && <Btn label="Send" to={`send:${a.code}`} />}</div>
            {!a.receivable && !a.sendable && <Note>Buy, sell and hold in your wallet. Sending and receiving on-chain is coming soon.</Note>}
          </Card>
        );
      })}
      <Note>More coins are added as they are confirmed with our provider.</Note>
    </Page>
  );
}
