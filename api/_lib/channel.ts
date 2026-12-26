import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';
import { db } from './db.js';
import { env } from './env.js';
import { HttpError, parse } from './http.js';
import { aadFor, aeadOpen, aeadSeal, serverHandshake, unwrapKey, wrapKey } from './channel-crypto.js';

const CHANNEL_TTL_MS = 30 * 60_000, MAX_SKEW_MS = 60_000;

export async function handshake(body: unknown) {
  const { clientPub } = parse(z.object({ clientPub: z.string().min(80).max(120) }), body);
  const signingKey = env.SERVER_SIGNING_KEY, wrapMaster = env.CHANNEL_WRAP_KEY;
  createPrivateKey(signingKey); // a broken server key is our fault: fail as a logged 500, not as a bad client key
  if (wrapMaster.length !== 32) throw new Error('CHANNEL_WRAP_KEY must be 32 bytes, base64');
  let h; try { h = serverHandshake(clientPub, signingKey); } catch { throw new HttpError(400, 'bad_key'); }
  const exp = new Date(Date.now() + CHANNEL_TTL_MS);
  await db()`insert into channel_sessions (id, key_wrapped, expires_at) values (${h.sid}, ${wrapKey(wrapMaster, h.key, h.sid)}, ${exp})`;
  return { ...h.response, expiresAt: exp.toISOString() };
}

const Envelope = z.object({ v: z.literal(1), sid: z.string().uuid(), ts: z.number().int(), nonce: z.string().min(16).max(64), iv: z.string().max(32), ct: z.string().max(450_000) });
export type Opened = { data: unknown; seal: (d: unknown) => { iv: string; ct: string } };

export async function openEnvelope(method: string, path: string, body: unknown): Promise<Opened> {
  const e = parse(Envelope, body);
  if (Math.abs(Date.now() - e.ts) > MAX_SKEW_MS) throw new HttpError(400, 'stale_request');
  const [s] = await db()`select key_wrapped from channel_sessions where id = ${e.sid} and expires_at > now()`;
  if (!s) throw new HttpError(401, 'channel_expired');
  const key = unwrapKey(env.CHANNEL_WRAP_KEY, Buffer.from(s.key_wrapped), e.sid);
  let plain: string;
  try { plain = aeadOpen(key, e.iv, e.ct, aadFor('req', method, path, e.ts, e.nonce, e.sid)); } catch { throw new HttpError(400, 'decrypt_failed'); }
  // Only a valid ciphertext can burn a nonce, so attackers cannot fill the table with junk.
  const fresh = await db()`insert into request_nonces (session_id, nonce, expires_at) values (${e.sid}, ${e.nonce}, now() + interval '5 minutes') on conflict do nothing returning nonce`;
  if (!fresh.length) throw new HttpError(409, 'replay');
  let data: unknown; try { data = JSON.parse(plain); } catch { throw new HttpError(400, 'invalid_request'); }
  return { data, seal: (d) => aeadSeal(key, JSON.stringify(d), aadFor('res', method, path, e.ts, e.nonce, e.sid)) };
}
