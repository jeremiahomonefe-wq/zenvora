// Browser side of the encrypted channel (WebCrypto only). Use for auth, PIN, KYC and withdrawal calls.
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  u.forEach((c) => (s += String.fromCharCode(c)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};
const concat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) { out.set(x, o); o += x.length; }
  return out;
};

export type Channel = { sid: string; key: CryptoKey };

export async function openChannel(pinnedSpkiB64u: string, base = '/api', f: typeof fetch = fetch): Promise<Channel> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const cpub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const res = await f(`${base}/channel/handshake`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientPub: b64u(cpub) }),
  });
  if (!res.ok) throw new Error('handshake_failed');
  const r = await res.json();
  const spub = unb64u(r.serverPub);
  const salt = unb64u(r.salt);
  const vk = await crypto.subtle.importKey('spki', unb64u(pinnedSpkiB64u), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vk, unb64u(r.sig), concat(cpub, spub, salt, enc.encode(r.sid)));
  if (!ok) throw new Error('channel_untrusted');
  const peer = await crypto.subtle.importKey('raw', spub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, kp.privateKey, 256);
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: concat(enc.encode('zenvora-channel-v1'), enc.encode(r.sid)) },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  return { sid: r.sid, key };
}

const aad = (kind: string, method: string, path: string, ts: number, nonce: string, sid: string) =>
  enc.encode(`${kind}\n${method}\n${path}\n${ts}\n${nonce}\n${sid}`);

export async function secureFetch<T>(ch: Channel, method: string, path: string, data: unknown, headers: Record<string, string> = {}, f: typeof fetch = fetch): Promise<T> {
  const ts = Date.now();
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad('req', method, path, ts, nonce, ch.sid) }, ch.key, enc.encode(JSON.stringify(data ?? {})));
  const res = await f(path, {
    method,
    credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-zv-csrf': '1', ...headers },
    body: JSON.stringify({ v: 1, sid: ch.sid, ts, nonce, iv: b64u(iv), ct: b64u(ct) }),
  });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body?.error?.code ?? 'request_failed'), { status: res.status, detail: body?.error });
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(body.iv), additionalData: aad('res', method, path, ts, nonce, ch.sid) }, ch.key, unb64u(body.ct));
  return JSON.parse(dec.decode(pt));
}
