import { shareReceipt } from '../lib/receipt';
import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Card, Page, Spin, Btn, Note } from '../components/ui';
import { Icon } from '../components/Icon';
import { get, errorText } from '../lib/api';
import { fmt, lagos } from '../lib/format';

export type Tx = { reference: string; type: string; status: string; asset: string; amountKobo: string; createdAt: string; bank?: string; last4?: string };
const LABEL: Record<string, string> = { deposit: 'Top up', withdrawal: 'Bank withdrawal', buy: 'Bought crypto', sell: 'Sold crypto', crypto_deposit: 'Crypto received', crypto_withdrawal: 'Crypto sent', reward: 'Reward' };
const STATUS: Record<string, string> = { INITIATED: 'Started', PENDING: 'Pending', PROCESSING: 'Processing', UNKNOWN: 'Confirming', SUCCESSFUL: 'Completed', FAILED: 'Failed', CANCELLED: 'Cancelled', EXPIRED: 'Expired', REVERSED: 'Reversed', REQUIRES_REVIEW: 'Under review' };
const inflow = (t: string) => ['deposit', 'crypto_deposit', 'reward'].includes(t);
export const TxRow = ({ t, onClick }: { t: Tx; onClick: () => void }) => (
  <button onClick={onClick} className="flex w-full items-center gap-3 py-3 text-left">
    <span className={`grid h-11 w-11 flex-none place-items-center rounded-full ${inflow(t.type) ? 'bg-emerald-500/15 text-emerald-600' : 'bg-black/5 dark:bg-white/10'}`}><Icon n={inflow(t.type) ? 'down' : 'up'} /></span>
    <span className="min-w-0 flex-1"><b className="block">{LABEL[t.type] ?? t.type}</b><small className="text-neutral-500">{STATUS[t.status] ?? t.status} · {lagos(t.createdAt)}</small></span>
    <b className={t.status === 'FAILED' ? 'line-through opacity-50' : ''}>{fmt(t.amountKobo, t.asset)}</b>
  </button>
);

export function Recent({ go }: { go: (v: string) => void }) {
  const q = useQuery({ queryKey: ['tx', 'recent'], queryFn: () => get<{ items: Tx[] }>('/api/transactions?limit=5') });
  if (q.isPending) return <Spin />;
  if (!q.data?.items.length) return <Note>No activity yet. Top up to get started.</Note>;
  return <div className="divide-y divide-black/10 dark:divide-white/10">{q.data.items.map((t) => <TxRow key={t.reference} t={t} onClick={() => go('order:' + t.reference)} />)}</div>;
}

export function History({ go }: { go: (v: string) => void }) {
  const [type, setType] = useState(''); const [status, setStatus] = useState('');
  const q = useInfiniteQuery({ queryKey: ['tx', 'all', type, status], initialPageParam: '', getNextPageParam: (p: { nextCursor: string | null }) => p.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => get<{ items: Tx[]; nextCursor: string | null }>(`/api/transactions?limit=20${type ? `&type=${type}` : ''}${status ? `&status=${status}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`) });
  const days = new Map<string, Tx[]>();
  for (const t of q.data?.pages.flatMap((p) => p.items) ?? []) { const d = new Date(t.createdAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' }); days.set(d, [...(days.get(d) ?? []), t]); }
  const Chips = ({ value, set, options }: { value: string; set: (v: string) => void; options: [string, string][] }) => <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{[['', 'All'], ...options].map(([k, v]) => <button key={k} onClick={() => set(k)} aria-pressed={value === k} className={`h-9 flex-none rounded-full px-4 text-sm font-semibold ${value === k ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-black/5 dark:bg-white/10'}`}>{v}</button>)}</div>;
  return (
    <Page title="Activity" onBack={() => go('home')}>
      <Chips value={type} set={setType} options={Object.entries(LABEL)} />
      <Chips value={status} set={setStatus} options={['PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED', 'REQUIRES_REVIEW'].map((s) => [s, STATUS[s]])} />
      {q.isPending ? <Spin /> : q.isError ? <Card><Note>{errorText(q.error)}</Note></Card> : !days.size ? <Card className="text-center"><b>No transactions</b><Note>Nothing matches yet.</Note></Card> :
        [...days].map(([day, items]) => <section key={day}><p className="mb-2 text-sm font-semibold text-neutral-500">{day}</p><Card className="!py-1"><div className="divide-y divide-black/5 dark:divide-white/10">{items.map((t) => <TxRow key={t.reference} t={t} onClick={() => go('order:' + t.reference)} />)}</div></Card></section>)}
      {q.hasNextPage && <Btn tone="soft" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Btn>}
    </Page>
  );
}

const COPY: Record<string, string> = { PENDING: 'We’re processing this.', PROCESSING: 'We’re processing this.', UNKNOWN: 'We’re confirming the final result with our partner. Your money is safe.', INITIATED: 'Waiting for payment.', SUCCESSFUL: 'All done.', FAILED: 'This did not go through. Any money held has been returned.', REQUIRES_REVIEW: 'Our team is reviewing this. Your money is safe.', EXPIRED: 'This request expired.', CANCELLED: 'Cancelled.', REVERSED: 'Reversed.' };
export function Order({ reference, go, fresh }: { reference: string; go: (v: string) => void; fresh?: boolean }) {
  const q = useQuery({ queryKey: ['tx', reference], queryFn: () => get<Tx & { feeKobo: string; timeline: { status: string; at: string }[] }>(`/api/transactions/${reference}`), refetchInterval: (s) => (['SUCCESSFUL', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED'].includes(s.state.data?.status ?? '') ? false : 4000) });
  if (q.isPending) return <Spin />;
  if (q.isError || !q.data) return <Page title="Your order" onBack={() => go('home')}><Card>{q.error ? errorText(q.error) : 'We couldn’t find that order.'}</Card></Page>;
  const t = q.data, done = ['SUCCESSFUL', 'FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED'].includes(t.status);
  return (
    <Page title={fresh ? (t.status === 'SUCCESSFUL' ? 'All done 🎉' : done ? 'Not completed' : 'Request received') : 'Your order'} onBack={() => go('home')}>
      <Card className="flex flex-col items-center gap-1 text-center"><span className={`mb-2 grid h-14 w-14 place-items-center rounded-full ${t.status === 'SUCCESSFUL' ? 'bg-emerald-500/15 text-emerald-600' : ['FAILED', 'EXPIRED', 'CANCELLED'].includes(t.status) ? 'bg-red-500/15 text-red-600' : 'bg-amber-500/15 text-amber-600'}`}><Icon n={t.status === 'SUCCESSFUL' ? 'check' : ['FAILED', 'EXPIRED', 'CANCELLED'].includes(t.status) ? 'x' : 'clock'} className="h-7 w-7" /></span><p className="text-3xl font-bold tracking-tight">{fmt(t.amountKobo, t.asset)}</p><p className="mt-1">{LABEL[t.type] ?? t.type} · <b>{STATUS[t.status] ?? t.status}</b></p><Note>{COPY[t.status] ?? ''}</Note></Card>
      <Card><ul className="flex flex-col gap-3">{t.timeline.map((e, i) => <li key={i} className="flex justify-between"><b>{STATUS[e.status] ?? e.status}</b><span className="text-neutral-500">{lagos(e.at)}</span></li>)}</ul></Card>
      {t.bank && <Note>To {t.bank} ••{t.last4}</Note>}
      {!done && <Note>You can safely close this screen. We’ll update this order when it’s complete.</Note>}
      <button onClick={() => navigator.clipboard?.writeText(t.reference)} className="card flex items-center justify-between gap-3 text-left text-sm"><span className="break-all text-neutral-500">{t.reference}</span><Icon n="copy" /></button>
      <Btn tone="acc" onClick={() => shareReceipt(`${LABEL[t.type] ?? t.type} receipt`, [['Amount', fmt(t.amountKobo, t.asset)], ['Fee', fmt(t.feeKobo, t.asset)], ['Status', STATUS[t.status] ?? t.status], ...(t.bank ? [['To', `${t.bank} ••${t.last4}`] as [string, string]] : []), ['Date', lagos(t.createdAt)], ['Reference', t.reference]], t.reference)}><Icon n="send" />Share receipt</Btn>
      {t.type === 'withdrawal' && done && <Btn tone="soft" onClick={() => go('withdraw')}>Withdraw again</Btn>}
      {fresh && <Btn tone="soft" onClick={() => go('home')}>Back to home</Btn>}
      <Btn tone="soft" onClick={() => go('history')}>View all activity</Btn>
    </Page>
  );
}
