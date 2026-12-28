import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { Item, Panel, Round } from '../components/kit';
import { Coin, Empty, Err, Modal, Note, Page, Row, Spin } from '../components/ui';
import { errorText, get } from '../lib/api';
import { fmt } from '../lib/format';
import { SetupModal, useMe } from '../components/Setup';
import { TxRow, type Tx } from './Activity';

type Asset = { code: string; name: string; decimals: number; tradable: boolean; receivable: boolean; sendable: boolean };
function useCrypto() {
  const assets = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: Asset[] }>('/api/assets') });
  const prices = useQuery({ queryKey: ['prices'], queryFn: () => get<{ prices: { asset: string; priceKobo: string; stale: boolean }[] }>('/api/prices'), refetchInterval: 60000 });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => get<{ balances: { asset: string; availableMinor: string }[] }>('/api/wallet') });
  const held = (c: string) => wallet.data?.balances.find((b) => b.asset === c)?.availableMinor ?? '0';
  const price = (c: string) => prices.data?.prices.find((x) => x.asset === c);
  const worth = (a: Asset) => { const p = price(a.code); return p ? (BigInt(held(a.code)) * BigInt(p.priceKobo)) / 10n ** BigInt(a.decimals) : null; };
  return { assets, held, price, worth };
}

function Spark({ asset }: { asset: string }) {
  const q = useQuery({ queryKey: ['history', asset], queryFn: () => get<{ points: { at: string; p: string }[] }>(`/api/price-history/${asset}`), staleTime: 300_000 });
  const v = q.data?.points.map((x) => Number(x.p)) ?? [];
  if (v.length < 3) return <Note>The price chart appears as price history builds up.</Note>;
  const lo = Math.min(...v), span = Math.max(...v) - lo || 1, change = ((v[v.length - 1] - v[0]) / v[0]) * 100;
  return (<div className={change >= 0 ? 'text-emerald-600' : 'text-red-600'}>
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-20 w-full" role="img" aria-label={`${asset} price, ${change.toFixed(2)} percent over up to 7 days`}><polyline fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" points={v.map((n, i) => `${(i / (v.length - 1)) * 100},${28 - ((n - lo) / span) * 26}`).join(' ')} /></svg>
    <p className="text-xs font-semibold">{change >= 0 ? '+' : ''}{change.toFixed(2)}% · up to 7 days</p></div>);
}

export default function Markets({ go }: { go: (v: string) => void }) {
  const me = useMe(); const [setup, setSetup] = useState(false);
  const { assets, held, price, worth } = useCrypto(); const [search, setSearch] = useState(''); const [copied, setCopied] = useState('');
  const addrs = useQuery({ queryKey: ['mydeps'], queryFn: () => get<{ addresses: { chain: string; address: string }[] }>('/api/deposit-addresses') });
  const nets = useQuery({ queryKey: ['allnets', assets.data?.assets.map((a) => a.code)], enabled: !!assets.data, queryFn: async () =>
    Object.fromEntries(await Promise.all(assets.data!.assets.filter((a) => a.receivable).map(async (a) => [a.code, (await get<{ networks: { id: string }[] }>(`/api/crypto/networks?asset=${a.code}`)).networks.map((n) => n.id)]))) as Record<string, string[]> });
  const addressOf = (c: string) => addrs.data?.addresses.find((a) => a.chain.endsWith('/' + c))?.address;
  const all = assets.data?.assets ?? [];
  const list = all.filter((a) => `${a.code} ${a.name}`.toLowerCase().includes(search.toLowerCase()));
  const unpriced = all.some((a) => held(a.code) !== '0' && !price(a.code));
  const total = all.reduce((n, a) => n + (worth(a) ?? 0n), 0n);
  return (
    <Page title="Wallets" onBack={() => go('home')}>
      <div className="text-center"><p className="text-sm text-neutral-500">Total crypto value</p><p className="text-4xl font-bold tracking-tight">{assets.data && !unpriced ? fmt(total, 'NGN') : '—'}</p></div>
      {me.data && me.data.kycStatus !== 'verified' && <Item tint icon="shield" title="Verify your identity to use crypto" sub="Then receive, buy, sell and convert" onClick={() => setSetup(true)} />}
      {setup && <SetupModal onClose={() => setSetup(false)} />}
      <input aria-label="Search wallets" placeholder="Search wallets" value={search} onChange={(e) => setSearch(e.target.value)} className="h-12 rounded-2xl bg-black/5 px-4 outline-none focus-visible:ring-2 focus-visible:ring-acc dark:bg-white/10" />
      <div className="flex gap-3 overflow-x-auto pb-1">{all.map((a) => <button key={a.code} aria-label={a.name} onClick={() => go('coin:' + a.code)} className="relative flex-none"><Coin code={a.code} />{held(a.code) !== '0' && <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-emerald-500 text-white"><Icon n="check" className="h-2.5 w-2.5" /></span>}</button>)}</div>
      {assets.isPending ? <Spin /> : assets.isError ? <Err>{errorText(assets.error)}</Err> : !list.length ? <Empty icon="swap" title="No coins found">Coins appear here once they are switched on.</Empty> :
        <Panel className="!py-1"><div className="divide-y divide-black/5 dark:divide-white/10">{list.map((a) => { const addr = addressOf(a.code), p = price(a.code); return (
          <div key={a.code} className="flex items-center gap-3 py-3">
            <button onClick={() => go('coin:' + a.code)} className="flex min-w-0 flex-1 items-center gap-3 text-left"><Coin code={a.code} />
              <span className="min-w-0"><b className="block">{a.code}</b><span className="block text-sm">{fmt(held(a.code), a.code)}</span><small className="block truncate text-neutral-500">{addr ? `${addr.slice(0, 8)}…${addr.slice(-6)}` : p ? fmt(p.priceKobo, 'NGN') : a.name}</small></span></button>
            {a.receivable && <button aria-label={`Show ${a.code} QR code`} onClick={() => go('receive:' + a.code)} className="grid h-10 w-10 place-items-center text-neutral-500"><Icon n="qr" /></button>}
            {addr && <button aria-label={`Copy ${a.code} address`} onClick={() => navigator.clipboard?.writeText(addr).then(() => { setCopied(a.code); setTimeout(() => setCopied(''), 1500); })} className="grid h-10 w-10 place-items-center text-neutral-500"><Icon n={copied === a.code ? 'check' : 'copy'} /></button>}
          </div>); })}</div></Panel>}
    </Page>
  );
}

export function CoinPage({ code, go }: { code: string; go: (v: string) => void }) {
  const { assets, held, price, worth } = useCrypto(); const [dir, setDir] = useState<'all' | 'in' | 'out'>('all'); const [more, setMore] = useState(false);
  const stats = useQuery({ queryKey: ['stats', code], queryFn: () => get<{ received: string; sent: string }>(`/api/asset-stats/${code}`) });
  const tx = useQuery({ queryKey: ['tx', 'coin', code], queryFn: () => get<{ items: Tx[] }>(`/api/transactions?asset=${code}&limit=30`) });
  const a = assets.data?.assets.find((x) => x.code === code);
  if (assets.isPending) return <Spin />;
  if (!a) return <Page title={code} onBack={() => go('markets')}><Empty icon="swap" title="This coin is not available" /></Page>;
  const incoming = (t: Tx) => t.type === 'crypto_deposit' || t.type === 'buy' || t.direction === 'credit';
  const rows = tx.data?.items.filter((t) => dir === 'all' || incoming(t) === (dir === 'in')) ?? [];
  const value = worth(a);
  return (
    <Page title={code} onBack={() => go('markets')}>
      <div className="flex flex-col items-center gap-2 text-center"><Coin code={code} size="h-20 w-20 text-4xl" /><p className="text-4xl font-bold">{fmt(held(code), code)}</p><p className="text-neutral-500">≈ {value === null ? '—' : fmt(value, 'NGN')}</p></div>
      <div className="flex justify-center gap-5">
        {a.sendable && <Round icon="up" label="Send" onClick={() => go('send:' + code)} />}
        {a.tradable && <Round icon="plus" label="Buy / Sell" active onClick={() => setMore(true)} />}
        {a.receivable && <Round icon="down" label="Receive" onClick={() => go('receive:' + code)} />}
        {a.tradable && <Round icon="swap" label="Convert" onClick={() => go(`trade:sell:${code}`)} />}
      </div>
      <Panel className="flex flex-col gap-3 text-sm"><Row k={`1 ${code}`} v={price(code) ? fmt(price(code)!.priceKobo, 'NGN') : 'Unavailable'} /><Row k="Total received" v={fmt(stats.data?.received ?? '0', code)} /><Row k="Total sent" v={fmt(stats.data?.sent ?? '0', code)} /><Spark asset={code} /></Panel>
      <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Transactions</h2><div className="flex gap-1">{(['all', 'in', 'out'] as const).map((d) => <button key={d} aria-pressed={dir === d} onClick={() => setDir(d)} className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${dir === d ? 'bg-acc/15 text-acc' : 'text-neutral-500'}`}>{d}</button>)}</div></div>
      <Panel className="!py-1">{tx.isPending ? <Spin /> : !rows.length ? <Note>No transactions yet.</Note> : <div className="divide-y divide-black/5 dark:divide-white/10">{rows.map((t) => <TxRow key={t.reference} t={t} onClick={() => go('order:' + t.reference)} />)}</div>}</Panel>
      {more && <Modal title={`${code} and Naira`} onClose={() => setMore(false)}><Item icon="down" title="Withdraw to NGN" sub={`Sell ${code} into your Naira balance`} onClick={() => go(`trade:sell:${code}`)} /><Item icon="up" title="Fund with NGN" sub={`Buy ${code} with your Naira balance`} onClick={() => go(`trade:buy:${code}`)} /></Modal>}
    </Page>
  );
}
