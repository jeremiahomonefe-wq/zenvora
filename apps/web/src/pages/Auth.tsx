import { startAuthentication } from '@simplewebauthn/browser';
import { failure } from '../lib/api';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Icon, Logo } from '../components/Icon';
import { Eye } from '../components/ui';
import { device, errorText, secure, session, warmChannel } from '../lib/api';

type Step = 'welcome' | 'signin' | 'register' | 'otp' | 'forgot' | 'reset';
const EMAIL = /^\S+@\S+\.\S+$/;

function Sheet({ title, onBack, children }: { title: string; onBack?: () => void; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-8">
      <div className="flex flex-col gap-4 rounded-[2rem] border border-white/10 bg-[#0f1413]/80 p-6 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center">
          {onBack ? <button onClick={onBack} aria-label="Back" className="grid h-11 w-11 place-items-center rounded-full bg-white/10"><Icon n="back" /></button> : <span className="w-11" />}
          <h2 className="flex-1 text-center text-lg font-semibold">{title}</h2><span className="w-11" />
        </div>
        {children}
      </div>
    </div>
  );
}
const Field = (p: React.InputHTMLAttributes<HTMLInputElement> & { icon: 'mail' | 'lock' | 'user'; label: string }) => {
  const { icon, label, type, ...rest } = p;
  const [show, setShow] = useState(false), secret = type === 'password';
  return (
    <label className="flex items-center gap-3 rounded-2xl border border-white/20 bg-black/30 px-4 focus-within:border-white">
      <Icon n={icon} className="h-5 w-5 text-white/70" />
      <input aria-label={label} placeholder={label} {...rest} type={secret && show ? 'text' : type} className="h-14 min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-white/40" />
      {secret && <Eye show={show} onClick={() => setShow(!show)} />}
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
    <div className="min-h-screen bg-[radial-gradient(120%_70%_at_50%_110%,#0f6a5e_0,#08201d_45%,#040807_75%)] text-neutral-100">
      {step === 'welcome' && (
        <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 px-6 py-8 md:max-w-xl">
          <div className="flex items-center gap-4 text-xl font-bold"><Logo className="text-white" />Zenvora</div>
          <h1 className="mt-auto text-5xl font-bold leading-none tracking-tight md:text-6xl">Start your crypto journey</h1>
          <p className="text-white/65">Hold, buy and cash out crypto in naira. Simple, fast and secured.</p>
          <div className="my-2 flex gap-2.5 text-xl">{([['send', 'Send'], ['globe', 'Discover'], ['trade', 'Trade']] as const).map(([i, l]) => <span key={l} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/10 px-4 py-2"><Icon n={i} />{l}</span>)}</div>
          <button className="pill !bg-white !text-black" onClick={() => go('register')}>Create account</button>
          <button className="h-12 font-semibold" onClick={() => go('signin')}>I already have an account</button>
        </div>
      )}
      {step === 'signin' && (
        <Sheet title="Sign in to Zenvora" onBack={() => go('welcome')}>
          <form onSubmit={onSignIn} className="flex flex-col gap-3">
            <Field icon="mail" label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} />
            <Field icon="lock" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {hint(!!email && !emailOk, 'Enter a full email address, like name@example.com.')}
            {hint(!!password && password.length < 10, 'Passwords have at least 10 characters.')}
            {msg}
            <button className="pill pill-acc" disabled={busy || !emailOk || password.length < 10}>{busy ? 'Signing in…' : 'Sign in'}</button>
            {'PublicKeyCredential' in window && <button type="button" className="h-12 rounded-full border border-white/25 font-semibold" disabled={busy} onClick={onPasskey}>Use fingerprint or Face ID</button>}
          </form>
          <button className="text-sm font-semibold text-acc-glow" onClick={() => go('forgot')}>Forgot password?</button>
          <p className="text-center text-sm text-white/60">New here? <button className="font-semibold text-white" onClick={() => go('register')}>Create account</button></p>
        </Sheet>
      )}
      {step === 'register' && (
        <Sheet title="Create your account" onBack={() => go('welcome')}>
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
        <Sheet title="Verification code" onBack={() => go('register')}>
          <form onSubmit={onVerify} className="flex flex-col gap-4">
            <p className="text-center text-white/65">Enter the 6-digit code sent to<br /><span className="text-white">{email}</span></p>
            {codeBoxes}{msg}{resendRow}
            <button className="pill pill-acc" disabled={busy || code.length !== 6}>{busy ? 'Verifying…' : 'Verify'}</button>
          </form>
        </Sheet>
      )}
      {step === 'forgot' && (
        <Sheet title="Reset password" onBack={() => go('signin')}>
          <form onSubmit={onForgot} className="flex flex-col gap-3">
            <Field icon="mail" label="Email address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} />
            {msg}<button className="pill pill-acc" disabled={busy || !emailOk}>Send code</button>
          </form>
        </Sheet>
      )}
      {step === 'reset' && (
        <Sheet title="Choose a new password" onBack={() => go('forgot')}>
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
