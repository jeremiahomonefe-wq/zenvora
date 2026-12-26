import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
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
export const Spin = () => <p className="py-10 text-center text-neutral-500" role="status">Loading…</p>;
export const digits = (s: string, n: number) => s.replace(/\D/g, '').slice(0, n);
