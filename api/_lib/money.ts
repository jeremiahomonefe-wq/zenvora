// All money inside Zenvora is a bigint count of minor units (kobo). Decimal strings only appear at provider edges.
export function parseKobo(v: unknown): bigint {
  const s = typeof v === 'number' ? v.toFixed(2) : String(v);
  const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error('invalid_amount');
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}
export const toMajor = (k: bigint) => `${k / 100n}.${(k % 100n).toString().padStart(2, '0')}`;

// Asset precision (mirrors the `assets` table). Crypto amounts are bigint counts of the smallest unit too.
// Naira and the stablecoins are fixed; every other coin is kept to 8 decimal places.
const FIXED: Record<string, number> = { NGN: 2, USDT: 6, USDC: 6 };
export const DECIMALS: Record<string, number> = new Proxy(FIXED, {
  get: (t, c) => (typeof c !== 'string' ? undefined : t[c] ?? (/^[A-Z0-9]{2,10}$/.test(c) ? 8 : undefined)),
  has: (t, c) => typeof c === 'string' && /^[A-Z0-9]{2,10}$/.test(c),
});
// Decimal string in major units -> smallest units. Extra digits are floored, so we never credit more than quoted.
export function parseUnits(v: unknown, decimals: number): bigint {
  const m = /^(\d{1,24})(?:\.(\d+))?$/.exec(String(v));
  if (!m) throw new Error('invalid_amount');
  return BigInt(m[1] + (m[2] ?? '').slice(0, decimals).padEnd(decimals, '0'));
}
export function formatUnits(n: bigint, decimals: number): string {
  if (!decimals) return n.toString();
  const s = n.toString().padStart(decimals + 1, '0');
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}
