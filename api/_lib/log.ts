// Anything whose key looks sensitive is replaced before it can reach logs.
const SENSITIVE = /bvn|password|otp|pin|token|authorization|cookie|secret|account_?number|private|^key$|^iv$|^ct$|code/i;
export const redact = (v: unknown, depth = 0): unknown =>
  depth > 5 ? '[deep]'
  : Array.isArray(v) ? v.map((x) => redact(x, depth + 1))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE.test(k) ? '[redacted]' : redact(x, depth + 1)]))
  : v;
export const log = (level: 'info' | 'warn' | 'error', msg: string, meta: object = {}) =>
  console[level](JSON.stringify({ level, msg, t: new Date().toISOString(), ...(redact(meta) as object) }));
