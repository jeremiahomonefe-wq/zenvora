import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Item, Panel } from '../components/kit';
import { SetupModal, useMe } from '../components/Setup';
import { Btn, digits, Empty, Err, Input, Modal, Note, Page, Row, Spin } from '../components/ui';
import { errorText, get, post, secure } from '../lib/api';
import { decToInt, fmt, uuid } from '../lib/format';

type Go = (v: string) => void;
const useKey = () => { const k = useRef(uuid()); return { get: () => k.current, renew: () => { k.current = uuid(); } }; };
const chip = (on: boolean) => `h-11 flex-none rounded-xl px-4 text-sm font-semibold ${on ? 'bg-acc text-white' : 'bg-black/5 dark:bg-white/10'}`;
const PinInput = ({ value, set }: { value: string; set: (v: string) => void }) => <Input label="Transaction PIN" type="password" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => set(digits(e.target.value, 6))} />;

// Paying anything needs a verified identity and a PIN.
function Gate({ title, go, children }: { title: string; go: Go; children: React.ReactNode }) {
  const me = useMe(); const [setup, setSetup] = useState(false);
  if (me.isPending) return <Spin />;
  if (me.data?.kycStatus !== 'verified' || !me.data.pinSet) return <Page title={title} onBack={() => go('home')}><Empty icon="shield" title="Finish setting up first">Verify your identity and create a PIN.</Empty><Btn tone="acc" onClick={() => setSetup(true)}>Continue setup</Btn>{setup && <SetupModal onClose={() => setSetup(false)} />}</Page>;
  return <Page title={title} onBack={() => go('home')}>{children}</Page>;
}

const KINDS = [['airtime', 'Airtime', 'plus'], ['data', 'Data', 'globe'], ['electricity', 'Electricity', 'shield'], ['television', 'TV', 'list']] as const;
type Kind = (typeof KINDS)[number][0];

export function Bills({ go }: { go: Go }) {
  const qc = useQueryClient(); const key = useKey();
  const [kind, setKind] = useState<Kind>('airtime'); const [biller, setBiller] = useState(''); const [slug, setSlug] = useState('');
  const [number, setNumber] = useState(''); const [phone, setPhone] = useState(''); const [amt, setAmt] = useState(''); const [pin, setPin] = useState(''); const [sheet, setSheet] = useState(false);
  const billers = useQuery({ queryKey: ['billers', kind], queryFn: () => get<{ billers: { id: string; name: string }[] }>(`/api/bills/${kind}`), retry: false });
  const products = useQuery({ queryKey: ['products', biller], enabled: !!biller, queryFn: () => get<{ products: { slug: string; name: string; fixed: boolean; min: number; max: number }[] }>(`/api/bill-products/${biller}`) });
  const list = products.data?.products ?? [];
  // airtime has one open-amount product per network; pick it for the person
  const product = list.find((p) => p.slug === slug) ?? (kind === 'airtime' ? list.find((p) => !p.fixed) : list.length === 1 ? list[0] : undefined);
  const needsNumber = kind === 'electricity' || kind === 'television';
  const who = useQuery({ queryKey: ['billwho', product?.slug, number], enabled: needsNumber && !!product && number.length >= 8, retry: false, queryFn: () => post<{ name: string }>('/api/bills/validate', { product: product!.slug, number }) });
  const kobo = product?.fixed ? product.min : Number(decToInt(amt, 2) ?? 0);
  const ready = !!product && /^0\d{10}$/.test(phone) && kobo >= product.min && kobo <= product.max && (!needsNumber || !!who.data);
  const pay = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/bills', { category: kind, billerId: biller, product: product!.slug, customer: needsNumber ? number : '', phone, amount: kobo, pin, idempotencyKey: key.get() }, true),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['tx'] }); go('done:' + r.reference); } });
  const reset = () => { key.renew(); pay.reset(); };
  return (
    <Gate title="Pay bills" go={go}>
      <div className="grid grid-cols-4 gap-2">{KINDS.map(([k, label, icon]) => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setBiller(''); setSlug(''); setNumber(''); setAmt(''); reset(); }} className={`flex h-20 flex-col items-center justify-center gap-1 rounded-2xl text-xs font-semibold ${kind === k ? 'bg-acc text-white' : 'bg-black/5 dark:bg-white/10'}`}>{label}</button>)}</div>
      {billers.isPending ? <Spin /> : billers.isError ? <Err>{errorText(billers.error)}</Err> : <div className="flex flex-wrap gap-2">{billers.data.billers.map((b) => <button key={b.id} className={chip(biller === b.id)} onClick={() => { setBiller(b.id); setSlug(''); reset(); }}>{b.name}</button>)}</div>}
      {biller && products.isPending && <Spin />}<Err>{products.isError && errorText(products.error)}</Err>
      {kind !== 'airtime' && list.length > 1 && <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">{list.map((p) => <button key={p.slug} aria-pressed={product?.slug === p.slug} onClick={() => { setSlug(p.slug); reset(); }} className={`card flex justify-between gap-3 !p-3 text-left text-sm ${product?.slug === p.slug ? '!border-acc' : ''}`}><span>{p.name}</span><b>{p.fixed ? fmt(String(p.min), 'NGN') : 'Any amount'}</b></button>)}</div>}
      {product && <Panel className="flex flex-col gap-3">
        {needsNumber && <><Input label={kind === 'electricity' ? 'Meter number' : 'Smartcard number'} inputMode="numeric" value={number} onChange={(e) => { setNumber(digits(e.target.value, 20)); reset(); }} />
          {who.isFetching && <Note>Checking the number…</Note>}{who.data && <p className="rounded-2xl bg-emerald-500/10 p-3 text-sm font-bold">{who.data.name}</p>}<Err>{who.isError && errorText(who.error)}</Err></>}
        <Input label={needsNumber ? 'Your phone number' : 'Phone number to credit'} inputMode="numeric" autoComplete="tel" placeholder="08012345678" value={phone} onChange={(e) => { setPhone(digits(e.target.value, 11)); reset(); }} />
        {!product.fixed && <><Input label={`Amount (${fmt(String(product.min), 'NGN')} – ${fmt(String(product.max), 'NGN')})`} inputMode="decimal" value={amt} onChange={(e) => { setAmt(e.target.value.replace(/[^0-9.]/g, '')); reset(); }} />
          <div className="flex gap-2">{['100', '200', '500', '1000', '2000'].map((v) => <button key={v} className={chip(amt === v)} onClick={() => { setAmt(v); reset(); }}>₦{v}</button>)}</div></>}
      </Panel>}
      {product && <Btn tone="acc" disabled={!ready} onClick={() => { setPin(''); setSheet(true); }}>Continue</Btn>}
      {sheet && product && <Modal title="Confirm payment" onClose={() => setSheet(false)}><p className="text-center text-4xl font-bold">{fmt(String(kobo), 'NGN')}</p>
        <Panel className="flex flex-col gap-3 text-sm"><Row k="Provider" v={billers.data?.billers.find((b) => b.id === biller)?.name} /><Row k="Item" v={product.name} /><Row k={needsNumber ? 'Number' : 'Phone'} v={needsNumber ? number : phone} />{who.data && <Row k="Name" v={who.data.name} />}</Panel>
        <PinInput value={pin} set={setPin} /><Err>{pay.isError && errorText(pay.error)}</Err><Btn tone="acc" busy={pay.isPending} disabled={pin.length < 4} onClick={() => pay.mutate()}>Pay {fmt(String(kobo), 'NGN')}</Btn></Modal>}
    </Gate>
  );
}

export function SendUser({ go }: { go: Go }) {
  const qc = useQueryClient(); const key = useKey();
  const [name, setName] = useState(''); const [amt, setAmt] = useState(''); const [note, setNote] = useState(''); const [pin, setPin] = useState(''); const [sheet, setSheet] = useState(false);
  const who = useQuery({ queryKey: ['recipient', name], enabled: name.length >= 3, retry: false, queryFn: () => get<{ username: string; name: string }>(`/api/transfers/recipient?username=${name}`) });
  const kobo = decToInt(amt, 2);
  const send = useMutation({ mutationFn: () => secure<{ reference: string }>('POST', '/api/transfers', { username: name, amountKobo: kobo, note, pin, idempotencyKey: key.get() }, true),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['wallet'] }); qc.invalidateQueries({ queryKey: ['tx'] }); go('done:' + r.reference); } });
  const reset = () => { key.renew(); send.reset(); };
  return (
    <Gate title="Send to Zenvora user" go={go}>
      <Item icon="user" title="Instant and free" sub="Money goes straight to their Zenvora balance" />
      <Input label="Their username" autoCapitalize="none" autoComplete="off" placeholder="username" value={name} onChange={(e) => { setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24)); reset(); }} />
      {who.data && <p className="rounded-2xl bg-emerald-500/10 p-3 font-bold">{who.data.name} · @{who.data.username}</p>}<Err>{who.isError && errorText(who.error)}</Err>
      <Input label="Amount (₦)" inputMode="decimal" value={amt} onChange={(e) => { setAmt(e.target.value.replace(/[^0-9.]/g, '')); reset(); }} />
      <Input label="Note (optional, they can see it)" maxLength={60} value={note} onChange={(e) => { setNote(e.target.value); reset(); }} />
      <Btn tone="acc" disabled={!who.data || !kobo || kobo === '0'} onClick={() => { setPin(''); setSheet(true); }}>Continue</Btn>
      {sheet && who.data && <Modal title="Confirm transfer" onClose={() => setSheet(false)}><p className="text-center text-4xl font-bold">{fmt(kobo!, 'NGN')}</p>
        <Panel className="flex flex-col gap-3 text-sm"><Row k="To" v={`${who.data.name} (@${who.data.username})`} />{note && <Row k="Note" v={note} />}</Panel>
        <Note>Check the name. A completed transfer cannot be reversed.</Note><PinInput value={pin} set={setPin} /><Err>{send.isError && errorText(send.error)}</Err>
        <Btn tone="acc" busy={send.isPending} disabled={pin.length < 4} onClick={() => send.mutate()}>Send money</Btn></Modal>}
    </Gate>
  );
}

export function ForgotPin({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState(''); const [password, setPassword] = useState(''); const [pin, setPin] = useState('');
  const start = useMutation({ mutationFn: () => post('/api/security/pin/forgot', {}) });
  const reset = useMutation({ mutationFn: () => secure('POST', '/api/security/pin/reset', { code, password, pin }, true), onSuccess: onDone });
  if (!start.isSuccess) return <div className="flex flex-col gap-3"><Note>We will email you a code. You will also need your account password. Withdrawals pause for a short safety period afterwards.</Note><Err>{start.isError && errorText(start.error)}</Err><Btn tone="acc" busy={start.isPending} onClick={() => start.mutate()}>Email me a code</Btn></div>;
  return <div className="flex flex-col gap-3">
    <Input label="Code from your email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(digits(e.target.value, 6))} />
    <Input label="Account password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
    <Input label="New PIN (4–6 digits)" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value, 6))} />
    <Err>{reset.isError && errorText(reset.error)}</Err><Btn tone="acc" busy={reset.isPending} disabled={code.length !== 6 || password.length < 10 || pin.length < 4} onClick={() => reset.mutate()}>Reset PIN</Btn></div>;
}
