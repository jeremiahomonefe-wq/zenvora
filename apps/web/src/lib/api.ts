import { openChannel, secureFetch, type Channel } from './channel';

const PUB = ((import.meta.env.VITE_SERVER_SIGNING_PUBKEY as string | undefined) ?? '').trim();
let access: string | null = null;
let listener: (signedIn: boolean) => void = () => {};
let channel: Promise<Channel> | null = null, openedAt = 0;
let refreshing: Promise<string | null> | null = null;

// The access token lives in memory only. The refresh token is an HttpOnly cookie the page cannot read.
export const session = {
  onChange: (f: (s: boolean) => void) => { listener = f; },
  set(t: string | null) { access = t; listener(!!t); },
  async restore() { session.set(await refreshOnce()); },
};

function refreshOnce() {
  const call = () => fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'x-zv-csrf': '1' } })
    .then(async (r) => (r.ok ? ((await r.json()).accessToken as string) : null));
  // Refresh tokens rotate, so two tabs must take turns or the server treats the second as a replay.
  refreshing ??= (navigator.locks ? navigator.locks.request('zv_refresh', call) : call())
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

function chan() {
  if (!channel || Date.now() - openedAt > 25 * 60_000) {
    openedAt = Date.now();
    channel = openChannel(PUB).catch((e) => { channel = null; throw e; }); // share one handshake; retry after a failure
  }
  return channel;
}
export const warmChannel = () => { chan().catch(() => {}); };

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
    if (!r.ok) throw failure(r.status, body);
    return body as T;
  }
}

export async function logout() {
  const call = () => fetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers: { 'x-zv-csrf': '1', ...(access ? { authorization: `Bearer ${access}` } : {}) } });
  try {
    if ((await call()).status === 401) { const t = await refreshOnce(); if (t) { access = t; await call(); } } // expired token must still end the session
  } catch { /* offline: sign out locally */ }
  session.set(null);
}

export function device() {
  let fp = localStorage.getItem('zv_device');
  if (!fp) { fp = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('zv_device', fp); }
  const ua = navigator.userAgent;
  const label = `${/iPad|Tablet/.test(ua) ? 'Tablet' : /Mobi/.test(ua) ? 'Phone' : 'Computer'} · ${/Edg/.test(ua) ? 'Edge' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : /Firefox/.test(ua) ? 'Firefox' : 'Browser'}`;
  return { fp, label };
}

// The server sends a readable message with every error. These cover failures that happen in the browser.
const LOCAL: Record<string, string> = {
  handshake_failed: 'We could not start a secure connection. Please try again in a moment.',
  channel_untrusted: 'This connection could not be verified as secure. Do not continue. Contact support.',
};
export function errorText(e: unknown) {
  const err = e as ApiError;
  if (err?.detail?.message) return err.detail.message;
  if (LOCAL[err?.message]) return LOCAL[err.message];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You are offline. Check your internet connection.';
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) return 'We could not reach the server. Check your internet connection.';
  if (err?.status && err.status >= 500 || err instanceof SyntaxError) return 'The server is having a problem. Please try again shortly.';
  return 'Something went wrong. Please try again.';
}
/** Turns a failed response into an error that carries the server's message. */
export const failure = (status: number, body: any) => Object.assign(new Error(body?.error?.code ?? 'request_failed'), { status, detail: body?.error });

/** Plain authenticated POST (non-sensitive writes such as starting a deposit or a trade). */
export async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}), ...headers }, body: JSON.stringify(body ?? {}) });
    if (r.status === 401 && attempt === 0) { const t = await refreshOnce(); if (t) { access = t; continue; } session.set(null); }
    const j = await r.json();
    if (!r.ok) throw failure(r.status, j);
    return j as T;
  }
}

/** Download a file the API generates (statements). Uses the in-memory access token, so it works with the same sign-in. */
export async function download(path: string, filename: string) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { credentials: 'include', headers: access ? { authorization: `Bearer ${access}` } : {} });
    if (r.status === 401 && attempt === 0) { const t = await refreshOnce(); if (t) { access = t; continue; } session.set(null); }
    if (!r.ok) { const j = await r.json().catch(() => null); throw failure(r.status, j); }
    const url = URL.createObjectURL(await r.blob()), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); return;
  }
}
export async function put<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'PUT', credentials: 'include', headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}) }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw failure(r.status, j); return j as T;
}
export async function del<T>(path: string): Promise<T> {
  const r = await fetch(path, { method: 'DELETE', credentials: 'include', headers: access ? { authorization: `Bearer ${access}` } : {} });
  const j = await r.json(); if (!r.ok) throw failure(r.status, j); return j as T;
}
