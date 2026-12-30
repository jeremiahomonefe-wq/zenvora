import { shareReceipt } from '../lib/receipt';
import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Card, Modal, Page, Spin, Btn, Note } from '../components/ui';
import { Icon } from '../components/Icon';
import { get, errorText } from '../lib/api';
import { fmt, lagos } from '../lib/format';

export type Tx = { reference: string; type: string; status: string; asset: string; amountKobo: string; createdAt: string; bank?: string; last4?: string; coin?: string; recvAsset?: string; recvAmount?: string; direction?: string; biller?: string; product?: string; customer?: string; token?: string; counterparty?: string; note?: string };
const CAT: Record<string, string> = { food: 'Food', groceries: 'Groceries', bills: 'Bills', family: 'Family', savings: 'Savings', business: 'Business' };
const LABEL: Record<string, string> = { deposit: 'Top up', withdrawal: 'Bank withdrawal', buy: 'Bought crypto', sell: 'Sold crypto', crypto_deposit: 'Crypto received', crypto_withdrawal: 'Crypto sent', reward: 'Reward', bill: 'Bill payment', transfer: 'Sent to user', transfer_in: 'Received from user' };
const STATUS: Record<string, string> = { INITIATED: 'Started', PENDING: 'Pending', PROCESSING: 'Processing', UNKNOWN: 'Confirming', SUCCESSFUL: 'Completed', FAILED: 'Failed', CANCELLED: 'Cancelled', EXPIRED: 'Expired', REVERSED: 'Reversed', REQUIRES_REVIEW: 'Under review' };
const inflow = (t: string) => ['deposit', 'crypto_deposit', 'reward', 'transfer_in'].includes(t);
export const TxRow = ({ t, onClick }: { t: Tx; onClick: () => void }) => {
  const up = inflow(t.type) || t.direction === 'credit', trade = t.type === 'buy' || t.type === 'sell';
  const converted = t.type === 'sell' && !!t.recvAsset && t.recvAsset !== 'NGN';
  const tone = t.status === 'SUCCESSFUL' ? 'bg-emerald-500/10 text-emerald-600' : ['FAILED', 'EXPIRED', 'CANCELLED', 'REVERSED'].includes(t.status) ? 'bg-red-500/10 text-red-600' : 'bg-amber-500/10 text-amber-600';
  return (<button onClick={onClick} className="flex w-full items-center gap-3 py-3 text-left">
    <span className={`grid h-12 w-12 flex-none place-items-center rounded-full ${up ? 'bg-emerald-500/10 text-emerald-600' : trade ? 'bg-amber-500/10 text-amber-600' : 'bg-acc/10 text-acc'}`}><Icon n={trade ? 'swap' : up ? 'down' : 'up'} /></span>
    <span className="min-w-0 flex-1"><b className="block truncate text-sm">{converted ? `Converted ${t.asset} to ${t.recvAsset}` : `${LABEL[t.type] ?? t.type}${t.coin ? ` · ${t.coin}` : t.bank ? ` · ${t.bank}` : t.biller ? ` · ${t.biller}` : t.counterparty ? ` · @${t.counterparty}` : ''}`}</b><small className="text-neutral-500">{lagos(t.createdAt)}</small></span>
    <span className="flex-none text-right"><b className={`block ${up ? 'text-emerald-600' : ''} ${t.status === 'FAILED' ? 'line-through opacity-50' : ''}`}>{trade ? '' : up ? '+' : '-'}{fmt(t.amountKobo, t.asset)}</b><span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{STATUS[t.status] ?? t.status}</span></span>
  </button>);
};

export function Recent({ go }: { go: (v: string) => void }) {
  const q = useQuery({ queryKey: ['tx', 'recent'], queryFn: () => get<{ items: Tx[] }>('/api/transactions?limit=5') });
  if (q.isPending) return <Spin />;
  if (!q.data?.items.length) return <Note>No activity yet. Top up to get started.</Note>;
  return <div className="divide-y divide-black/10 dark:divide-white/10">{q.data.items.map((t) => <TxRow key={t.reference} t={t} onClick={() => go('order:' + t.reference)} />)}</div>;
}

const month = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }).slice(0, 7);
const monthName = (m: string) => new Date(m + '-15').toLocaleDateString('en-NG', { month: 'long', year: 'numeric' });
export function History({ go }: { go: (v: string) => void }) {
  const [type, setType] = useState(''); const [status, setStatus] = useState(''); const [m, setM] = useState(month(new Date())); const [analysis, setAnalysis] = useState(false);
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() - i); return month(d); });
  const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate();
  const sum = useQuery({ queryKey: ['tx', 'summary', m], queryFn: () => get<{ in: string; out: string; spending: { category: string; amount: string }[] }>(`/api/summary/${m}`) });
  const q = useInfiniteQuery({ queryKey: ['tx', 'all', m, type, status], initialPageParam: '', getNextPageParam: (p: { nextCursor: string | null }) => p.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => get<{ items: Tx[]; nextCursor: string | null }>(`/api/transactions?limit=20&from=${m}-01&to=${m}-${last}${type ? `&type=${type}` : ''}${status ? `&status=${status}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`) });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const pill = 'h-12 min-w-0 flex-1 rounded-2xl bg-white px-3 text-sm font-semibold shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-acc dark:bg-panel';
  const max = Number(sum.data?.spending[0]?.amount ?? 1);
  return (
    <Page title="Transactions" onBack={() => go('home')}>
      <button onClick={() => go('statements')} className="self-end text-sm font-semibold text-acc">Download</button>
      <div className="flex gap-2">
        <select aria-label="Type" className={pill} value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="Status" className={pill} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All status</option>{['PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED', 'REQUIRES_REVIEW'].map((k) => <option key={k} value={k}>{STATUS[k]}</option>)}</select></div>
      <Card className="!p-4">
        <div className="flex items-start justify-between gap-2 border-b border-black/5 pb-3 dark:border-white/10"><div>
          <select aria-label="Month" className="bg-transparent text-lg font-bold outline-none" value={m} onChange={(e) => setM(e.target.value)}>{months.map((x) => <option key={x} value={x}>{monthName(x)}</option>)}</select>
          <p className="text-sm text-neutral-500">In <b className="text-emerald-600">{sum.data ? fmt(sum.data.in, 'NGN') : '—'}</b> · Out <b className="text-ink dark:text-white">{sum.data ? fmt(sum.data.out, 'NGN') : '—'}</b></p></div>
          <button onClick={() => setAnalysis(true)} className="rounded-full bg-acc px-4 py-2 text-sm font-semibold text-white">Analysis</button></div>
        {q.isPending ? <Spin /> : q.isError ? <Note>{errorText(q.error)}</Note> : !items.length ? <p className="py-8 text-center text-sm text-neutral-500">No transactions in {monthName(m)}.</p> : <div className="divide-y divide-black/5 dark:divide-white/10">{items.map((t) => <TxRow key={t.reference} t={t} onClick={() => go('order:' + t.reference)} />)}</div>}
      </Card>
      {q.hasNextPage && <Btn tone="soft" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Btn>}
      {analysis && <Modal title={`Where your money went`} onClose={() => setAnalysis(false)}>
        <Note>{monthName(m)}: {fmt(sum.data?.out ?? '0', 'NGN')} out, {fmt(sum.data?.in ?? '0', 'NGN')} in.</Note>
        {!sum.data?.spending.length ? <Note>No completed spending this month.</Note> : sum.data.spending.map((x) => <div key={x.category}><div className="flex justify-between text-sm"><b>{CAT[x.category] ?? LABEL[x.category] ?? x.category}</b><span>{fmt(x.amount, 'NGN')}</span></div><span className="mt-1 block h-2.5 rounded-full bg-black/5 dark:bg-white/10"><span className="block h-2.5 rounded-full bg-acc" style={{ width: `${(Number(x.amount) / max) * 100}%` }} /></span></div>)}
      </Modal>}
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
      {(t.biller || t.counterparty) && <Card className="flex flex-col gap-2 text-sm">{t.biller && <><p><b>{t.biller}</b> · {t.product}</p><p>Number: {t.customer}</p></>}{t.counterparty && <p>{t.type === 'transfer' ? 'To' : 'From'} @{t.counterparty}{t.note ? ` · ${t.note}` : ''}</p>}{t.token && <p className="break-all text-lg font-bold">Token: {t.token}</p>}</Card>}
      <button onClick={() => navigator.clipboard?.writeText(t.reference)} className="card flex items-center justify-between gap-3 text-left text-sm"><span className="break-all text-neutral-500">{t.reference}</span><Icon n="copy" /></button>
      <Btn tone="acc" onClick={() => shareReceipt(`${LABEL[t.type] ?? t.type} receipt`, [['Amount', fmt(t.amountKobo, t.asset)], ['Fee', fmt(t.feeKobo, t.asset)], ['Status', STATUS[t.status] ?? t.status], ...(t.bank ? [['To', `${t.bank} ••${t.last4}`] as [string, string]] : []), ...(t.biller ? [['Provider', t.biller], ['Number', t.customer ?? ''], ...(t.token ? [['Token', t.token]] : [])] as [string, string][] : []), ...(t.counterparty ? [[t.type === 'transfer' ? 'To' : 'From', `@${t.counterparty}`] as [string, string]] : []), ['Date', lagos(t.createdAt)], ['Reference', t.reference]], t.reference)}><Icon n="send" />Share receipt</Btn>
      {t.type === 'withdrawal' && done && <Btn tone="soft" onClick={() => go('withdraw')}>Withdraw again</Btn>}
      {fresh && <Btn tone="soft" onClick={() => go('home')}>Back to home</Btn>}
      <Btn tone="soft" onClick={() => go('history')}>View all activity</Btn>
    </Page>
  );
}
