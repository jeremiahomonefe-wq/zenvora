import { db } from './db';
import { HttpError } from './http';
export async function limit(key: string, max: number, windowSecs: number) {
  const [r] = await db()`select * from rl_hit(${key}, ${max}, ${windowSecs})`;
  if (!r.allowed) throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again later.', { retryAfter: r.retry_after });
}
