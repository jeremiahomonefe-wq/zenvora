// Bitnob Business API adapter (https://api.bitnob.com). No local imports, so it can be tested with a fake fetch.
// Auth, trading orders, idempotency and webhook signing follow Bitnob's published docs. The quote path
// (POST /api/trading/quotes) and the quote response field names are taken from the Create Quote page: confirm in sandbox.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type OrderOutcome = {
  outcome: 'filled' | 'pending' | 'failed_order' | 'rejected' | 'unknown';
  orderId?: string; detail?: string;
};
export type WithdrawOutcome = { outcome: 'pending' | 'completed' | 'failed' | 'rejected' | 'unknown'; detail?: string };
export type Quote = { id: string; price: string; expiresAt: string; sendQuantity?: string; receiveQuantity: string; receiveCurrency: string };

export function bitnob(cfg: { clientId: string; secret: string; base?: string; f?: typeof fetch; timeoutMs?: number; now?: () => number }) {
  const base = cfg.base ?? 'https://api.bitnob.com';
  const f = cfg.f ?? fetch;
  async function call(method: string, path: string, body?: unknown) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const ts = String(Math.floor((cfg.now ?? Date.now)() / 1000));
    const nonce = randomBytes(16).toString('hex');
    const sig = createHmac('sha256', cfg.secret).update(`${cfg.clientId}:${ts}:${nonce}:${raw}`).digest('hex'); // CLIENT_ID:TIMESTAMP:NONCE:BODY
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 8000);
    try {
      const r = await f(base + path, { method, headers: { 'content-type': 'application/json', 'X-Auth-Client': cfg.clientId, 'X-Auth-Timestamp': ts, 'X-Auth-Nonce': nonce, 'X-Auth-Signature': sig }, body: raw || undefined, signal: ctl.signal });
      let json: any = null;
      try { json = await r.json(); } catch { /* non-JSON */ }
      return { http: r.status, json };
    } finally { clearTimeout(timer); }
  }
  return {
    name: 'bitnob',
    async createQuote(i: { base: string; quote: string; side: 'buy' | 'sell'; quantity: string }): Promise<Quote> {
      const r = await call('POST', '/api/trading/quotes', { base_currency: i.base, quote_currency: i.quote, side: i.side, quantity: i.quantity });
      const d = r.json?.data?.quote ?? r.json?.data ?? r.json;
      if (r.http < 200 || r.http >= 300 || !d?.id || !d?.price || !d?.expires_at || !d?.receive_quantity) throw new Error('quote_unavailable');
      return { id: String(d.id), price: String(d.price), expiresAt: String(d.expires_at), sendQuantity: d.send_quantity && String(d.send_quantity), receiveQuantity: String(d.receive_quantity), receiveCurrency: String(d.receive_currency) };
    },
    // Live list of networks per stablecoin (GET /api/stablecoins/supported-chains). Shape is parsed tolerantly; callers fall back to a safe default.
    async supportedChains(): Promise<unknown> {
      const r = await call('GET', '/api/stablecoins/supported-chains');
      if (r.http !== 200) throw new Error('chains_unavailable');
      return r.json;
    },
    // One deposit address per user and chain. (Response field `data.address`: confirm in sandbox.)
    async createAddress(i: { chain: string; label?: string; reference: string }): Promise<{ address: string }> {
      const r = await call('POST', '/api/addresses', { chain: i.chain, label: i.label, reference: i.reference });
      const address = r.json?.data?.address;
      if (r.http >= 200 && r.http < 300 && address) return { address: String(address) };
      throw new Error('address_unavailable');
    },
    // On-chain withdrawal. Idempotent by `reference`: repeating it returns the ORIGINAL withdrawal (and its status), so
    // the same call doubles as a status check after a timeout.
    async withdraw(i: { to: string; amount: string; currency: string; chain: string; reference: string; description?: string }): Promise<WithdrawOutcome> {
      try {
        const r = await call('POST', '/api/withdrawals', { to_address: i.to, amount: i.amount, currency: i.currency, chain: i.chain, reference: i.reference, description: i.description });
        const st = String(r.json?.data?.status ?? '').toLowerCase();
        if ((r.http >= 200 && r.http < 300) || r.http === 409) {
          if (st === 'completed') return { outcome: 'completed' };
          if (st === 'failed') return { outcome: 'failed' };
          if (st === 'pending') return { outcome: 'pending' };
          return { outcome: 'unknown', detail: 'unreadable_status' };
        }
        const msg = String(r.json?.detail ?? r.json?.message ?? r.json?.error?.message ?? '');
        if ([400, 402, 422].includes(r.http)) return { outcome: 'rejected', detail: msg };   // invalid address/chain, minimum, or our Bitnob balance too low: nothing was sent
        return { outcome: 'unknown', detail: `http_${r.http}` };                              // 401 / 429 / 5xx
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    // Safe to repeat for NGN pairs: the same `reference` returns the ORIGINAL order and never executes twice.
    async placeOrder(i: { base: string; quote: string; side: 'buy' | 'sell'; quantity: string; price: string; quoteId: string; reference: string }): Promise<OrderOutcome> {
      try {
        const r = await call('POST', '/api/trading/orders', { base_currency: i.base, quote_currency: i.quote, side: i.side, quantity: i.quantity, price: i.price, quote_id: i.quoteId, reference: i.reference });
        const order = r.json?.data?.order;
        if (r.http >= 200 && r.http < 300 && r.json?.success !== false && order?.id) {
          const s = String(order.status ?? '').toLowerCase();
          if (s === 'filled') return { outcome: 'filled', orderId: String(order.id) };
          if (['rejected', 'failed', 'cancelled'].includes(s)) return { outcome: 'failed_order', orderId: String(order.id) };
          return { outcome: 'pending', orderId: String(order.id) };
        }
        const msg = String(r.json?.detail ?? r.json?.message ?? r.json?.error?.message ?? '');
        if (r.http === 409 || (r.http === 422 && /already consumed/i.test(msg))) return { outcome: 'unknown', detail: 'order_may_exist' };
        if ([400, 402, 404, 422].includes(r.http)) return { outcome: 'rejected', detail: msg }; // no order was created, no funds moved
        return { outcome: 'unknown', detail: `http_${r.http}` };                                   // 5xx / 429 / 408 / odd 2xx
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
  };
}

// x-bitnob-signature = hex HMAC-SHA512 of the RAW body with the webhook secret. Verify BEFORE parsing JSON.
export function verifyBitnobWebhook(secret: string, rawBody: string, signature: unknown): boolean {
  if (typeof signature !== 'string') return false;
  const expected = Buffer.from(createHmac('sha512', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(signature.toLowerCase());
  return expected.length === given.length && timingSafeEqual(expected, given);
}
