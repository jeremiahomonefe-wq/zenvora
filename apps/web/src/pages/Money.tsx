import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { canScan, CoinPicker, Item, Keypad, Next, Panel, Qr, Round, Scanner } from '../components/kit';
import { Banks, SetupModal, useMe } from '../components/Setup';
import { Btn, Coin, digits, Empty, Err, Input, Modal, Note, Page, Row, Segmented, Select, Spin } from '../components/ui';
import { errorText, get, post, secure } from '../lib/api';
import { decToInt, decimals, fmt, intToDec, lagos, uuid } from '../lib/format';

type Go = (v: string) => void;
type Acct = { id: string; bankName: string; last4: string; accountName: string; usable: boolean; activeFrom: string };
type Addr = { id: string; asset: string; chain: string; chainLabel: string; address: string; label: string | null; usable: boolean };
type Quote = { quoteId: string; sendAsset: string; sendAmount: string; feeAmount: string; receiveAsset: string; receiveAmount: string; quotedPrice: string; expiresAt: string };
const useKey = () => { const k = useRef(uuid()); return { get: () => k.current, renew: () => { k.current = uuid(); } }; };
const refresh = (qc: ReturnType<typeof useQueryClient>) => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['tx'] }); };
const useLimits = () => useQuery({ queryKey: ['limits'], queryFn: () => get<{ limits: Record<string, string> }>('/api/limits') });
const useBalance = (asset: string) => useQuery({ queryKey: ['wallet'], queryFn: () => get<{ balances: { asset: string; availableMinor: string }[] }>('/api/wallet') }).data?.balances.find((b) => b.asset === asset)?.availableMinor ?? '0';
const plain = (minor: bigint, asset: string) => intToDec(minor < 0n ? 0n : minor, decimals(asset)).replace(/\.?0+$/, '') || '0';
const Chip = ({ on, ...p }: { on?: boolean; children: any; onClick: () => void }) => <button type="button" {...p} className={`h-10 flex-none rounded-xl px-3 text-sm font-semibold ${on ? 'bg-acc text-white' : 'bg-black/5 dark:bg-white/10'}`} />;
const CATEGORIES = [['food', 'Food', '🍕'], ['groceries', 'Groceries', '🍎'], ['bills', 'Bills', '💡'], ['family', 'Family', '👪'], ['savings', 'Savings', '🏦'], ['business', 'Business', '💼']] as const;

type Va = { accountNumber: string; accountName: string; bankName: string };
type VaState = { stage: 'details' | 'pending' | 'rejected' | 'ready'; account: Va | null; prefill?: { phone: string; dob: string; gender: string } };

// The bank needs these to open an account. What the BVN record holds is already filled in.
function BankDetails({ prefill, done }: { prefill?: VaState['prefill']; done: (r: VaState) => void }) {
  const [f, setF] = useState({ phone: prefill?.phone ?? '', dob: prefill?.dob ?? '', gender: prefill?.gender ?? '', address: '', city: '', state: '', postalCode: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const m = useMutation({ mutationFn: () => secure<VaState>('POST', '/api/virtual-account', f, true), onSuccess: done });
  const ok = /^0\d{10}$/.test(f.phone) && f.dob && f.gender && f.address.length >= 5 && f.city.length >= 2 && f.state && /^\d{6}$/.test(f.postalCode);
  return (<Panel className="flex flex-col gap-3">
    <b className="text-lg">Your bank details</b><Note>Your name comes from your BVN. Phone, date of birth and gender must match it too.</Note>
    <Input label="Phone number on your BVN" inputMode="numeric" autoComplete="tel" placeholder="08012345678" value={f.phone} onChange={(e) => setF({ ...f, phone: digits(e.target.value, 11) })} />
    <div className="grid grid-cols-2 gap-3"><Input label="Date of birth" type="date" value={f.dob} onChange={set('dob')} />
      <Select label="Gender" value={f.gender} onChange={set('gender')}><option value="">Choose</option><option>Male</option><option>Female</option></Select></div>
    <Input label="Home address" autoComplete="street-address" value={f.address} onChange={set('address')} />
    <div className="grid grid-cols-2 gap-3"><Input label="City" autoComplete="address-level2" value={f.city} onChange={set('city')} />
      <Select label="State" value={f.state} onChange={set('state')}><option value="">Choose</option>{STATES.map((x) => <option key={x}>{x}</option>)}</Select></div>
    <Input label="Postal code" inputMode="numeric" autoComplete="postal-code" value={f.postalCode} onChange={(e) => setF({ ...f, postalCode: digits(e.target.value, 6) })} />
    <Err>{m.isError && errorText(m.error)}</Err>
    <Btn tone="acc" busy={m.isPending} disabled={!ok} onClick={() => m.mutate()}>Create my account number</Btn></Panel>);
}
const STATES = 'Abia,Adamawa,Akwa Ibom,Anambra,Bauchi,Bayelsa,Benue,Borno,Cross River,Delta,Ebonyi,Edo,Ekiti,Enugu,FCT,Gombe,Imo,Jigawa,Kaduna,Kano,Katsina,Kebbi,Kogi,Kwara,Lagos,Nasarawa,Niger,Ogun,Ondo,Osun,Oyo,Plateau,Rivers,Sokoto,Taraba,Yobe,Zamfara'.split(',');

export function TopUp({ go }: { go: Go }) {
  const qc = useQueryClient(); const me = useMe(); const [copied, setCopied] = useState(false); const [setup, setSetup] = useState(false);
  const verified = me.data?.kycStatus === 'verified';
  const q = useQuery({ queryKey: ['va'], queryFn: () => get<VaState>('/api/virtual-account'), refetchInterval: (x) => (x.state.data?.stage === 'pending' ? 6000 : false) });
  const a = q.data?.account;
  const copy = () => navigator.clipboard?.writeText(a!.accountNumber).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  const share = () => (navigator.share ? navigator.share({ text: `${a!.bankName}\n${a!.accountNumber}\n${a!.accountName}` }).catch(() => {}) : copy());
  return (
    <Page title="Add money" onBack={() => go('home')}>
      {q.isPending || me.isPending ? <Spin /> : q.isError ? <Err>{errorText(q.error)}</Err> : a ? <>
        <Panel className="flex flex-col gap-4"><div className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-acc/15 text-acc"><Icon n="bank" /></span><span><b className="block">Bank transfer</b><small className="text-neutral-500">From any bank app or USSD</small></span></div>
          <div><small className="text-neutral-500">Your {a.bankName} account number</small><p className="text-4xl font-extrabold tracking-wide">{a.accountNumber.replace(/(\d{3})(\d{3})(\d+)/, '$1 $2 $3')}</p><small className="text-neutral-500">{a.accountName}</small></div>
          <div className="grid grid-cols-2 gap-3"><button onClick={copy} className="h-14 rounded-full bg-acc/15 font-bold text-acc">{copied ? 'Copied' : 'Copy number'}</button><button onClick={share} className="h-14 rounded-full bg-acc font-bold text-white">Share details</button></div></Panel>
        <Note>Money sent to this account is added to your balance automatically. It is yours alone.</Note>
      </> : !verified ? <Empty icon="shield" title="Verify your identity first">It takes about a minute, then you get your own account number.</Empty>
        : q.data.stage === 'pending' ? <Empty icon="clock" title="We are opening your account">The bank is checking your details. This page updates by itself.</Empty>
        : <>{q.data.stage === 'rejected' && <Err>The bank could not confirm your details. Check they match your BVN and try again.</Err>}<BankDetails prefill={q.data.prefill} done={(r) => qc.setQueryData<VaState>(['va'], r)} /></>}
      {!verified && me.data && <Btn tone="acc" onClick={() => setSetup(true)}>Verify identity</Btn>}
      <Item icon="doc" title="Top-up history" sub="See money you have received" onClick={() => go('history')} />
      {setup && <SetupModal onClose={() => setSetup(false)} />}
    </Page>
  );
}

export function Withdraw({ go }: { go: Go }) {
  const qc = useQueryClient(); const key = useKey(); const me = useMe(); const limits = useLimits();
  const accts = useQuery({ queryKey: ['payout'], queryFn: () => get<{ accounts: Acct[] }>('/api/payout-accounts') });
  const recent = useQuery({ queryKey: ['tx', 'recentwd'], queryFn: () => get<{ items: { bank?: string; last4?: string; amountKobo: string }[] }>('/api/transactions?type=withdrawal&limit=20') });
  const available = useBalance('NGN');
  const [acct, setAcct] = useState(''); const [amt, setAmt] = useState(''); const [remark, setRemark] = useState(''); const [category, setCategory] = useState('');
  const [code, setCode] = useState(''); const [pin, setPin] = useState(''); const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState<'' | 'confirm' | 'add' | 'setup'>('');
  const kobo = decToInt(amt, 2), fee = BigInt(limits.data?.limits['withdrawal.fee_kobo'] ?? '0'), min = BigInt(limits.data?.limits['withdrawal.min_kobo'] ?? '0');
  const value = BigInt(kobo ?? '0'), short = value + fee > BigInt(available), under = value > 0n && value < min;
  const chosen = accts.data?.accounts.find((a) => a.id === acct);
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/withdrawals', { amountKobo: kobo, payoutAccountId: acct, pin, code, idempotencyKey: key.get() }, true),
    onSuccess: async (r) => { if (remark || category) await post(`/api/transactions/${r.reference}/note`, { category, remark }).catch(() => {}); refresh(qc); go('done:' + r.reference); } });
  if (accts.isPending) return <Spin />;
  if (accts.isError) return <Page title="To bank account" onBack={() => go('home')}><Err>{errorText(accts.error)}</Err></Page>;
  // most recently paid accounts first
  const rank = (a: Acct) => { const i = recent.data?.items.findIndex((t) => t.last4 === a.last4 && t.bank === a.bankName) ?? -1; return i < 0 ? 999 : i; };
  const list = [...accts.data.accounts].sort((a, b) => rank(a) - rank(b)).filter((a) => `${a.accountName} ${a.bankName} ${a.last4}`.toLowerCase().includes(search.toLowerCase()));
  const suggestions = [...new Set([...(recent.data?.items.map((t) => plain(BigInt(t.amountKobo), 'NGN')) ?? []), '1000', '2000', '5000', '10000', '20000'])].slice(0, 5);
  const badge = (a: Acct) => <span className="grid h-12 w-12 flex-none place-items-center rounded-full bg-gradient-to-br from-[#14b39d] to-acc-deep font-bold text-white">{a.bankName[0]}</span>;

  if (!chosen) return (
    <Page title="To bank account" onBack={() => go('home')}>
      <button onClick={() => go('history')} className="self-end text-sm font-semibold text-acc">History</button>
      <Item icon="plus" title="Add a bank account" sub="Must be in your verified name" onClick={() => setSheet(me.data?.kycStatus === 'verified' && me.data.pinSet ? 'add' : 'setup')} />
      <Panel className="flex flex-col gap-2"><div className="flex items-center justify-between"><b>My accounts</b><input aria-label="Search accounts" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="w-32 rounded-full bg-black/5 px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-acc dark:bg-white/10" /></div>
        {!list.length && <Note>{search ? 'No account matches.' : 'Saved accounts appear here.'}</Note>}
        {list.map((a) => <button key={a.id} disabled={!a.usable} onClick={() => setAcct(a.id)} className="flex items-center gap-3 border-t border-black/5 py-3 text-left disabled:opacity-50 dark:border-white/10">{badge(a)}<span className="min-w-0"><b className="block truncate text-sm">{a.accountName}</b><small className="text-neutral-500">••{a.last4} · {a.bankName}{a.usable ? '' : ` · ready ${lagos(a.activeFrom)}`}</small></span></button>)}
      </Panel>
      {sheet === 'add' && me.data && <Modal title="Add bank account" onClose={() => setSheet('')}><Banks me={me.data} /></Modal>}
      {sheet === 'setup' && <SetupModal onClose={() => setSheet('')} />}
    </Page>
  );
  return (
    <Page title="To bank account" onBack={() => setAcct('')}>
      <div className="flex items-center gap-3">{badge(chosen)}<span className="min-w-0"><b className="block truncate">{chosen.accountName}</b><small className="text-neutral-500">••{chosen.last4} · {chosen.bankName}</small></span></div>
      <Panel className="flex flex-col gap-3"><p className="text-sm font-semibold">Amount</p>
        <p className={`border-b-2 border-acc pb-2 text-4xl font-bold ${amt ? '' : 'text-neutral-300 dark:text-neutral-600'}`}>₦{amt || plain(min, 'NGN')}</p>
        <div className="flex gap-2 overflow-x-auto">{suggestions.map((v) => <Chip key={v} on={amt === v} onClick={() => { setAmt(v); key.renew(); }}>₦{Number(v).toLocaleString('en-NG')}</Chip>)}</div>
        <Note>Balance {fmt(available, 'NGN')} · Fee {fmt(fee, 'NGN')}</Note><Err>{under && `The minimum is ${fmt(min, 'NGN')}.`}</Err></Panel>
      <Panel className="flex flex-col gap-3"><input aria-label="Remark" maxLength={80} placeholder="What’s this for? (optional)" value={remark} onChange={(e) => setRemark(e.target.value)} className="border-b border-black/10 bg-transparent py-2 outline-none focus:border-acc dark:border-white/10" />
        <div className="grid grid-cols-6 gap-1">{CATEGORIES.map(([id, label, glyph]) => <button key={id} aria-pressed={category === id} onClick={() => setCategory(category === id ? '' : id)} className="flex flex-col items-center gap-1 text-[11px]"><span className={`grid h-11 w-11 place-items-center rounded-full text-lg ${category === id ? 'bg-acc/20 ring-2 ring-acc' : 'bg-black/5 dark:bg-white/10'}`}>{glyph}</span>{label}</button>)}</div></Panel>
      <Keypad value={amt} onChange={(v) => { setAmt(v); key.renew(); }} />
      <Next disabled={!value || under || !limits.data} onClick={() => { setSheet('confirm'); w.reset(); if (!short) otp.mutate(); }}>Confirm</Next>
      {sheet === 'confirm' && <Modal title="Review payment" onClose={() => setSheet('')}>
        <p className="text-center text-4xl font-bold">{fmt(value, 'NGN')}</p>
        <Panel className="flex flex-col gap-3 text-sm"><Row k="Bank" v={chosen.bankName} /><Row k="Account" v={`••${chosen.last4}`} /><Row k="Name" v={chosen.accountName} /><Row k="Fee" v={fmt(fee, 'NGN')} /><Row k="Total" v={fmt(value + fee, 'NGN')} strong />{remark && <Row k="Remark" v={remark} />}</Panel>
        <Panel><Row k="Available balance" v={fmt(available, 'NGN')} />{short && <div className="mt-2 flex justify-between text-sm"><span className="font-semibold text-red-600">Insufficient balance</span><button className="font-semibold text-acc" onClick={() => go('topup')}>Add money →</button></div>}</Panel>
        {!short && <>
          <Input label="Code from your email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} />
          <button onClick={() => otp.mutate()} disabled={otp.isPending} className="self-start text-sm font-semibold text-acc">{otp.isPending ? 'Sending…' : 'Send a new code'}</button>
          <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} /></>}
        <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
        <Btn tone="acc" busy={w.isPending} disabled={short || code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Pay {fmt(value, 'NGN')}</Btn>
      </Modal>}
    </Page>
  );
}

// Buy and sell, shown as a converter between Naira and a coin.
export function Trade({ go, start, asset }: { go: Go; start: 'buy' | 'sell'; asset: string }) {
  const qc = useQueryClient(); const key = useKey();
  const [from, setFrom] = useState(start === 'buy' ? 'NGN' : asset); const [to, setTo] = useState(start === 'buy' ? asset : 'NGN'); const [amt, setAmt] = useState('');
  const side = from === 'NGN' ? 'buy' : 'sell', coin = from === 'NGN' ? to : from;
  const assets = useQuery({ queryKey: ['assets'], queryFn: () => get<{ assets: { code: string; tradable: boolean }[] }>('/api/assets') });
  const coins = ['NGN', ...(assets.data?.assets.filter((a) => a.tradable).map((a) => a.code) ?? [])];
  const minor = decToInt(amt, decimals(from)), balance = useBalance(from);
  const q = useMutation({ mutationFn: () => post<Quote>('/api/trades/quote', { side, asset: coin, amount: minor, ...(side === 'sell' && to !== 'NGN' ? { to } : {}) }) });
  const quote = q.data; const [left, setLeft] = useState(0);
  useEffect(() => { if (!quote) return; const tick = () => setLeft(Math.max(0, Math.round((new Date(quote.expiresAt).getTime() - Date.now()) / 1000))); tick(); const t = setInterval(tick, 500); return () => clearInterval(t); }, [quote]);
  const c = useMutation({ mutationFn: () => post<{ reference: string }>('/api/trades', { quoteId: quote!.quoteId, idempotencyKey: key.get() }), onSuccess: (r) => { refresh(qc); go('done:' + r.reference); } });
  const reset = () => { q.reset(); c.reset(); key.renew(); };
  const over = !!minor && BigInt(minor) > BigInt(balance);
  // choosing the coin already on the other side swaps the two
  const choose = (which: 'from' | 'to', v: string) => { if (which === 'from') { if (v === to) setTo(from); setFrom(v); } else { if (v === from) setFrom(to); setTo(v); } setAmt(''); reset(); };
  const box = (label: string, which: 'from' | 'to', code: string, value: React.ReactNode, extra?: React.ReactNode) => (
    <div className="card !p-4"><div className="flex justify-between text-xs text-neutral-500"><span>{label}</span>{extra}</div>
      <div className="mt-2 flex items-center justify-between gap-3">{value}<CoinPicker value={code} options={coins} set={(v) => choose(which, v)} /></div></div>);
  return (
    <Page title="Convert" onBack={() => go('coin:' + coin)}>
      <div className="relative flex flex-col gap-2">
        {box('From', 'from', from, <input aria-label="Amount to convert" inputMode="decimal" placeholder="0" value={amt} onChange={(e) => { setAmt(e.target.value.replace(/[^0-9.]/g, '')); reset(); }} className="min-w-0 flex-1 bg-transparent text-3xl font-bold outline-none" />,
          <span>Balance {fmt(balance, from)} <button className="ml-1 font-bold text-acc" onClick={() => { setAmt(plain(BigInt(balance), from)); reset(); }}>MAX</button></span>)}
        <button aria-label="Swap direction" onClick={() => { setFrom(to); setTo(from); setAmt(''); reset(); }} className="absolute left-1/2 top-1/2 z-10 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-black/10 bg-white text-acc shadow-lift dark:border-white/10 dark:bg-panel"><Icon n="swap" className="h-5 w-5 rotate-90" /></button>
        {box('To', 'to', to, <b className="min-w-0 flex-1 break-words text-3xl">{quote ? fmt(quote.receiveAmount, quote.receiveAsset).replace(` ${quote.receiveAsset}`, '') : '0'}</b>)}
      </div>
      <Err>{(over && `That is more than your ${from} balance.`) || (q.isError && errorText(q.error))}</Err>
      {!quote ? <Btn tone="acc" disabled={!minor || minor === '0' || over} busy={q.isPending} onClick={() => q.mutate()}>Get quote</Btn> : <Btn tone="soft" onClick={reset}>Change amount</Btn>}
      {quote && <Modal title="Your quote" onClose={reset}>
        <Panel className="flex flex-col gap-3"><Row k="You send" v={fmt(quote.sendAmount, quote.sendAsset)} /><Row k="Our fee" v={fmt(quote.feeAmount, quote.sendAsset)} /><Row k="Rate" v={quote.quotedPrice} /><Row k="You receive" v={fmt(quote.receiveAmount, quote.receiveAsset)} strong /></Panel>
        <span className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><span className="block h-full bg-acc transition-all" style={{ width: `${Math.min(100, (left / 30) * 100)}%` }} /></span>
        <Note>{left > 0 ? `Price held for ${left}s` : 'This price has expired.'}</Note><Err>{c.isError && errorText(c.error)}</Err>
        {left > 0 ? <Btn tone="acc" busy={c.isPending} onClick={() => c.mutate()}>Confirm conversion</Btn> : <Btn onClick={() => q.mutate()}>Get a new quote</Btn>}
      </Modal>}
    </Page>
  );
}

const useNetworks = (asset: string) => useQuery({ queryKey: ['nets', asset], queryFn: () => get<{ networks: { id: string; label: string; confirmations: number }[] }>(`/api/crypto/networks?asset=${asset}`) });

export function Receive({ go, asset }: { go: Go; asset: string }) {
  const nets = useNetworks(asset); const [chain, setChain] = useState(''); const [copied, setCopied] = useState(false);
  useEffect(() => { if (!chain && nets.data?.networks.length === 1) setChain(nets.data.networks[0].id); }, [nets.data]);
  const addr = useQuery({ queryKey: ['depaddr', chain, asset], enabled: !!chain, queryFn: () => get<{ address: string }>(`/api/crypto/deposit-address/${chain}?asset=${asset}`), retry: false });
  const net = nets.data?.networks.find((n) => n.id === chain);
  const copy = () => navigator.clipboard?.writeText(addr.data!.address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  return (
    <Page title="Receive" onBack={() => go('coin:' + asset)}>
      <p role="alert" className="rounded-2xl bg-amber-100 p-4 text-sm text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">Only send <b>{asset}</b>{net && <> on <b>{net.label}</b></>} to this address. Anything else will be lost.</p>
      <div className="flex items-center justify-center gap-2 text-lg font-bold"><Coin code={asset} size="h-9 w-9 text-base" />{asset}</div>
      <div className="flex flex-wrap justify-center gap-2">{nets.data?.networks.map((n) => <Chip key={n.id} on={chain === n.id} onClick={() => setChain(n.id)}>{n.label}</Chip>)}</div>
      {!chain && <Note>Choose the network the sender will use.</Note>}
      {chain && addr.isPending && <Spin />}<Err>{addr.isError && errorText(addr.error)}</Err>
      {addr.data && <>
        <div className="card flex flex-col items-center gap-4 !bg-white text-center text-ink"><Qr text={addr.data.address} /><p className="max-w-xs break-all font-mono text-sm">{addr.data.address}</p></div>
        <div className="flex justify-center gap-8"><Round icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy'} onClick={copy} /><Round icon="send" label="Share" onClick={() => (navigator.share ? navigator.share({ text: `My ${asset} (${net?.label}) address: ${addr.data!.address}` }).catch(() => {}) : copy())} /></div>
        <Note>Arrives after {net?.confirmations} network confirmations.</Note></>}
      <Item icon="plus" title="Buy with your Naira balance" sub={`Get ${asset} instantly`} onClick={() => go(`trade:buy:${asset}`)} />
    </Page>
  );
}

export function SendCrypto({ go, asset }: { go: Go; asset: string }) {
  const qc = useQueryClient(); const key = useKey(); const limits = useLimits(); const balance = useBalance(asset); const nets = useNetworks(asset);
  const list = useQuery({ queryKey: ['caddr'], queryFn: () => get<{ addresses: Addr[] }>('/api/crypto-addresses') });
  const [to, setTo] = useState(() => ''); const [chain, setChain] = useState(''); const [label, setLabel] = useState('');
  const [amt, setAmt] = useState(''); const [code, setCode] = useState(''); const [pin, setPin] = useState(''); const [sheet, setSheet] = useState<'' | 'scan' | 'save' | 'confirm'>('');
  const mine = list.data?.addresses.filter((x) => x.asset === asset) ?? [];
  const saved = mine.find((x) => x.address === to.trim() && (!chain || x.chain === chain));
  useEffect(() => { const id = localStorage.getItem('zv_to_' + asset); const hit = mine.find((x) => x.id === id); if (hit && !to) { setTo(hit.address); setChain(hit.chain); } }, [list.data]);
  useEffect(() => { if (!chain && nets.data?.networks.length) setChain(nets.data.networks[0].id); }, [nets.data]);
  const units = decToInt(amt, decimals(asset)), fee = BigInt(limits.data?.limits[`crypto_withdrawal.fee.${asset}`] ?? '0'), min = BigInt(limits.data?.limits[`crypto_withdrawal.min.${asset}`] ?? '0');
  const value = BigInt(units ?? '0'), short = value + fee > BigInt(balance), under = value > 0n && value < min;
  const save = useMutation({ mutationFn: () => secure('POST', '/api/crypto-addresses', { asset, chain, address: to.trim(), ...(label ? { label } : {}), pin }, true), onSuccess: () => { setPin(''); setSheet(''); qc.invalidateQueries({ queryKey: ['caddr'] }); } });
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/crypto-withdrawals', { asset, amount: units, addressId: saved!.id, pin, code, idempotencyKey: key.get() }, true),
    onSuccess: (r) => { localStorage.setItem('zv_to_' + asset, saved!.id); refresh(qc); go('done:' + r.reference); } });
  const field = 'flex items-center gap-2 rounded-2xl bg-black/5 px-4 dark:bg-white/10';
  return (
    <Page title="Send" onBack={() => go('coin:' + asset)}>
      <div className="flex items-center justify-center gap-2 text-lg font-bold"><Coin code={asset} size="h-9 w-9 text-base" />{asset}</div>
      <label className="text-sm text-neutral-500">Recipient
        <span className={`mt-1 ${field}`}><input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder={`${asset} address`} autoComplete="off" className="h-14 min-w-0 flex-1 bg-transparent font-mono text-sm text-ink outline-none dark:text-white" />
          <button type="button" aria-label="Paste" onClick={() => navigator.clipboard?.readText().then((t) => setTo(t.trim())).catch(() => {})}><Icon n="copy" /></button>
          {canScan() && <button type="button" aria-label="Scan QR code" onClick={() => setSheet('scan')}><Icon n="camera" /></button>}</span></label>
      {!!mine.length && <div className="flex gap-2 overflow-x-auto">{mine.map((x) => <Chip key={x.id} on={saved?.id === x.id} onClick={() => { setTo(x.address); setChain(x.chain); }}>{x.label ?? `…${x.address.slice(-6)}`}</Chip>)}</div>}
      <div className="text-sm text-neutral-500">Network<div className="mt-1 flex flex-wrap gap-2">{nets.data?.networks.map((n) => <Chip key={n.id} on={chain === n.id} onClick={() => setChain(n.id)}>{n.label}</Chip>)}</div></div>
      {to.length >= 26 && !saved && <Item tint icon="shield" title="Save this new address" sub="For your safety there is a short wait before first use" onClick={() => setSheet('save')} />}
      {saved && !saved.usable && <Note>This address is still in its safety waiting period.</Note>}
      <label className="text-sm text-neutral-500">Amount<span className={`mt-1 ${field}`}><input value={amt} inputMode="decimal" placeholder="0" onChange={(e) => { setAmt(e.target.value.replace(/[^0-9.]/g, '')); key.renew(); }} className="h-20 min-w-0 flex-1 bg-transparent text-3xl font-bold text-ink outline-none dark:text-white" />
        <button type="button" className="rounded-lg bg-acc/15 px-3 py-1.5 text-xs font-bold text-acc" onClick={() => { setAmt(plain(BigInt(balance) - fee, asset)); key.renew(); }}>MAX</button></span></label>
      <Note>Available {fmt(balance, asset)} · Fee {fmt(fee, asset)}</Note>
      <Err>{(short && value > 0n && 'The amount plus the fee is more than your balance.') || (under && `The minimum is ${fmt(min, asset)}.`)}</Err>
      <Btn tone="acc" disabled={!saved?.usable || !value || short || under} onClick={() => { setPin(''); setSheet('confirm'); otp.mutate(); }}>Continue</Btn>
      {!list.isPending && !mine.length && !to && <Empty icon="wallet" title="No saved addresses">Paste an address above to save your first one.</Empty>}
      {sheet === 'scan' && <Scanner onClose={() => setSheet('')} onResult={(v) => { setTo(v); setSheet(''); }} />}
      {sheet === 'save' && <Modal title="Save address" onClose={() => setSheet('')}><Note>{nets.data?.networks.find((n) => n.id === chain)?.label}: <span className="break-all font-mono">{to}</span></Note>
        <Input label="Name (optional)" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} /><Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
        <Err>{save.isError && errorText(save.error)}</Err><Btn tone="acc" busy={save.isPending} disabled={pin.length < 4} onClick={() => save.mutate()}>Save address</Btn></Modal>}
      {sheet === 'confirm' && saved && <Modal title="Confirm send" onClose={() => setSheet('')}><p className="text-center text-3xl font-bold">{fmt(value, asset)}</p>
        <Panel className="flex flex-col gap-3 text-sm"><Row k="Network" v={saved.chainLabel} /><Row k="To" v={`${saved.address.slice(0, 8)}…${saved.address.slice(-6)}`} /><Row k="Fee" v={fmt(fee, asset)} /><Row k="Total" v={fmt(value + fee, asset)} strong /></Panel>
        <Input label="Code from your email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} />
        <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
        <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
        <Btn tone="acc" busy={w.isPending} disabled={code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Send {fmt(value, asset)}</Btn></Modal>}
    </Page>
  );
}
