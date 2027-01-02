import { db } from './db.js';
import { HttpError } from './http.js';

// Switches an admin can flip. Webhooks and reads are never blocked, so money already in flight still settles.
export const SERVICES: Record<string, { label: string; paths: string[] }> = {
  registration: { label: 'New sign-ups', paths: ['/api/auth/register'] },
  deposits: { label: 'New deposit accounts', paths: ['/api/virtual-account', '/api/virtual-account/confirm'] },
  withdrawals: { label: 'Naira withdrawals', paths: ['/api/withdrawals', '/api/withdrawals/otp'] },
  trading: { label: 'Buy and sell crypto', paths: ['/api/trades', '/api/trades/quote'] },
  bills: { label: 'Bill payments', paths: ['/api/bills'] },
  transfers: { label: 'Send to Zenvora users', paths: ['/api/transfers'] },
  crypto_send: { label: 'Send crypto', paths: ['/api/crypto-withdrawals'] },
};

export async function assertServiceOn(method: string, path: string) {
  if (method !== 'POST') return;
  const name = Object.keys(SERVICES).find((k) => SERVICES[k].paths.includes(path));
  if (!name) return;
  const [r] = await db()`select (value #>> '{}') as on from system_settings where key = ${'service.' + name}`;
  if (r?.on === '0') throw new HttpError(503, 'service_paused');
}
