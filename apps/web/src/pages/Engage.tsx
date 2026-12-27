import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { Btn, Card, Coin, CopyButton, Empty, Hero, Segmented, TextArea, Err, Input, Note, Page, Row, Select, Spin } from '../components/ui';
import { del, download, errorText, get, post, put } from '../lib/api';
import { decToInt, fmt, lagos } from '../lib/format';

type Go = (v: string) => void;

export function Notifications({ go }: { go: Go }) {
  const qc = useQueryClient();
  const q = useInfiniteQuery({ queryKey: ['notes'], initialPageParam: '', getNextPageParam: (p: { nextCursor: string | null }) => p.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => get<{ unread: number; nextCursor: string | null; items: { id: string; kind: string; title: string; body: string; reference: string | null; createdAt: string; read: boolean }[] }>(`/api/notifications?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`) });
  const readAll = useMutation({ mutationFn: () => post('/api/notifications/read', { all: true }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['notes'] }); qc.invalidateQueries({ queryKey: ['unread'] }); } });
  const prefs = useQuery({ queryKey: ['nprefs'], queryFn: () => get<{ emailTransactions: boolean; note: string }>('/api/notification-preferences') });
  const setPref = useMutation({ mutationFn: (v: boolean) => put('/api/notification-preferences', { emailTransactions: v }), onSuccess: () => qc.invalidateQueries({ queryKey: ['nprefs'] }) });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const open = async (n: (typeof items)[number]) => { await post('/api/notifications/read', { ids: [n.id] }).catch(() => {}); qc.invalidateQueries({ queryKey: ['unread'] }); go(n.reference ? 'order:' + n.reference : n.kind === 'support' ? 'support' : n.kind === 'price_alert' ? 'alerts' : 'notifications'); };
  return (
    <Page title="Notifications" onBack={() => go('home')}>
      <Card className="flex items-center justify-between gap-3"><span><b>Email me about transactions</b><br /><small className="text-neutral-500">{prefs.data?.note}</small></span>
        <input type="checkbox" aria-label="Email me about transactions" className="h-6 w-6 accent-acc" checked={prefs.data?.emailTransactions ?? true} onChange={(e) => setPref.mutate(e.target.checked)} /></Card>
      {q.data?.pages[0].unread ? <Btn tone="soft" onClick={() => readAll.mutate()}>Mark all as read</Btn> : null}
      {q.isPending ? <Spin /> : q.isError ? <Err>{errorText(q.error)}</Err> : !items.length ? <Empty icon="bell" title="You’re all caught up">Deposits, trades, withdrawals and security alerts show up here.</Empty> :
        items.map((n) => <button key={n.id} onClick={() => open(n)} className={`card flex gap-3 text-left ${n.read ? '' : '!border-acc/40'}`}>
          <span className="grid h-11 w-11 flex-none place-items-center rounded-2xl bg-acc/10 text-acc"><Icon n={({ security: 'shield', support: 'help', price_alert: 'clock', reward: 'plus', transaction: 'swap' } as Record<string, string>)[n.kind] ?? 'bell'} /></span>
          <span className="min-w-0 flex-1"><b className="block">{n.title}</b><span className="block text-sm">{n.body}</span><small className="text-neutral-500">{lagos(n.createdAt)}</small></span>{!n.read && <span aria-label="Unread" className="mt-2 h-2.5 w-2.5 flex-none rounded-full bg-acc" />}</button>)}
      {q.hasNextPage && <Btn tone="soft" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Btn>}
    </Page>
  );
}

export function Rewards({ go }: { go: Go }) {
  const r = useQuery({ queryKey: ['rewards'], queryFn: () => get<{ points: string; levelName: string; level: number; nextLevel: { name: string; remaining: string } | null; rule: string; history: { points: string; reason: string; at: string }[] }>('/api/rewards') });
  const ref = useQuery({ queryKey: ['referrals'], queryFn: () => get<{ enabled: boolean; bonusKobo: string | null; minVolumeKobo: string; code: string; link: string; referrals: { who: string; status: string; joinedAt: string }[] }>('/api/referrals') });
  return (
    <Page title="Rewards" onBack={() => go('home')}>
      {r.isPending ? <Spin /> : r.data && (<>
        <Hero><p className="text-white/70">Level {r.data.level} · {r.data.levelName}</p><p className="text-5xl font-bold tracking-tight">{r.data.points}<span className="ml-2 text-lg font-semibold text-white/60">points</span></p>
          <div className="mt-4 flex gap-1.5">{[1, 2, 3, 4, 5].map((l) => <span key={l} className={`h-2 flex-1 rounded-full ${l <= r.data!.level ? 'bg-[#2fd1b9]' : 'bg-white/15'}`} />)}</div>
          <p className="mt-2 text-sm text-white/70">{r.data.nextLevel ? `${r.data.nextLevel.remaining} more points to reach ${r.data.nextLevel.name}` : 'You’re at the top level.'}</p></Hero>
        <Note>{r.data.rule}</Note>
        {!!r.data.history.length && <Card><div className="flex flex-col gap-2">{r.data.history.slice(0, 8).map((h, i) => <Row key={i} k={lagos(h.at)} v={`${Number(h.points) > 0 ? '+' : ''}${h.points} ${h.reason === 'reversal' ? '(reversed trade)' : ''}`} />)}</div></Card>}</>)}
      <h2 className="mt-2 text-xl font-bold">Invite friends</h2>
      {ref.data && (<Card className="flex flex-col gap-3">
        {ref.data.enabled ? <Note>Earn {fmt(ref.data.bonusKobo!, 'NGN')} when a friend signs up, verifies their identity and completes {fmt(ref.data.minVolumeKobo, 'NGN')} in trades.</Note> : <Note>Referral rewards are not switched on yet. You can still share your link.</Note>}
        <p className="break-all rounded-2xl bg-black/5 p-3 font-mono text-sm dark:bg-white/10">{ref.data.link}</p>
        <CopyButton text={ref.data.link} label="Copy invite link" />
        {ref.data.referrals.map((f, i) => <Row key={i} k={f.who} v={f.status} />)}</Card>)}
    </Page>
  );
}

export function Alerts({ go }: { go: Go }) {
  const qc = useQueryClient(); const [dir, setDir] = useState<'above' | 'below'>('above'); const [price, setPrice] = useState(''); const [coin, setCoin] = useState('USDT');
  const coins = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: { code: string; tradable: boolean }[] }>('/api/assets') });
  const kobo = decToInt(price, 2);
  const now = useQuery({ queryKey: ['price'], queryFn: () => get<{ prices: { asset: string; priceKobo: string; stale: boolean }[] }>('/api/prices'), refetchInterval: 60000 });
  const list = useQuery({ queryKey: ['alerts'], queryFn: () => get<{ alerts: { id: string; direction: string; target: string; status: string; triggered: string | null }[] }>('/api/price-alerts') });
  const add = useMutation({ mutationFn: () => post('/api/price-alerts', { asset: coin, direction: dir, target: kobo }), onSuccess: () => { setPrice(''); qc.invalidateQueries({ queryKey: ['alerts'] }); } });
  const rm = useMutation({ mutationFn: (id: string) => del(`/api/price-alerts/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['alerts'] }) });
  return (
    <Page title="Price alerts" onBack={() => go('home')}>
      <Segmented value={coin} set={setCoin} options={(coins.data?.assets.filter((a) => a.tradable) ?? []).map((a) => [a.code, a.code])} />
      <Card className="flex items-center gap-3"><Coin code={coin} /><span className="flex-1"><Note>{coin} price now</Note><b className="text-2xl">{now.data?.prices.find((x) => x.asset === coin) ? fmt(now.data.prices.find((x) => x.asset === coin)!.priceKobo, 'NGN') : '—'}</b></span></Card>
      <Card className="flex flex-col gap-3"><b>New alert</b>
        <Segmented value={dir} set={(v) => setDir(v as 'above' | 'below')} options={[['above', 'Goes above'], ['below', 'Goes below']]} />
        <Input label="Price (₦)" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        <Err>{add.isError && errorText(add.error)}</Err><Btn tone="acc" busy={add.isPending} disabled={!kobo || kobo === '0'} onClick={() => add.mutate()}>Create alert</Btn>
        <Note>Alerts are checked whenever prices refresh and arrive in your notifications and by email.</Note></Card>
      {list.data && !list.data.alerts.length && <Empty icon="clock" title="No alerts yet">Create one and we’ll watch the price for you.</Empty>}
      {list.data?.alerts.map((a) => <Card key={a.id} className="flex items-center justify-between"><span><b>{(a as any).asset} {a.direction === 'above' ? 'above' : 'below'} {fmt(a.target, 'NGN')}</b><br /><small className="text-neutral-500">{a.status === 'triggered' ? `Triggered at ${fmt(a.triggered!, 'NGN')}` : 'Watching'}</small></span>
        {a.status === 'active' && <button onClick={() => rm.mutate(a.id)} className="rounded-full px-3 py-2 text-sm font-semibold text-red-600">Delete</button>}</Card>)}
    </Page>
  );
}

export function Statements({ go }: { go: Go }) {
  const today = new Date().toISOString().slice(0, 10), start = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const coins = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: { code: string; name: string }[] }>('/api/assets') });
  const [asset, setAsset] = useState('NGN'); const [from, setFrom] = useState(start); const [to, setTo] = useState(today); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const days = (new Date(to).getTime() - new Date(from).getTime()) / 864e5;
  const run = async (f: 'pdf' | 'csv') => { setBusy(f); setErr(''); try { await download(`/api/statements?asset=${asset}&from=${from}&to=${to}&format=${f}`, `zenvora-statement-${asset}-${from}_${to}.${f}`); } catch (e) { setErr(errorText(e)); } finally { setBusy(''); } };
  return (
    <Page title="Statements" onBack={() => go('settings')}>
      <Card className="flex flex-col gap-3">
      <Select label="Wallet" value={asset} onChange={(e) => setAsset(e.target.value)}><option value="NGN">Naira</option>{coins.data?.assets.map((a) => <option key={a.code} value={a.code}>{a.name} ({a.code})</option>)}</Select>
      <div className="grid grid-cols-2 gap-2"><Input label="From" type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" min={from} max={today} value={to} onChange={(e) => setTo(e.target.value)} /></div>
      <div className="flex gap-2">{([[7, '7 days'], [30, '30 days'], [90, '3 months'], [365, '1 year']] as const).map(([n, l]) => <button key={n} onClick={() => { setTo(today); setFrom(new Date(Date.now() - n * 864e5).toISOString().slice(0, 10)); }} className="h-9 flex-1 rounded-full bg-black/5 text-xs font-semibold dark:bg-white/10">{l}</button>)}</div>
      </Card>
      <Note>Up to 12 months. Times are shown in Nigerian time (WAT).</Note>
      <Err>{err || (days > 365 && 'Choose a period of up to 12 months.') || (days < 0 && 'The end date must be after the start date.')}</Err>
      <div className="grid grid-cols-2 gap-2"><Btn tone="acc" busy={busy === 'pdf'} disabled={days < 0 || days > 365} onClick={() => run('pdf')}>Download PDF</Btn><Btn tone="soft" busy={busy === 'csv'} disabled={days < 0 || days > 365} onClick={() => run('csv')}>Download CSV</Btn></div>
    </Page>
  );
}

type Conv = { id: string; category: string; subject: string; status: string; last_message_at: string; last_body: string };
const FAQ = [
  ['Why do I need to verify my identity?', 'It protects your account and is needed before you can add a bank account. You enter your BVN and take a quick face photo.'],
  ['My top-up is not showing', 'Transfers to your account number usually arrive within minutes. If yours has not, send us the amount, time and sending bank.'],
  ['Why is my new bank account not usable yet?', 'New accounts have a short safety waiting period, so a thief cannot withdraw straight away.'],
  ['I forgot my password', 'Sign out, tap “Forgot password?” and use the code we email you.'],
  ['I did not get a code', 'Check spam. Wait one minute before asking again. There is a limit of five codes an hour.'],
];
function Whatsapp() {
  const n = String((import.meta as any).env.VITE_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '');
  return n ? <a className="card flex items-center gap-3 font-semibold" href={`https://wa.me/${n}`} target="_blank" rel="noopener noreferrer"><Icon n="help" />Chat with us on WhatsApp</a> : null;
}

export function Support({ go, id }: { go: Go; id?: string }) { return id ? <Thread id={id} go={go} /> : <SupportList go={go} />; }
function SupportList({ go }: { go: Go }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['support'], queryFn: () => get<{ conversations: Conv[] }>('/api/support/conversations') });
  const [open, setOpen] = useState(false); const [cat, setCat] = useState('payments'); const [subject, setSubject] = useState(''); const [msg, setMsg] = useState('');
  const create = useMutation({ mutationFn: () => post<{ id: string }>('/api/support/conversations', { category: cat, subject, message: msg }), onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['support'] }); go('support:' + r.id); } });
  return (
    <Page title="Help & support" onBack={() => go('settings')}>
      <Whatsapp /><Card className="!py-1"><div className="divide-y divide-black/5 dark:divide-white/10">{FAQ.map(([q, a]) => <details key={q} className="py-3"><summary className="cursor-pointer font-semibold">{q}</summary><p className="pt-2 text-sm text-neutral-500">{a}</p></details>)}</div></Card>
      {!open ? <Btn tone="acc" onClick={() => setOpen(true)}>Start a conversation</Btn> : (
        <Card className="flex flex-col gap-3"><Select label="Topic" value={cat} onChange={(e) => setCat(e.target.value)}>{['payments', 'withdrawals', 'trading', 'account', 'verification', 'other'].map((c) => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}</Select>
          <Input label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} />
          <label className="flex flex-col gap-1.5 text-sm font-medium">Message<TextArea value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={2000} rows={5} /></label>
          <Note>Never share your PIN, password or email codes. We will never ask for them.</Note><Err>{create.isError && errorText(create.error)}</Err>
          <Btn tone="acc" busy={create.isPending} disabled={subject.trim().length < 3 || !msg.trim()} onClick={() => create.mutate()}>Send</Btn></Card>)}
      {list.isPending ? <Spin /> : list.data?.conversations.map((c) => <button key={c.id} onClick={() => go('support:' + c.id)} className="card text-left"><div className="flex justify-between gap-2"><b>{c.subject}</b><small className="rounded-full bg-black/5 px-2 py-0.5 capitalize dark:bg-white/10">{c.status}</small></div><Note>{c.last_body?.slice(0, 90)}</Note></button>)}
      {list.isError && <Err>{errorText(list.error)}</Err>}{list.data && !list.data.conversations.length && !open && <Empty icon="help" title="How can we help?">Start a conversation and our team will reply here.</Empty>}
    </Page>
  );
}
function Thread({ id, go }: { id: string; go: Go }) {
  const qc = useQueryClient(); const [text, setText] = useState('');
  const t = useQuery({ queryKey: ['thread', id], queryFn: () => get<{ subject: string; status: string; messages: { from: string; body: string; at: string }[] }>(`/api/support/conversations/${id}`), refetchInterval: 8000 });
  const send = useMutation({ mutationFn: () => post(`/api/support/conversations/${id}/messages`, { message: text }), onSuccess: () => { setText(''); qc.invalidateQueries({ queryKey: ['thread', id] }); } });
  if (t.isPending) return <Spin />;
  return (
    <Page title={t.data?.subject ?? 'Support'} onBack={() => go('support')}>
      <div className="flex flex-col gap-2">{t.data?.messages.map((m, i) => <div key={i} className={`max-w-[85%] rounded-3xl px-4 py-3 ${m.from === 'user' ? 'self-end bg-acc text-white' : 'self-start bg-black/5 dark:bg-white/10'}`}><p className="whitespace-pre-wrap break-words">{m.body}</p><small className="opacity-70">{m.from === 'admin' ? 'Zenvora support · ' : ''}{lagos(m.at)}</small></div>)}</div>
      {t.data?.status === 'closed' ? <Note>This conversation is closed.</Note> : (<><TextArea aria-label="Reply" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={3} />
        <Err>{send.isError && errorText(send.error)}</Err><Btn tone="acc" busy={send.isPending} disabled={!text.trim()} onClick={() => send.mutate()}>Send</Btn></>)}
    </Page>
  );
}
