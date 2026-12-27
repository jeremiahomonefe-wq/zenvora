// Quidax v3 adapter. No local imports, so it can be tested with a fake fetch.
// Amounts are decimal strings. A webhook is only a hint: every outcome is re-read from the API.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type State = 'completed' | 'failed' | 'pending';
export const state = (s: unknown): State => {
  const v = String(s ?? '').toLowerCase();
  return ['completed', 'done', 'successful', 'accepted'].includes(v) ? 'completed' : ['failed', 'rejected', 'cancelled', 'canceled'].includes(v) ? 'failed' : 'pending';
};
export type Quote = { id: string; price: string; expiresAt: string; toAmount: string; toCurrency: string };

export function quidax(cfg: { key: string; base?: string; f?: typeof fetch; timeoutMs?: number }) {
  const base = (cfg.base || 'https://openapi.quidax.io/exchange-open-api/api/v1').replace(/\/+$/, ''), f = cfg.f ?? fetch;
  async function call(method: string, path: string, body?: unknown) {
    const r = await f(base + path, { method, signal: AbortSignal.timeout(cfg.timeoutMs ?? 8000), body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Bearer ${cfg.key}`, accept: 'application/json', 'content-type': 'application/json' } });
    let json: any = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    return { http: r.status, data: json?.data, message: String(json?.message ?? '') };
  }
  const must = async (method: string, path: string, body?: unknown) => {
    const r = await call(method, path, body);
    if (r.http < 200 || r.http >= 300 || r.data === undefined) throw new Error(`quidax_${r.http}`);
    return r.data;
  };
  const enc = encodeURIComponent;
  return {
    async mainAccountId(): Promise<string> { return String((await must('GET', '/users/me')).id); },
    async subAccount(i: { email: string; firstName: string; lastName: string }): Promise<string> {
      const r = await call('POST', '/users', { email: i.email, first_name: i.firstName, last_name: i.lastName });
      if (r.data?.id) return String(r.data.id);
      const found = (await must('GET', '/users') as any[]).find((u) => String(u.email).toLowerCase() === i.email.toLowerCase()); // already exists
      if (!found) throw new Error('subaccount_failed');
      return String(found.id);
    },
    async walletNetworks(currency: string): Promise<string[]> {
      const d = await must('GET', `/users/me/wallets/${enc(currency.toLowerCase())}`);
      return (d.networks ?? []).map((n: any) => String(n.id ?? n).toLowerCase());
    },
    async createAddress(user: string, currency: string, network: string): Promise<string> {
      const d = await must('POST', `/users/${enc(user)}/wallets/${enc(currency.toLowerCase())}/addresses?network=${enc(network)}`, { network });
      if (!d.address) throw new Error('address_pending');
      return String(d.address);
    },
    async getDeposit(user: string, id: string) { return must('GET', `/users/${enc(user)}/deposits/${enc(id)}`); },
    async withdraw(i: { user?: string; currency: string; amount: string; to: string; network?: string; reference: string; note: string }): Promise<{ outcome: State | 'rejected' | 'unknown'; detail?: string }> {
      const user = i.user ?? 'me';
      try {
        const r = await call('POST', `/users/${enc(user)}/withdraws`, { currency: i.currency.toLowerCase(), amount: i.amount, fund_uid: i.to, ...(i.network ? { network: i.network } : {}), reference: i.reference, transaction_note: i.note, narration: i.note });
        if (r.http >= 200 && r.http < 300 && r.data?.id) return { outcome: state(r.data.status) };
        if ([400, 402, 404, 422].includes(r.http)) {
          // a refusal can also mean "this reference already exists", so look before releasing money
          const have = await this.findWithdrawal(i.reference, user);
          return have === 'not_found' ? { outcome: 'rejected', detail: r.message.slice(0, 120) } : { outcome: have };
        }
        return { outcome: 'unknown', detail: `http_${r.http}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    async findWithdrawal(reference: string, user = 'me'): Promise<State | 'not_found'> {
      const r = await call('GET', `/users/${enc(user)}/withdraws/reference/${enc(reference)}`);
      if (r.http === 200 && r.data?.id) return state(r.data.status);
      if (r.http === 404 || r.http === 400) return 'not_found';
      throw new Error(`quidax_${r.http}`);
    },
    // Quotations live for about 15 seconds.
    async quote(from: string, to: string, fromAmount: string): Promise<Quote> {
      const d = await must('POST', '/users/me/swap_quotation', { from_currency: from.toLowerCase(), to_currency: to.toLowerCase(), from_amount: fromAmount });
      if (!d.id || !d.to_amount || !d.expires_at) throw new Error('quote_unavailable');
      return { id: String(d.id), price: String(d.quoted_price), expiresAt: String(d.expires_at), toAmount: String(d.to_amount), toCurrency: String(d.to_currency).toUpperCase() };
    },
    async confirm(quoteId: string): Promise<{ outcome: State | 'rejected' | 'unknown'; swapId?: string; detail?: string }> {
      try {
        const r = await call('POST', `/users/me/swap_quotation/${enc(quoteId)}/confirm`);
        if (r.http >= 200 && r.http < 300 && r.data?.id) return { outcome: state(r.data.status), swapId: String(r.data.id) };
        if ([400, 404, 422].includes(r.http)) return { outcome: 'rejected', detail: r.message.slice(0, 120) };
        return { outcome: 'unknown', detail: `http_${r.http}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    // Never confirm twice: find the swap that used this quotation instead.
    async findSwap(quoteId: string, swapId?: string): Promise<{ state: State; swapId: string } | null> {
      const d = swapId ? await must('GET', `/users/me/swap_transactions/${enc(swapId)}`) : (await must('GET', '/users/me/swap_transactions') as any[]).find((s) => String(s.swap_quotation?.id) === quoteId);
      return d?.id ? { state: state(d.status), swapId: String(d.id) } : null;
    },
  };
}

// quidax-signature: "t=<unix>,s=<hex>" where s = HMAC-SHA256(secret, `${t}.${rawBody}`).
export function verifyQuidaxWebhook(secret: string, raw: string, header: unknown, now = Date.now()): boolean {
  if (typeof header !== 'string' || !secret) return false;
  const p = Object.fromEntries(header.split(',').map((x) => x.trim().split('=')));
  const t = p.t, sig = p.s ?? p.v1;
  if (!t || !sig || !(Math.abs(now / 1000 - Number(t)) < 86400 + 600)) return false; // retries continue for a day
  const e = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return e.length === sig.length && timingSafeEqual(Buffer.from(e), Buffer.from(sig));
}
