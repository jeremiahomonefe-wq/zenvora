import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import { env } from './env';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const hmac = (k: string, s: string) => createHmac('sha256', k).update(s).digest('hex');
export const randomToken = (n = 32) => randomBytes(n).toString('base64url');
export const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// Versioned field encryption (BVN, identity data, payout account numbers). `ctx` binds the value to its owner.
export function encryptField(plain: string, ctx: string) {
  const v = env.FIELD_KEY_CURRENT, iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', Buffer.from(env.FIELD_KEYS[v], 'base64'), iv);
  c.setAAD(Buffer.from(ctx));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
  return `v${v}.${iv.toString('base64url')}.${ct.toString('base64url')}`;
}
export function decryptField(s: string, ctx: string) {
  const [ver, iv, data] = s.split('.');
  const key = env.FIELD_KEYS[ver.slice(1)];
  if (!key) throw new Error('unknown_key_version');
  const raw = Buffer.from(data, 'base64url');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), Buffer.from(iv, 'base64url'));
  d.setAAD(Buffer.from(ctx)); d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
}
export const bvnIndex = (bvn: string) => hmac(env.BVN_INDEX_KEY, bvn); // lets us detect duplicate BVNs without decrypting

// Passwords and PINs: Argon2id (OWASP minimum parameters). PINs also get a server-side pepper because they are low entropy.
const base = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (p: string) => argon2.hash(p, base);
export const verifyPassword = (h: string, p: string) => argon2.verify(h, p).catch(() => false);
export const hashPin = (p: string) => argon2.hash(p, { ...base, secret: env.PIN_PEPPER });
export const verifyPin = (h: string, p: string) => argon2.verify(h, p, { secret: env.PIN_PEPPER }).catch(() => false);
let dummy: Promise<string> | undefined;
export const burnPasswordTime = async (p: string) => { const d = (dummy ??= hashPassword('zenvora-dummy')); await verifyPassword(await d, p); }; // equalises timing for unknown emails

export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const otpHash = (email: string, purpose: string, code: string) => hmac(env.OTP_PEPPER, `${email}:${purpose}:${code}`);
