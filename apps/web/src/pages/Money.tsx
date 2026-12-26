import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { SetupModal } from '../components/Setup';
import { Amount, Btn, Card, Coin, CopyButton, Empty, Segmented, digits, Err, Input, Note, Page, Row, Select, Spin } from '../components/ui';
import { errorText, get, post, secure } from '../lib/api';
import { decToInt, decimals, fmt, lagos, uuid } from '../lib/format';

type Go = (v: string) => void;
const useKey = () => { const k = useRef(uuid()); return { get: () => k.current, renew: () => { k.current = uuid(); } }; };
const refresh = (qc: ReturnType<typeof useQueryClient>) => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['tx'] }); };

const useLimits = () => useQuery({ queryKey: ['limits'], queryFn: () => get<{ limits: Record<string, string> }>('/api/limits') });

export function TopUp({ go }: { go: Go }) {
  const [amt, setAmt] = useState(''); const key = useKey();
  const kobo = decToInt(amt, 2);
  const m = useMutation({ mutationFn: () => post<{ checkoutUrl: string }>('/api/deposits', { amountKobo: kobo }, { 'Idempotency-Key': key.get() }), onSuccess: (r) => { window.location.href = r.checkoutUrl; } });
  const limits = useLimits();
  const pick = (v: string) => { setAmt(v); key.renew(); m.reset(); };
  return (
    <Page title="Top up" onBack={() => go('home')}>
      <Amount label="How much are you adding?" value={amt} onChange={pick} />
      {limits.data && <Note>Minimum top-up {fmt(limits.data.limits['deposit.min_kobo'], 'NGN')}</Note>}
      <div className="grid grid-cols-4 gap-2">{['5000', '10000', '50000', '100000'].map((v) => <button key={v} onClick={() => pick(v)} className={`h-11 rounded-full text-sm font-semibold ${amt === v ? 'bg-acc text-white' : 'bg-black/5 dark:bg-white/10'}`}>₦{Number(v) / 1000}k</button>)}</div>
      <Card className="flex items-center gap-3"><span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-acc/10 text-acc"><Icon n="shield" /></span><Note>You pay on our payment partner’s secure page. Your balance updates once the payment is confirmed.</Note></Card>
      <Err>{m.isError && errorText(m.error)}</Err>
      <Btn tone="acc" disabled={!kobo || kobo === '0'} busy={m.isPending} onClick={() => m.mutate()}>{kobo && kobo !== '0' ? `Pay ${fmt(kobo, 'NGN')}` : 'Enter an amount'}</Btn>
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
  const c = useMutation({ mutationFn: () => post<{ reference: string }>('/api/trades', { quoteId: quote!.quoteId, idempotencyKey: key.get() }), onSuccess: (r) => { refresh(qc); go('done:' + r.reference); } });
  return (
    <Page title={side === 'buy' ? `Buy ${asset}` : `Sell ${asset}`} onBack={() => go('markets')}>
      <Segmented value={side} set={(s) => { setSide(s as 'buy' | 'sell'); setAmt(''); q.reset(); c.reset(); key.renew(); }} options={[['buy', 'Buy'], ['sell', 'Sell']]} />
      <Amount label={side === 'buy' ? 'You pay' : 'You sell'} unit={side === 'buy' ? '₦' : asset} value={amt} onChange={(v) => { setAmt(v); q.reset(); key.renew(); }} />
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
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => get<{ balances: { asset: string; availableMinor: string }[] }>('/api/wallet') });
  const [acct, setAcct] = useState(''); const [amt, setAmt] = useState(''); const [code, setCode] = useState(''); const [pin, setPin] = useState('');
  const [step, setStep] = useState<1 | 2>(1); const [setup, setSetup] = useState(false);
  const kobo = decToInt(amt, 2), available = wallet.data?.balances.find((b) => b.asset === 'NGN')?.availableMinor ?? '0';
  const over = !!kobo && BigInt(kobo) + BigInt(useLimits().data?.limits['withdrawal.fee_kobo'] ?? '0') > BigInt(available);
  const limits = useLimits();
  const recent = useQuery({ queryKey: ['tx', 'recentwd'], queryFn: () => get<{ items: { bank?: string; last4?: string }[] }>('/api/transactions?type=withdrawal&limit=5') });
  const fee = BigInt(limits.data?.limits['withdrawal.fee_kobo'] ?? '0'), min = BigInt(limits.data?.limits['withdrawal.min_kobo'] ?? '0'), daily = limits.data?.limits['withdrawal.daily_limit_kobo'];
  const last = accts.data?.accounts.find((a) => a.usable && recent.data?.items[0]?.last4 === a.last4 && recent.data.items[0].bank === a.bankName);
  useEffect(() => { if (last && !acct) setAcct(last.id); }, [last?.id]);
  const under = !!kobo && kobo !== '0' && BigInt(kobo) < min;
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/withdrawals', { amountKobo: kobo, payoutAccountId: acct, pin, code, idempotencyKey: key.get() }, true), onSuccess: (r) => { refresh(qc); go('done:' + r.reference); } });
  const chosen = accts.data?.accounts.find((a) => a.id === acct);
  if (accts.isPending) return <Spin />;
  if (accts.isError) return <Page title="Withdraw" onBack={() => go('home')}><Err>{errorText(accts.error)}</Err></Page>;
  if (!accts.data.accounts.length) return <Page title="Withdraw" onBack={() => go('home')}><Card className="text-center"><b>No bank account yet</b><Note>Finish setting up your account to add one.</Note></Card><Btn tone="acc" onClick={() => setSetup(true)}>Set up now</Btn>{setup && <SetupModal onClose={() => setSetup(false)} />}</Page>;
  return (
    <Page title={step === 1 ? 'Withdraw' : 'Confirm withdrawal'} onBack={() => (step === 2 ? setStep(1) : go('home'))}>
      {step === 1 ? (<>
        <Amount label={`Available ${fmt(available, 'NGN')}`} value={amt} onChange={(v) => { setAmt(v); key.renew(); }} />
        <Note>Fee {fmt(fee, 'NGN')} · Minimum {fmt(min, 'NGN')}{daily ? ` · Daily limit ${fmt(daily, 'NGN')}` : ''}</Note>
        <Err>{(over && 'The amount plus the fee is more than your balance.') || (under && `The minimum withdrawal is ${fmt(min, 'NGN')}.`)}</Err>
        <p className="text-sm font-semibold">Send to</p>
        {accts.data.accounts.map((a) => <button key={a.id} disabled={!a.usable} onClick={() => { setAcct(a.id); key.renew(); }} aria-pressed={acct === a.id} className={`card flex items-center gap-3 text-left disabled:opacity-50 ${acct === a.id ? '!border-acc ring-1 ring-acc' : ''}`}>
          <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-black/5 dark:bg-white/10"><Icon n="bank" /></span><span className="min-w-0 flex-1"><b className="block">{a.bankName} ••{a.last4}</b><small className="text-neutral-500">{last?.id === a.id ? 'Last used · ' : ''}{a.usable ? a.accountName : `Ready ${lagos(a.activeFrom)}`}</small></span>{acct === a.id && <Icon n="check" className="h-5 w-5 text-acc" />}</button>)}
        <Btn tone="acc" busy={otp.isPending} disabled={!acct || !kobo || kobo === '0' || over || under || !limits.data} onClick={() => otp.mutate(undefined, { onSuccess: () => setStep(2) })}>Continue</Btn>
      </>) : (<>
        <Card className="flex flex-col gap-3"><Row k="Amount" v={fmt(kobo!, 'NGN')} strong /><Row k="To" v={`${chosen?.bankName} ••${chosen?.last4}`} /><Row k="Name" v={chosen?.accountName} /><Row k="Fee" v={fmt(fee, 'NGN')} /><Row k="Total taken from balance" v={fmt(BigInt(kobo!) + fee, 'NGN')} strong /></Card>
        <Input label="Code from your email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} />
        <button onClick={() => otp.mutate()} disabled={otp.isPending} className="self-start text-sm font-semibold text-acc">Send a new code</button>
        <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
        <Btn tone="acc" busy={w.isPending} disabled={code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Withdraw {fmt(kobo!, 'NGN')}</Btn>
      </>)}
      <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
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
          <div className="flex justify-center"><Coin code={asset} size="h-16 w-16 text-3xl" /></div>
          <Row k="Network" v={label} strong />
          <Row k="Confirmations needed" v={nets.data?.networks.find((n) => n.id === chain)?.confirmations} />
          <p className="break-all rounded-2xl bg-black/5 p-4 font-mono text-sm dark:bg-white/10">{addr.data.address}</p>
          <CopyButton text={addr.data.address} label="Copy address" />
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
  const limits = useLimits(); const cfee = limits.data?.limits[`crypto_withdrawal.fee.${asset}`], cmin = limits.data?.limits[`crypto_withdrawal.min.${asset}`];
  useEffect(() => { const id = localStorage.getItem('zv_to_' + asset); if (id && list.data?.addresses.some((x) => x.id === id && x.asset === asset)) setA(id); }, [list.data]);
  const otp = useMutation({ mutationFn: () => post('/api/withdrawals/otp', {}) });
  const w = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/crypto-withdrawals', { asset, amount: units, addressId: a, pin, code, idempotencyKey: key.get() }, true), onSuccess: (r) => { localStorage.setItem('zv_to_' + asset, a); refresh(qc); go('done:' + r.reference); } });
  const chosen = list.data?.addresses.find((x) => x.id === a);
  if (list.isPending) return <Spin />;
  if (!list.data?.addresses.filter((x) => x.asset === asset).length) return <Page title={`Send ${asset}`} onBack={() => go('markets')}><Empty icon="wallet" title="Save an address first">Add a wallet address in Settings. New addresses have a short safety waiting period.</Empty><Btn onClick={() => go('settings')}>Open Settings</Btn></Page>;
  return (
    <Page title={`Send ${asset}`} onBack={() => go('markets')}>
      <Select label="To address" value={a} onChange={(e) => setA(e.target.value)}><option value="">Choose a saved address</option>{list.data.addresses.filter((x) => x.asset === asset).map((x) => <option key={x.id} value={x.id} disabled={!x.usable}>{x.label ?? 'Address'} · {x.chainLabel} · …{x.address.slice(-6)}{x.usable ? '' : ' (waiting period)'}</option>)}</Select>
      {chosen && <Note>This sends on <b>{chosen.chainLabel}</b>. Confirm the receiver uses the same network.</Note>}
      <Amount label="Amount to send" unit={asset} value={amt} onChange={(v) => { setAmt(v); key.renew(); }} />
      {cfee && cmin && <Note>Fee {fmt(cfee, asset)} · Minimum {fmt(cmin, asset)}{units ? ` · Total ${fmt(BigInt(units) + BigInt(cfee), asset)}` : ''}</Note>}
      <div className="flex gap-2"><div className="flex-1"><Input label="Email code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} /></div>
        <button onClick={() => otp.mutate()} disabled={otp.isPending} className="mt-6 h-14 rounded-2xl bg-black/5 px-4 font-semibold dark:bg-white/10">{otp.isSuccess ? 'Sent' : 'Send code'}</button></div>
      <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
      <Err>{(otp.isError && errorText(otp.error)) || (w.isError && errorText(w.error))}</Err>
      <Btn tone="acc" busy={w.isPending} disabled={!a || !units || code.length !== 6 || pin.length < 4} onClick={() => w.mutate()}>Send {units ? fmt(units, asset) : ''}</Btn>
    </Page>
  );
}
