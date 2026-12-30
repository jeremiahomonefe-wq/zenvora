import { waitUntil } from '@vercel/functions';

/** Finishes work after the response has gone out, so nobody waits for it. */
export function later(p: Promise<unknown>) {
  const safe = p.catch(() => {});
  try { waitUntil(safe); } catch { /* outside Vercel the process stays alive anyway */ }
}
