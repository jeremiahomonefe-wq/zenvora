import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';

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
// The native library is loaded on first use, so a problem loading it can only affect routes that hash or check secrets.
let argonMod: Promise<any> | undefined;
const argon = () => (argonMod ??= import('argon2').then((m: any) => m.default ?? m));
const base = { type: 2 /* argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = async (p: string): Promise<string> => (await argon()).hash(p, base);
export const verifyPassword = async (h: string, p: string): Promise<boolean> => { const a = await argon(); try { return await a.verify(h, p); } catch { return false; } };
export const hashPin = async (p: string): Promise<string> => (await argon()).hash(p, { ...base, secret: env.PIN_PEPPER });
export const verifyPin = async (h: string, p: string): Promise<boolean> => { const a = await argon(); try { return await a.verify(h, p, { secret: env.PIN_PEPPER }); } catch { return false; } };
let dummy: Promise<string> | undefined;
export const burnPasswordTime = async (p: string) => { const d = (dummy ??= hashPassword('zenvora-dummy')); await verifyPassword(await d, p); }; // equalises timing for unknown emails

export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const otpHash = (email: string, purpose: string, code: string) => hmac(env.OTP_PEPPER, `${email}:${purpose}:${code}`);
