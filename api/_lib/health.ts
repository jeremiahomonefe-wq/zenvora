import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { VercelResponse } from '@vercel/node';
import { db } from './db.js';
import { env } from './env.js';

// Setup diagnostics. Reports only ok / a short reason, never a value.
export async function health(res: VercelResponse, authorised: boolean) {
  // Outsiders learn only up or down. Details need the CRON_SECRET.
  if (!authorised) { try { await db()`select 1`; return res.status(200).json({ status: 'up' }); } catch { return res.status(503).json({ status: 'down' }); } }
  const checks: Record<string, string> = {};
  const run = async (name: string, f: () => unknown) => {
    try { await f(); checks[name] = 'ok'; }
    catch (e: any) { checks[name] = String(e?.message ?? '').startsWith('Missing env') ? 'missing' : String(e?.code ?? 'invalid'); }
  };
  const need = (ok: boolean) => { if (!ok) throw new Error('invalid'); };
  await run('APP_ORIGIN', () => need(new URL(env.APP_ORIGIN).origin === env.APP_ORIGIN));
  await run('ACCESS_JWT_SECRET', () => env.ACCESS_JWT_SECRET);
  await run('CHANNEL_WRAP_KEY', () => need(env.CHANNEL_WRAP_KEY.length === 32));
  await run('OTP_PEPPER', () => env.OTP_PEPPER);
  await run('RESEND_API_KEY', () => env.RESEND_API_KEY);
  await run('MAIL_FROM', () => env.MAIL_FROM);
  await run('SERVER_SIGNING_KEY', () => createPrivateKey(env.SERVER_SIGNING_KEY));
  await run('signing_key_pair', () => need(createPublicKey(createPrivateKey(env.SERVER_SIGNING_KEY)).export({ type: 'spki', format: 'der' }).toString('base64url') === process.env.VITE_SERVER_SIGNING_PUBKEY?.trim()));
  for (const k of ['SAFEHAVEN_CLIENT_ID', 'SAFEHAVEN_PRIVATE_KEY', 'SAFEHAVEN_BASE_URL', 'SAFEHAVEN_ACCOUNT_NUMBER', 'SAFEHAVEN_WEBHOOK_TOKEN', 'BREET_APP_ID', 'BREET_APP_SECRET', 'BREET_ENV', 'BREET_PIN', 'BREET_WEBHOOK_SECRET'] as const) await run(k, () => env[k]);
  await run('safehaven_sign_in', async () => (await import('./providers.js')).bank().listBanks());
  await run('database', () => db()`select 1`);
  await run('migrations', () => db()`select 'rate_limits'::regclass, 'channel_sessions'::regclass, 'users'::regclass, 'auth_otps'::regclass, 'api_logs'::regclass, 'webauthn_credentials'::regclass, 'team_alerts'::regclass, 'transaction_notes'::regclass, 'reserved_accounts'::regclass, 'identity_checks'::regclass, 'fraud_flags'::regclass`);
  await run('password_hashing', async () => (await import('./secrets.js')).hashPassword('health-check'));
  return res.status(Object.values(checks).every((v) => v === 'ok') ? 200 : 503).json(checks);
}
