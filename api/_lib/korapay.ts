// Korapay adapter. No local imports, so it can be tested with a fake fetch.
// Endpoints and fields follow Korapay's developer docs (payout, webhooks, checkout) and its OpenAPI spec.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type ProviderStatus = 'success' | 'processing' | 'failed' | 'not_found';
export type Disburse = { reference: string; amountMajor: string; narration: string; email: string; name: string; bank: string; account: string; notificationUrl?: string };

const mapStatus = (s: unknown): ProviderStatus => (s === 'success' ? 'success' : s === 'failed' ? 'failed' : 'processing');

export function korapay(cfg: { secret: string; base?: string; f?: typeof fetch; timeoutMs?: number }) {
  const base = cfg.base ?? 'https://api.korapay.com/merchant/api/v1';
  const f = cfg.f ?? fetch;
  async function call(method: string, path: string, body?: unknown) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 8000);
    try {
      const r = await f(base + path, { method, headers: { authorization: `Bearer ${cfg.secret}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
      let json: any = null;
      try { json = await r.json(); } catch { /* non-JSON body */ }
      return { http: r.status, json };
    } finally { clearTimeout(timer); }
  }
  return {
    name: 'korapay',
    async listBanks(): Promise<{ name: string; code: string }[]> {
      const r = await call('GET', '/misc/banks?countryCode=NG');
      if (r.http !== 200 || !Array.isArray(r.json?.data)) throw new Error('provider_error');
      return r.json.data.map((b: any) => ({ name: String(b.name).trim(), code: String(b.code).trim() }));
    },
    async resolveAccount(bank: string, account: string): Promise<{ accountName: string } | null> {
      const r = await call('POST', '/misc/banks/resolve', { bank, account, currency: 'NG' });
      if (r.http === 200 && r.json?.status && r.json?.data?.account_name) return { accountName: String(r.json.data.account_name) };
      if (r.http >= 400 && r.http < 500) return null;
      throw new Error('provider_error');
    },
    async initCharge(i: { reference: string; amountMajor: string; email: string; name: string; redirectUrl: string; notificationUrl: string }) {
      const r = await call('POST', '/charges/initialize', {
        reference: i.reference, amount: Number(i.amountMajor), currency: 'NGN', redirect_url: i.redirectUrl, notification_url: i.notificationUrl,
        customer: { name: i.name, email: i.email }, narration: 'Zenvora wallet top-up',
      });
      if (r.http === 200 && r.json?.status && r.json?.data?.checkout_url) return { outcome: 'ok' as const, checkoutUrl: String(r.json.data.checkout_url) };
      if (r.http >= 400 && r.http < 500 && r.http !== 408 && r.http !== 429) return { outcome: 'rejected' as const, detail: String(r.json?.message ?? '') };
      return { outcome: 'unknown' as const };
    },
    async verifyCharge(reference: string): Promise<{ status: ProviderStatus; amount?: unknown; currency?: string; fee?: unknown; raw?: unknown }> {
      const r = await call('GET', `/charges/${encodeURIComponent(reference)}`);
      if (r.http === 404) return { status: 'not_found' };
      if (r.http !== 200 || !r.json?.data) throw new Error('provider_error');
      const d = r.json.data;
      return { status: d.status === 'pending' ? 'processing' : mapStatus(d.status), amount: d.amount, currency: d.currency, fee: d.fee, raw: d };
    },
    // A timeout or 5xx is NEVER treated as failure: the payout may have been accepted. Callers must verify.
    async disburse(i: Disburse): Promise<{ outcome: 'accepted' | 'rejected' | 'unknown'; detail?: string }> {
      try {
        const r = await call('POST', '/transactions/disburse', {
          reference: i.reference, notification_url: i.notificationUrl,
          destination: { type: 'bank_account', amount: Number(i.amountMajor), currency: 'NGN', narration: i.narration, bank_account: { bank: i.bank, account: i.account }, customer: { name: i.name, email: i.email } },
        });
        if (r.http >= 200 && r.http < 300 && r.json?.status === true) return { outcome: 'accepted' };
        if (r.http >= 400 && r.http < 500 && r.http !== 408 && r.http !== 429 && r.json?.status === false) return { outcome: 'rejected', detail: String(r.json?.message ?? '') };
        return { outcome: 'unknown' };
      } catch { return { outcome: 'unknown' }; }
    },
    async verifyPayout(reference: string): Promise<{ status: ProviderStatus; amount?: unknown; raw?: unknown }> {
      const r = await call('GET', `/transactions/${encodeURIComponent(reference)}`);
      if (r.http === 404) return { status: 'not_found' };
      if (r.http !== 200 || !r.json?.data) throw new Error('provider_error');
      return { status: mapStatus(r.json.data.status), amount: r.json.data.amount, raw: r.json.data };
    },
  };
}

// Korapay signs ONLY the `data` object (HMAC-SHA256 with your secret key), hex encoded.
export function verifyKorapayWebhook(secret: string, body: any, signature: unknown): boolean {
  if (typeof signature !== 'string' || !body || typeof body.data !== 'object') return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(JSON.stringify(body.data)).digest('hex'));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
