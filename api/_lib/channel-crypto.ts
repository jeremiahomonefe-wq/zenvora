// Pure crypto for the encrypted channel. No database, no env: easy to test.
// Handshake: ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM key. The server signs the transcript with a
// long-lived ECDSA key whose PUBLIC half is pinned in the web app, so a network attacker cannot
// substitute their own key. TLS is still mandatory; this layer adds integrity and replay binding.
import { createECDH, createPrivateKey, createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID, sign } from 'node:crypto';

export const INFO = 'zenvora-channel-v1';
export const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
export const unb64u = (s: string) => Buffer.from(s, 'base64url');

export function serverHandshake(clientPubB64u: string, signingKeyPem: string) {
  const cpub = unb64u(clientPubB64u);
  if (cpub.length !== 65 || cpub[0] !== 4) throw new Error('bad_client_key');
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const secret = ecdh.computeSecret(cpub); // throws if the point is not on the curve
  const sid = randomUUID();
  const salt = randomBytes(32);
  const spub = ecdh.getPublicKey();
  const key = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.concat([Buffer.from(INFO), Buffer.from(sid)]), 32));
  const sig = sign('sha256', Buffer.concat([cpub, spub, salt, Buffer.from(sid)]), {
    key: createPrivateKey(signingKeyPem),
    dsaEncoding: 'ieee-p1363',
  });
  return { sid, key, response: { sid, serverPub: b64u(spub), salt: b64u(salt), sig: b64u(sig) } };
}

export const aadFor = (kind: 'req' | 'res', method: string, path: string, ts: number, nonce: string, sid: string) =>
  Buffer.from(`${kind}\n${method}\n${path}\n${ts}\n${nonce}\n${sid}`);

export function aeadSeal(key: Buffer, plaintext: string, aad: Buffer) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return { iv: b64u(iv), ct: b64u(ct) };
}

export function aeadOpen(key: Buffer, ivB64u: string, ctB64u: string, aad: Buffer) {
  const raw = unb64u(ctB64u);
  if (raw.length < 17) throw new Error('decrypt_failed');
  const d = createDecipheriv('aes-256-gcm', key, unb64u(ivB64u));
  d.setAAD(aad);
  d.setAuthTag(raw.subarray(raw.length - 16));
  try {
    return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
  } catch {
    throw new Error('decrypt_failed');
  }
}

// Wrap a session key at rest with the server master key (bound to the session id).
export function wrapKey(masterKey: Buffer, key: Buffer, sid: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', masterKey, iv);
  c.setAAD(Buffer.from(sid));
  const ct = Buffer.concat([c.update(key), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function unwrapKey(masterKey: Buffer, blob: Buffer, sid: string) {
  const d = createDecipheriv('aes-256-gcm', masterKey, blob.subarray(0, 12));
  d.setAAD(Buffer.from(sid));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
