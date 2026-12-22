import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Btn, Card, digits, Err, Input, Note, Page, Row, Select, Spin } from '../components/ui';
import { errorText, get, post, secure } from '../lib/api';
import { decToInt, decimals, fmt, uuid } from '../lib/format';

type Go = (v: string) => void;
const useKey = () => { const k = useRef(uuid()); return { get: () => k.current, renew: () => { k.current = uuid(); } }; };
const refresh = (qc: ReturnType<typeof useQueryClient>) => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['tx'] }); };

export function TopUp({ go }: { go: Go }) {
  const [amt, setAmt] = useState(''); const key = useKey();
  const kobo = decToInt(amt, 2);
  const m = useMutation({ mutationFn: () => post<{ checkoutUrl: string }>('/api/deposits', { amountKobo: kobo }, { 'Idempotency-Key': key.get() }), onSuccess: (r) => { window.location.href = r.checkoutUrl; } });
  return (
    <Page title="Top up balance" onBack={() => go('home')}>
      <Input label="Amount (₦)" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="5,000" />
      <div className="flex flex-wrap gap-2">{['5000', '10000', '50000', '100000'].map((v) => <button key={v} onClick={() => setAmt(v)} className="h-11 flex-1 rounded-full bg-black/5 font-semibold dark:bg-white/10">{fmt(BigInt(v) * 100n, 'NGN').replace('.00', '')}</button>)}</div>
      <Card><Row k="You’ll pay" v={kobo ? fmt(kobo, 'NGN') : '—'} strong /></Card>
      <Err>{m.isError && errorText(m.error)}</Err>
      <Btn tone="acc" disabled={!kobo || kobo === '0'} busy={m.isPending} onClick={() => m.mutate()}>Continue to payment</Btn>
      <Note>You’ll pay on our payment partner’s secure page. Your balance updates only after the payment is confirmed.</Note>
    </Page>
  );
}

export function Trade({ go, start, asset }: { go: Go; start: 'buy' | 'sell'; asset: string }) {
  const qc = useQueryClient(); const [side, setSide] = useState(start); const [amt, setAmt] = useState(''); const key = useKey();
  const sendAsset = side === 'buy' ? 'NGN' : asset;
  const minor = decToInt(amt, decimals(sendAsset));
  const q = useMutation({ mutationFn: () => post<Quote>('/api/trades/quote', { side, asset, amount: minor }) });
  const quote = q.data;
  const [left, setLeft] = useState(0);
  useEffect(() => { if (!quote) return; const t = setInterval(() => setLeft(Math.max(0, Math.round((new Date(quote.expiresAt).getTime() - Date.now()) / 1000))), 500); return () => clearInterval(t); }, [quote]);
  const c = useMutation({ mutationFn: () => post<{ reference: string }>('/api/trades', { quoteId: quote!.quoteId, idempotencyKey: key.get() }), onSuccess: (r) => { refresh(qc); go('order:' + r.reference); } });
  return (
    <Page title={side === 'buy' ? `Buy ${asset}` : `Sell ${asset}`} onBack={() => go('markets')}>
      <div className="grid grid-cols-2 gap-2 rounded-full bg-black/5 p-1 dark:bg-white/10">{(['buy', 'sell'] as const).map((s) => <button key={s} onClick={() => { setSide(s); setAmt(''); q.reset(); key.renew(); }} className={`h-11 rounded-full font-semibold capitalize ${side === s ? 'bg-ink text-white dark:bg-white dark:text-ink' : ''}`}>{s}</button>)}</div>
      <Input label={side === 'buy' ? 'You pay (₦)' : `You sell (${asset})`} inputMode="decimal" value={amt} onChange={(e) => { setAmt(e.target.value); q.reset(); }} />
      {!quote && <Btn tone="acc" disabled={!minor || minor === '0'} busy={q.isPending} onClick={() => q.mutate()}>See price</Btn>}
      <Err>{(q.isError && errorText(q.error)) || (c.isError && errorText(c.error))}</Err>
      {quote && (
        <Card className="flex flex-col gap-3">
          <Row k="You send" v={fmt(quote.sendAmount, quote.sendAsset)} />
          <Row k="Our fee" v={fmt(quote.feeAmount, quote.sendAsset)} />
          <Row k="Rate" v={quote.quotedPrice} />
          <Row k="You receive" v={fmt(quote.receiveAmount, quote.receiveAsset)} strong />
          <Note>{left > 0 ? `Price held for ${left}s` : 'This price has expired.'}</Note>
          {left > 0 ? <Btn tone="acc" busy={c.isPending} onClick={() => c.mutate()}>Confirm {side}</Btn> : <Btn onClick={() => { q.reset(); }}>Get a new price</Btn>}
        </Card>
      )}
    </Page>
  );
}
type Quote = { quoteId: string; sendAsset: string; sendAmount: string; feeAmount: string; receiveAsset: string; receiveAmount: string; quotedPrice: string; expiresAt: string };

export function Withdraw({ go }: { go: Go }) {
  const qc = useQueryClient(); const key = useKey();
  const accts = useQuery({ queryKey: ['payout'], queryFn: () => get<{ accounts: { id: string; bankName: string; last4: string; accountName: string; usable: boolean; activeFrom: string }[] }>('/api/payout-accounts') });
  const [acct, setAcct] = useState(''); const [amt, setAmt] = useState(''); const [code, setCode] = useState(''); const [pin, setPin] = useState('');
  const kobo = decToInt(amt, 2);
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/withdrawals', { amountKobo: kobo, payoutAccountId: acct, pin, code, idempotencyKey: key.get() }, true), onSuccess: (r) => { refresh(qc); go('order:' + r.reference); } });
  const usable = accts.data?.accounts.filter((a) => a.usable) ?? [];
  if (accts.isPending) return <Spin />;
  if (!accts.data?.accounts.length) return <Page title="Withdraw" onBack={() => go('home')}><Card><b>Add a bank account first</b><Note>You can add one in Settings once your identity is verified. New accounts have a short safety waiting period.</Note></Card><Btn onClick={() => go('settings')}>Open Settings</Btn></Page>;
  return (
    <Page title="Withdraw to bank" onBack={() => go('home')}>
      <Select label="To account" value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">Choose an account</option>{accts.data.accounts.map((a) => <option key={a.id} value={a.id} disabled={!a.usable}>{a.bankName} ••{a.last4}{a.usable ? '' : ' (waiting period)'}</option>)}</Select>
      {!usable.length && <Note>Your new account becomes usable after its safety waiting period.</Note>}
      <Input label="Amount (₦)" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
      <div className="flex gap-2"><div className="flex-1"><Input label="Email code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} /></div>
        <button onClick={() => otp.mutate()} disabled={otp.isPending} className="mt-6 h-14 rounded-2xl bg-black/5 px-4 font-semibold dark:bg-white/10">{otp.isSuccess ? 'Sent' : 'Send code'}</button></div>
      <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
      <Btn tone="acc" busy={w.isPending} disabled={!acct || !kobo || code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Withdraw {kobo ? fmt(kobo, 'NGN') : ''}</Btn>
    </Page>
  );
}

export function Receive({ go, asset }: { go: Go; asset: string }) {
  const nets = useQuery({ queryKey: ['nets', asset], queryFn: () => get<{ networks: { id: string; label: string; confirmations: number }[] }>(`/api/crypto/networks?asset=${asset}`) });
  const [chain, setChain] = useState('');
  const addr = useQuery({ queryKey: ['depaddr', chain], enabled: !!chain, queryFn: () => get<{ chain: string; address: string }>(`/api/crypto/deposit-address/${chain}`), retry: false });
  const label = nets.data?.networks.find((n) => n.id === chain)?.label;
  return (
    <Page title={`Receive ${asset}`} onBack={() => go('markets')}>
      <Select label="Network" value={chain} onChange={(e) => setChain(e.target.value)}><option value="">Choose the network the sender will use</option>{nets.data?.networks.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</Select>
      {addr.isPending && chain && <Spin />}
      {addr.isError && <Err>{errorText(addr.error)}</Err>}
      {addr.data && (
        <Card className="flex flex-col gap-3">
          <Row k="Network" v={label} strong />
          <Row k="Confirmations needed" v={nets.data?.networks.find((n) => n.id === chain)?.confirmations} />
          <p className="break-all rounded-2xl bg-black/5 p-4 font-mono text-sm dark:bg-white/10">{addr.data.address}</p>
          <Btn tone="soft" onClick={() => navigator.clipboard?.writeText(addr.data!.address)}>Copy address</Btn>
          <p role="alert" className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-900">Only send <b>{asset}</b> on <b>{label}</b> to this address. Anything sent on another network or as another coin can’t be recovered. Deposits show up after the network confirms them.</p>
        </Card>
      )}
    </Page>
  );
}

export function SendCrypto({ go, asset }: { go: Go; asset: string }) {
  const qc = useQueryClient(); const key = useKey();
  const list = useQuery({ queryKey: ['caddr'], queryFn: () => get<{ addresses: { id: string; asset: string; chainLabel: string; address: string; label: string | null; usable: boolean }[] }>('/api/crypto-addresses') });
  const [a, setA] = useState(''); const [amt, setAmt] = useState(''); const [code, setCode] = useState(''); const [pin, setPin] = useState('');
  const units = decToInt(amt, decimals(asset));
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/crypto-withdrawals', { asset, amount: units, addressId: a, pin, code, idempotencyKey: key.get() }, true), onSuccess: (r) => { refresh(qc); go('order:' + r.reference); } });
  const chosen = list.data?.addresses.find((x) => x.id === a);
  if (list.isPending) return <Spin />;
  if (!list.data?.addresses.filter((x) => x.asset === asset).length) return <Page title={`Send ${asset}`} onBack={() => go('markets')}><Card><b>Save an address first</b><Note>Add a wallet address in Settings. New addresses have a short safety waiting period.</Note></Card><Btn onClick={() => go('settings')}>Open Settings</Btn></Page>;
  return (
    <Page title={`Send ${asset}`} onBack={() => go('markets')}>
      <Select label="To address" value={a} onChange={(e) => setA(e.target.value)}><option value="">Choose a saved address</option>{list.data.addresses.filter((x) => x.asset === asset).map((x) => <option key={x.id} value={x.id} disabled={!x.usable}>{x.label ?? 'Address'} · {x.chainLabel} · …{x.address.slice(-6)}{x.usable ? '' : ' (waiting period)'}</option>)}</Select>
      {chosen && <Note>This sends on <b>{chosen.chainLabel}</b>. Confirm the receiver uses the same network.</Note>}
      <Input label={`Amount (${asset})`} inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
      <div className="flex gap-2"><div className="flex-1"><Input label="Email code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} /></div>
        <button onClick={() => otp.mutate()} disabled={otp.isPending} className="mt-6 h-14 rounded-2xl bg-black/5 px-4 font-semibold dark:bg-white/10">{otp.isSuccess ? 'Sent' : 'Send code'}</button></div>
      <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
      <Btn tone="acc" busy={w.isPending} disabled={!a || !units || code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Send {units ? fmt(units, asset) : ''}</Btn>
    </Page>
  );
}
