import { startAuthentication } from '@simplewebauthn/browser';
import { failure } from '../lib/api';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Icon, Logo } from '../components/Icon';
import { Art } from '../components/Screens';
import { device, errorText, secure, session, warmChannel } from '../lib/api';

type Step = 'welcome' | 'signin' | 'register' | 'otp' | 'forgot' | 'reset';
const EMAIL = /^\S+@\S+\.\S+$/;

function Sheet({ title, sub, onBack, action, children }: { title: string; sub: string; onBack: () => void; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-6 py-6">
      <div className="flex items-center justify-between"><button onClick={onBack} aria-label="Back" className="grid h-12 w-12 place-items-center rounded-full border border-white/15"><Icon n="back" /></button>{action}</div>
      <h1 className="mt-8 text-4xl font-extrabold tracking-tight">{title}</h1><p className="mt-1 text-white/50">{sub}</p>
      <div className="mt-8 flex flex-1 flex-col gap-4">{children}</div>
    </div>
  );
}
const Field = (p: React.InputHTMLAttributes<HTMLInputElement> & { icon: 'mail' | 'lock' | 'user'; label: string }) => {
  const { icon: _icon, label, type, ...rest } = p;
  const [show, setShow] = useState(false), secret = type === 'password';
  return (
    <label className="flex flex-col gap-2 text-sm font-medium text-white/80">{label}
      <span className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[.07] px-4 focus-within:border-acc-glow">
        <input aria-label={label} {...rest} type={secret && show ? 'text' : type} className="h-16 min-w-0 flex-1 bg-transparent text-lg font-semibold text-white outline-none" />
        {secret && <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="rounded-full bg-acc/25 px-4 py-2 text-sm font-semibold text-acc-glow">{show ? 'Hide' : 'Show'}</button>}
      </span>
    </label>
  );
};

export default function AuthFlow() {
  { const r = new URLSearchParams(location.search).get('ref'); if (r) sessionStorage.setItem('zv_ref', r); }
  const [step, setStep] = useState<Step>('welcome');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [code, setCode] = useState(''); const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);
  useEffect(warmChannel, []); // handshake early so the first sign-in is quick

  useEffect(() => { if (cooldown <= 0) return; const t = setTimeout(() => setCooldown(cooldown - 1), 1000); return () => clearTimeout(t); }, [cooldown]);
  useEffect(() => { if (step === 'otp' || step === 'reset') codeRef.current?.focus(); }, [step]);
  const go = (s: Step) => { setErr(''); setNote(''); setStep(s); };

  async function run(fn: () => Promise<void>) { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } }
  const finish = (r: { accessToken: string }) => session.set(r.accessToken);

  const onSignIn = (e: FormEvent) => { e.preventDefault(); run(async () => {
    try { finish(await secure('POST', '/api/auth/login', { email, password, device: device() })); }
    catch (x) { if ((x as Error).message === 'email_not_verified') { setCooldown(60); go('otp'); setNote('Verify your email to continue. We sent a new code.'); return; } throw x; }
  }); };
  const onPasskey = () => run(async () => {
    const call = async (path: string, body: object) => { const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw failure(r.status, j); return j; };
    const { options, challengeId } = await call('/api/auth/passkey/options', {});
    const response = await startAuthentication({ optionsJSON: options }).catch(() => null);
    if (!response) return setErr('Passkey sign-in was cancelled. You can use your password instead.');
    finish(await call('/api/auth/passkey/verify', { challengeId, response, device: device() }));
  });
  const onRegister = (e: FormEvent) => { e.preventDefault(); run(async () => {
    const ref = new URLSearchParams(location.search).get('ref') ?? sessionStorage.getItem('zv_ref');
    await secure('POST', '/api/auth/register', { email, password, ...(ref && /^[A-Za-z0-9]{6,12}$/.test(ref) ? { ref } : {}) }); setCooldown(60); go('otp');
  }); };
  const onVerify = (e: FormEvent) => { e.preventDefault(); run(async () => { finish(await secure('POST', '/api/auth/verify-email', { email, password, code, device: device() })); }); };
  const onForgot = (e: FormEvent) => { e.preventDefault(); run(async () => { await secure('POST', '/api/auth/password/forgot', { email }); setCooldown(60); go('reset'); setNote('If that email has an account, a code is on its way.'); }); };
  const onReset = (e: FormEvent) => { e.preventDefault(); run(async () => { await secure('POST', '/api/auth/password/reset', { email, code, newPassword }); setPassword(''); setCode(''); go('signin'); setNote('Password updated. Sign in with the new one.'); }); };
  const resend = () => run(async () => { await secure('POST', step === 'reset' ? '/api/auth/password/forgot' : '/api/auth/login', step === 'reset' ? { email } : { email, password, device: device() }).catch((x) => { if ((x as Error).message !== 'email_not_verified') throw x; }); setCooldown(60); });

  const msg = (<>{note && <p className="text-sm text-acc-glow" role="status">{note}</p>}{err && <p className="text-sm text-red-300" role="alert">{err}</p>}</>);
  const emailOk = EMAIL.test(email);
  const hint = (show: boolean, text: string) => show && <p className="text-sm text-white/60">{text}</p>;
  const codeBoxes = (
    <div className="relative" onClick={() => codeRef.current?.focus()}>
      <div className="grid grid-cols-6 gap-2" aria-hidden>{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={`grid h-16 place-items-center rounded-2xl border text-2xl font-semibold ${i === code.length ? 'border-white' : 'border-white/20'}`}>{code[i] ?? ''}</div>)}</div>
      <input ref={codeRef} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="6-digit code" className="absolute inset-0 opacity-0" />
    </div>
  );
  const resendRow = <p className="text-center text-sm text-white/60">{cooldown > 0 ? `Resend code in ${cooldown}s` : <button type="button" onClick={resend} className="font-semibold text-acc-glow">Resend code</button>}</p>;

  return (
    <div className="dark min-h-screen bg-[radial-gradient(110%_55%_at_50%_0%,#0b3b34_0,#000_70%)] text-neutral-100">
      {step === 'welcome' && (
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-6 py-8">
          <div className="flex items-center gap-4 text-xl font-extrabold"><Logo className="text-white" />Zenvora</div>
          <div className="flex flex-1 items-center justify-center"><Art /></div>
          <h1 className="mb-8 text-center text-5xl font-extrabold leading-[1.05] tracking-tight">Money and crypto,<br />one place</h1>
          <button className="pill !bg-white !text-black" onClick={() => go('register')}>Create account</button>
          <button className="pill mt-3 !border !border-white/15 !bg-white/10 !text-white" onClick={() => go('signin')}>Log in</button>
          <p className="mt-4 text-center text-xs text-white/40">By creating an account you agree to our Terms and Privacy Policy.</p>
        </div>
      )}
      {step === 'signin' && (
        <Sheet title="Let’s log in!" sub="Ready to manage your money?" onBack={() => go('welcome')} action={<button onClick={() => go('register')} className="rounded-full bg-white/10 px-5 py-3 text-sm font-semibold">Create account</button>}>
          <form onSubmit={onSignIn} className="flex flex-col gap-3">
            <Field icon="mail" label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} />
            <Field icon="lock" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {hint(!!email && !emailOk, 'Enter a full email address, like name@example.com.')}
            {hint(!!password && password.length < 10, 'Passwords have at least 10 characters.')}
            {msg}
            <button className="pill pill-acc" disabled={busy || !emailOk || password.length < 10}>{busy ? 'Signing in…' : 'Proceed'}</button>
            {'PublicKeyCredential' in window && <button type="button" className="h-12 rounded-full border border-white/25 font-semibold" disabled={busy} onClick={onPasskey}>Use fingerprint or Face ID</button>}
          </form>
          <button className="text-sm font-semibold text-acc-glow" onClick={() => go('forgot')}>Forgot password?</button>
        </Sheet>
      )}
      {step === 'register' && (
        <Sheet title="Create account" sub="It takes about a minute." onBack={() => go('welcome')} action={<button onClick={() => go('signin')} className="rounded-full bg-white/10 px-5 py-3 text-sm font-semibold">Log in</button>}>
          <form onSubmit={onRegister} className="flex flex-col gap-3">
            <Field icon="mail" label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} />
            <Field icon="lock" label="Password (10+ characters)" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {hint(!!email && !emailOk, 'Enter a full email address, like name@example.com.')}
            {hint(!!password && password.length < 10, `Add ${10 - password.length} more characters to your password.`)}
            {msg}
            <button className="pill pill-acc" disabled={busy || !emailOk || password.length < 10}>{busy ? 'Creating…' : 'Continue'}</button>
          </form>
          <p className="text-center text-xs text-white/50">By continuing you agree to the Terms of Use and Privacy Policy.</p>
        </Sheet>
      )}
      {step === 'otp' && (
        <Sheet title="Check your email" sub="One code and you’re in." onBack={() => go('register')}>
          <form onSubmit={onVerify} className="flex flex-col gap-4">
            <p className="text-center text-white/65">Enter the 6-digit code sent to<br /><span className="text-white">{email}</span></p>
            {codeBoxes}{msg}{resendRow}
            <button className="pill pill-acc" disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Verify'}</button>
          </form>
        </Sheet>
      )}
      {step === 'forgot' && (
        <Sheet title="Reset password" sub="We’ll email you a code." onBack={() => go('signin')}>
          <form onSubmit={onForgot} className="flex flex-col gap-3">
            <Field icon="mail" label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} />
            {msg}<button className="pill pill-acc" disabled={busy || !emailOk}>Send code</button>
          </form>
        </Sheet>
      )}
      {step === 'reset' && (
        <Sheet title="New password" sub="Pick one you don’t use elsewhere." onBack={() => go('forgot')}>
          <form onSubmit={onReset} className="flex flex-col gap-4">
            {codeBoxes}
            <Field icon="lock" label="New password (10+ characters)" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            {msg}{resendRow}
            <button className="pill pill-acc" disabled={busy || code.length !== 6 || newPassword.length < 10}>Update password</button>
          </form>
        </Sheet>
      )}
    </div>
  );
}
