import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';

export const Page = ({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) => (
  <div className="mx-auto w-full max-w-xl">
    <div className="mb-4 flex items-center gap-3">
      {onBack && <button onClick={onBack} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full bg-black/5 dark:bg-white/10"><Icon n="back" /></button>}
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
    </div>
    <div className="flex flex-col gap-4">{children}</div>
  </div>
);
export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`card min-w-0 ${className}`}>{children}</div>;
export const Btn = ({ tone = 'dark', busy, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'dark' | 'acc' | 'soft'; busy?: boolean }) => (
  <button {...p} disabled={p.disabled || busy} className={`pill ${tone === 'acc' ? 'pill-acc' : tone === 'soft' ? '!bg-black/5 !text-ink !shadow-none dark:!bg-white/10 dark:!text-white' : ''} ${p.className ?? ''}`}>{busy ? 'Please wait…' : children}</button>
);
export const Eye = ({ show, onClick }: { show: boolean; onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} className="grid h-11 w-11 flex-none place-items-center text-neutral-500"><Icon n={show ? 'eyeOff' : 'eye'} /></button>
);
export const Input = ({ label, hint, type, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) => {
  const [show, setShow] = useState(false), secret = type === 'password';
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">{label}
      <span className="relative flex">
        <input {...p} aria-label={label} type={secret && show ? 'text' : type} className={`h-14 w-full rounded-2xl border border-black/15 bg-transparent px-4 text-lg font-normal outline-none focus-visible:ring-2 focus-visible:ring-acc dark:border-white/20 ${secret ? 'pr-14' : ''}`} />
        {secret && <span className="absolute inset-y-0 right-1 flex items-center"><Eye show={show} onClick={() => setShow(!show)} /></span>}
      </span>
      {hint && <span className="text-xs font-normal text-neutral-500">{hint}</span>}
    </label>
  );
};
export const Select = ({ label, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) => (
  <label className="flex flex-col gap-1.5 text-sm font-medium">{label}
    <select {...p} className="h-14 w-full rounded-2xl border border-black/15 bg-transparent px-3 text-lg font-normal outline-none focus-visible:ring-2 focus-visible:ring-acc dark:border-white/20 dark:bg-night">{children}</select></label>
);
export const Err = ({ children }: { children?: ReactNode }) => (children ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{children}</p> : null);
export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-neutral-500">{children}</p>;
export const Row = ({ k, v, strong }: { k: string; v: ReactNode; strong?: boolean }) => <div className={`flex justify-between gap-4 ${strong ? 'font-semibold' : ''}`}><span className="text-neutral-500">{k}</span><span className="text-right">{v}</span></div>;
export const Skeleton = ({ className = 'h-20' }: { className?: string }) => <span aria-hidden className={`block animate-pulse rounded-2xl bg-black/[.07] dark:bg-white/10 ${className}`} />;
export const Spin = () => <div role="status" aria-label="Loading" className="mx-auto flex w-full max-w-xl flex-col gap-3 py-4"><Skeleton className="h-28" /><Skeleton /><Skeleton /></div>;
export const digits = (s: string, n: number) => s.replace(/\D/g, '').slice(0, n);

let openModals = 0;
/** Bottom sheet on phones, centred dialog on larger screens. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', key); document.body.style.overflow = 'hidden';
    // the back button closes the popup rather than leaving the screen
    openModals++;
    if (!history.state?.modal) history.pushState({ ...history.state, modal: true }, '');
    const pop = () => onClose(); addEventListener('popstate', pop);
    return () => { removeEventListener('keydown', key); removeEventListener('popstate', pop); document.body.style.overflow = '';
      openModals--; setTimeout(() => { if (!openModals && history.state?.modal) history.back(); }); };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 backdrop-blur-sm md:items-center md:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[2rem] bg-paper p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl dark:bg-night md:rounded-[2rem]">
        <div className="mb-4 flex items-center justify-between gap-3"><h2 className="text-xl font-bold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full bg-black/5 dark:bg-white/10"><Icon n="x" /></button></div>
        <div className="flex flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}
export const Amount = ({ value, onChange, unit = '₦', label }: { value: string; onChange: (v: string) => void; unit?: string; label: string }) => (
  <label className="card flex flex-col items-center gap-2 !py-7 text-sm text-neutral-500">{label}
    <span className="flex w-full items-baseline justify-center gap-1 text-ink dark:text-white"><span className="text-3xl font-semibold text-neutral-400">{unit}</span>
      <input aria-label={label} inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ''))} style={{ width: `${Math.max(1, value.length) + 0.5}ch` }} className="max-w-[80%] bg-transparent text-5xl font-bold tracking-tight outline-none" /></span>
  </label>
);

const COIN: Record<string, [string, string]> = { USDT: ['#26a17b', '₮'], USDC: ['#2775ca', '$'], BTC: ['#f7931a', '₿'], ETH: ['#627eea', 'Ξ'], BNB: ['#f3ba2f', 'B'], SOL: ['#14c38e', 'S'], TRX: ['#e50914', 'T'], TON: ['#0098ea', 'T'], LTC: ['#345d9d', 'Ł'], DOGE: ['#c2a633', 'Ð'], BCH: ['#8dc351', '₿'], NGN: ['#0a6d60', '₦'] };
export const Coin = ({ code, size = 'h-12 w-12 text-xl' }: { code: string; size?: string }) => <span aria-hidden className={`grid flex-none place-items-center rounded-full font-bold text-white ${size}`} style={{ background: COIN[code]?.[0] ?? '#555' }}>{COIN[code]?.[1] ?? code[0]}</span>;
export const Hero = ({ children }: { children: ReactNode }) => <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0f5e53] via-[#0a2f2a] to-[#050807] p-6 text-white shadow-lift">{children}</div>;
export const Segmented = ({ value, set, options }: { value: string; set: (v: string) => void; options: [string, string][] }) => (
  <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-full bg-black/5 p-1 dark:bg-white/10">{options.map(([k, v]) => <button type="button" key={k} onClick={() => set(k)} aria-pressed={value === k} className={`h-11 rounded-full text-sm font-semibold transition ${value === k ? 'bg-white text-ink shadow dark:bg-neutral-100' : 'text-neutral-500'}`}>{v}</button>)}</div>
);
export const Empty = ({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) => (
  <Card className="flex flex-col items-center gap-2 !py-8 text-center"><span className="grid h-14 w-14 place-items-center rounded-full bg-acc/10 text-acc"><Icon n={icon} className="h-6 w-6" /></span><b>{title}</b>{children && <Note>{children}</Note>}</Card>
);
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className="w-full rounded-2xl border border-black/15 bg-transparent p-4 text-base font-normal outline-none focus-visible:ring-2 focus-visible:ring-acc dark:border-white/20" />;
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <Btn tone="soft" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); })}><Icon n={done ? 'check' : 'copy'} />{done ? 'Copied' : label}</Btn>;
}
