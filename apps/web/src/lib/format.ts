// Money in the browser is always a string of minor units. Never a float.
const DEC: Record<string, number> = { NGN: 2, USDT: 6, USDC: 6, BTC: 8 };
export const decimals = (asset: string) => DEC[asset] ?? 2;
const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function intToDec(minor: string | bigint | number, scale: number): string {
  const n = BigInt(minor), neg = n < 0n, s = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const int = scale ? s.slice(0, -scale) : s, frac = scale ? s.slice(-scale) : '';
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}
// "1,500.5" -> 150050 (scale 2). Returns null if it is not a valid amount with at most `scale` decimals.
export function decToInt(input: string, scale: number): string | null {
  const m = /^(\d{1,15})(?:\.(\d*))?$/.exec(input.replace(/[,\s]/g, ''));
  if (!m || (m[2] ?? '').length > scale) return null;
  return BigInt(m[1] + (m[2] ?? '').padEnd(scale, '0')).toString();
}
export function fmt(minor: string | bigint, asset: string): string {
  const d = decimals(asset), plain = intToDec(minor, d), [i, f = ''] = plain.split('.');
  if (asset === 'NGN') return `₦${group(i)}.${f.padEnd(2, '0')}`;
  return `${group(i)}.${f.replace(/0+$/, '').padEnd(2, '0')} ${asset}`;
}
export const lagos = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
export const uuid = () => crypto.randomUUID();
