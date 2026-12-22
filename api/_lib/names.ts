// Strict own-account rule: the bank's account name must contain every word of the shorter name (at least two words).
const words = (s: string) => new Set(s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1));
export function namesMatch(a: string, b: string) {
  const A = words(a), B = words(b);
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  return small.size >= 2 && [...small].every((t) => big.has(t));
}
