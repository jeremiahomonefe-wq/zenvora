import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Btn, Coin, Err, Modal } from './ui';

export const Panel = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`card !p-4 ${className}`}>{children}</div>;
export function Item({ icon, title, sub, right, onClick, tint }: { icon: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; onClick?: () => void; tint?: boolean }) {
  const inner = (<><span className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-acc/10 text-acc">{typeof icon === 'string' ? <Icon n={icon} /> : icon}</span>
    <span className="min-w-0 flex-1"><b className="block truncate">{title}</b>{sub && <small className="block text-neutral-500">{sub}</small>}</span>{right ?? (onClick && <Icon n="chevron" className="h-4 w-4 flex-none text-neutral-400" />)}</>);
  const cls = `card flex w-full items-center gap-3 !p-4 text-left ${tint ? '!bg-acc/10' : ''}`;
  return onClick ? <button type="button" onClick={onClick} className={cls}>{inner}</button> : <div className={cls}>{inner}</div>;
}
export const Round = ({ icon, label, onClick, active }: { icon: string; label: string; onClick: () => void; active?: boolean }) => (
  <button type="button" onClick={onClick} className="flex flex-col items-center gap-2 text-xs font-semibold"><span className={`grid h-16 w-16 place-items-center rounded-3xl ${active ? 'bg-acc text-white shadow-lift' : 'bg-black/5 dark:bg-white/10'}`}><Icon n={icon} className="h-6 w-6" /></span>{label}</button>
);

/** On-screen number pad. A normal keyboard still works on desktop. */
export function Keypad({ value, onChange, places = 2 }: { value: string; onChange: (v: string) => void; places?: number }) {
  const press = (k: string) => {
    if (k === '⌫') return onChange(value.slice(0, -1));
    const next = k === '.' && !value ? '0.' : value === '0' && k !== '.' ? k : value + k;
    if (new RegExp(`^\\d{0,10}(\\.\\d{0,${places}})?$`).test(next)) onChange(next);
  };
  const ref = useRef(press); ref.current = press;
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest('input,textarea,select')) return; const k = e.key === 'Backspace' ? '⌫' : e.key; if (/^[\d.⌫]$/.test(k)) ref.current(k); };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, []);
  return <div className="grid grid-cols-3 gap-2">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map((k) => <button type="button" key={k} aria-label={k === '⌫' ? 'Delete' : k} onClick={() => press(k)} className="h-14 rounded-2xl bg-white text-2xl font-semibold shadow-sm active:scale-95 dark:bg-white/10">{k}</button>)}</div>;
}

export function Qr({ text }: { text: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { import('qrcode').then((m) => m.default.toDataURL(text, { width: 480, margin: 1 })).then(setSrc).catch(() => setSrc('')); }, [text]);
  return src ? <img src={src} alt={`QR code for ${text}`} className="h-52 w-52 rounded-2xl" /> : <span className="h-52 w-52 animate-pulse rounded-2xl bg-black/10" />;
}

// Uses the browser's own barcode reader where it exists (mostly Android Chrome).
export const canScan = () => 'BarcodeDetector' in window;
export function Scanner({ onClose, onResult }: { onClose: () => void; onResult: (v: string) => void }) {
  const video = useRef<HTMLVideoElement>(null); const [err, setErr] = useState('');
  useEffect(() => {
    let stream: MediaStream | undefined, timer: any, gone = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        video.current!.srcObject = stream;
        const det = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        timer = setInterval(async () => { const [hit] = await det.detect(video.current!).catch(() => []); if (hit) onResult(String(hit.rawValue).replace(/^\w+:/, '').split('?')[0]); }, 400);
      } catch { setErr('We could not open your camera. Paste the address instead.'); }
    })();
    return () => { gone = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return <Modal title="Scan address" onClose={onClose}><video ref={video} autoPlay muted playsInline className="aspect-square w-full rounded-3xl bg-black object-cover" /><Err>{err}</Err></Modal>;
}

export function CoinPicker({ value, options, set }: { value: string; options: string[]; set: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  return (<><button type="button" disabled={options.length < 2} onClick={() => setOpen(true)} className="flex h-12 flex-none items-center gap-2 rounded-full bg-black/5 pl-2 pr-4 font-bold dark:bg-white/10"><Coin code={value} size="h-8 w-8 text-sm" />{value}{options.length > 1 && <Icon n="chevron" className="h-3 w-3 rotate-90" />}</button>
    {open && <Modal title="Choose a coin" onClose={() => setOpen(false)}>{options.map((o) => <Item key={o} icon={<Coin code={o} />} title={o} onClick={() => { set(o); setOpen(false); }} />)}</Modal>}</>);
}
export const Next = ({ children, ...p }: Parameters<typeof Btn>[0]) => <div className="sticky bottom-20 z-[5] md:bottom-4"><Btn tone="acc" {...p}>{children}</Btn></div>;
