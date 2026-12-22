import { openChannel, secureFetch, type Channel } from './channel';

const PUB = import.meta.env.VITE_SERVER_SIGNING_PUBKEY as string;
let access: string | null = null;
let listener: (signedIn: boolean) => void = () => {};
let channel: Channel | null = null, openedAt = 0;
let refreshing: Promise<string | null> | null = null;

// The access token lives in memory only. The refresh token is an HttpOnly cookie the page cannot read.
export const session = {
  onChange: (f: (s: boolean) => void) => { listener = f; },
  set(t: string | null) { access = t; listener(!!t); },
  async restore() { session.set(await refreshOnce()); },
};

function refreshOnce() {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'x-zv-csrf': '1' } })
    .then(async (r) => (r.ok ? ((await r.json()).accessToken as string) : null))
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function chan() {
  if (!channel || Date.now() - openedAt > 25 * 60_000) { channel = await openChannel(PUB); openedAt = Date.now(); }
  return channel;
}

export type ApiError = Error & { status?: number; detail?: { code: string; message: string; fields?: string[] } };

/** Encrypted request (auth, PIN, KYC, withdrawal routes). */
export async function secure<T>(method: string, path: string, data: unknown, authed = false, token?: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await secureFetch<T>(await chan(), method, path, data, token ? { authorization: `Bearer ${token}` } : authed && access ? { authorization: `Bearer ${access}` } : {});
    } catch (e) {
      const err = e as ApiError;
      if (attempt === 0 && ['channel_expired', 'stale_request'].includes(err.message)) { channel = null; continue; }
      if (attempt === 0 && authed && !token && err.status === 401) {
        const t = await refreshOnce();
        if (t) { access = t; continue; }
        session.set(null);
      }
      throw err;
    }
  }
}

/** Plain authenticated request (non-sensitive reads). */
export async function get<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { credentials: 'include', headers: access ? { authorization: `Bearer ${access}` } : {} });
    if (r.status === 401 && attempt === 0) {
      const t = await refreshOnce();
      if (t) { access = t; continue; }
      session.set(null);
    }
    const body = await r.json();
    if (!r.ok) throw Object.assign(new Error(body?.error?.code ?? 'request_failed'), { status: r.status, detail: body?.error });
    return body as T;
  }
}

export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers: { 'x-zv-csrf': '1', ...(access ? { authorization: `Bearer ${access}` } : {}) } }).catch(() => {});
  session.set(null);
}

export function device() {
  let fp = localStorage.getItem('zv_device');
  if (!fp) { fp = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('zv_device', fp); }
  const ua = navigator.userAgent;
  const label = `${/iPad|Tablet/.test(ua) ? 'Tablet' : /Mobi/.test(ua) ? 'Phone' : 'Computer'} · ${/Edg/.test(ua) ? 'Edge' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : /Firefox/.test(ua) ? 'Firefox' : 'Browser'}`;
  return { fp, label };
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Email or password is incorrect.', invalid_code: 'That code is wrong or has expired.',
  rate_limited: 'Too many attempts. Please wait and try again.', resend_cooldown: 'Wait a minute before asking for another code.',
  account_locked: 'Too many failed attempts. Try again in 30 minutes.', account_restricted: 'This account is restricted. Contact support.',
  username_taken: 'That username is taken.', pin_invalid: 'Incorrect PIN.', pin_locked: 'PIN locked after too many attempts.',
  current_pin_required: 'Enter your current PIN.', invalid_request: 'Check the highlighted details and try again.',
  channel_untrusted: 'Secure connection could not be verified. Do not continue.', replay: 'Please try again.',
};
export const errorText = (e: unknown) => MESSAGES[(e as Error)?.message] ?? 'Something went wrong. Please try again.';

/** Plain authenticated POST (non-sensitive writes such as starting a deposit or a trade). */
export async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}), ...headers }, body: JSON.stringify(body ?? {}) });
    if (r.status === 401 && attempt === 0) { const t = await refreshOnce(); if (t) { access = t; continue; } session.set(null); }
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status, detail: j?.error });
    return j as T;
  }
}
Object.assign(MESSAGES, {
  below_minimum: 'That is below the minimum amount.', insufficient_funds: 'Your balance is not enough for this.', daily_limit_exceeded: 'This is above your daily limit.',
  payout_restricted: 'Withdrawals are paused for a short time after a security change.', payout_account_cooling_off: 'This account is still in its safety waiting period.',
  crypto_address_cooling_off: 'This address is still in its safety waiting period.', quote_invalid: 'That price expired. Get a new quote.', asset_disabled: 'This asset is not switched on yet.',
  quote_unavailable: 'Pricing is unavailable right now. Try again shortly.', kyc_required: 'Verify your identity first (Settings).', account_name_mismatch: 'The account name must match your verified name.',
  account_not_found: 'We could not find that account.', identity_mismatch: 'Those details do not match the BVN record.', bvn_not_found: 'We could not find that BVN.',
  bvn_in_use: 'This BVN is already linked to another account.', kyc_unavailable: 'Verification is unavailable right now. Try again shortly.', invalid_address: 'That address is not valid for this network.',
  address_exists: 'You already saved this address.', account_exists: 'You already saved this account.', provider_unavailable: 'The payment provider did not respond. Please try again.',
  already_verified: 'You are already verified.', forbidden: 'You do not have permission for that.',
});

/** Download a file the API generates (statements). Uses the in-memory access token, so it works with the same sign-in. */
export async function download(path: string, filename: string) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { credentials: 'include', headers: access ? { authorization: `Bearer ${access}` } : {} });
    if (r.status === 401 && attempt === 0) { const t = await refreshOnce(); if (t) { access = t; continue; } session.set(null); }
    if (!r.ok) { const j = await r.json().catch(() => null); throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status }); }
    const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); return;
  }
}
export async function put<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'PUT', credentials: 'include', headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}) }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status }); return j as T;
}
export async function del<T>(path: string): Promise<T> {
  const r = await fetch(path, { method: 'DELETE', credentials: 'include', headers: access ? { authorization: `Bearer ${access}` } : {} });
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j?.error?.code ?? 'request_failed'), { status: r.status }); return j as T;
}
Object.assign(MESSAGES, { closure_blocked: 'Finish your open transactions and withdraw your balance first.', already_requested: 'You already have a request waiting for review.', selfie_no_match: 'Your photo did not match the BVN record. Try again in good light.', bad_image: 'We could not read that photo. Use good light and face the camera.', range_too_long: 'Choose a period of up to 12 months.', range_too_large: 'That period has too many transactions. Choose a shorter one.', too_many_alerts: 'You can have up to 10 active alerts.', conversation_closed: 'This conversation is closed. Please start a new one.', statement_reconciliation_failed: 'We could not produce a statement that reconciles. Please contact support.', price_unavailable: 'Prices are unavailable right now.' });
