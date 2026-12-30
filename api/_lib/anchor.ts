// Anchor (getanchor.co) adapter. No local imports, so it can be tested with a fake fetch.
// Amounts are in kobo. A timeout or 5xx on a transfer is never treated as failure.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type TransferState = 'success' | 'processing' | 'failed';
export const transferState = (s: unknown): TransferState => (s === 'COMPLETED' ? 'success' : s === 'FAILED' || s === 'REVERSED' ? 'failed' : 'processing');

export function anchor(cfg: { key: string; base: string; f?: typeof fetch; timeoutMs?: number }) {
  const f = cfg.f ?? fetch;
  async function call(method: string, path: string, body?: unknown, idem?: string) {
    const r = await f(cfg.base.replace(/\/+$/, '') + path, { method, signal: AbortSignal.timeout(cfg.timeoutMs ?? 8000), body: body ? JSON.stringify(body) : undefined,
      headers: { 'x-anchor-key': cfg.key, accept: 'application/json', 'content-type': 'application/json', ...(idem ? { 'x-anchor-idempotent-key': idem } : {}) } });
    let json: any = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    return { http: r.status, json };
  }
  const ok = (r: { http: number }) => r.http >= 200 && r.http < 300;
  return {
    async listBanks(): Promise<{ name: string; code: string }[]> {
      const r = await call('GET', '/api/v1/banks');
      if (!ok(r) || !Array.isArray(r.json?.data)) throw new ProviderRefusal(r.http, String(r.json?.errors?.[0]?.detail ?? (ok(r) ? 'unexpected_response' : '')));
      return r.json.data.map((b: any) => ({ name: String(b.attributes.name).trim(), code: String(b.attributes.nipCode) }));
    },
    async resolveAccount(bank: string, account: string): Promise<{ accountName: string } | null> {
      const r = await call('GET', `/api/v1/payments/verify-account/${encodeURIComponent(bank)}/${encodeURIComponent(account)}`);
      const name = r.json?.data?.attributes?.accountName;
      if (ok(r) && name) return { accountName: String(name) };
      if (r.http >= 400 && r.http < 500 && r.http !== 401 && r.http !== 403 && r.http !== 429) return null;
      throw new Error('provider_error');
    },
    async disburse(i: { reference: string; kobo: bigint; reason: string; bank: string; account: string; name: string; sourceAccountId: string }): Promise<{ outcome: 'accepted' | 'rejected' | 'unknown'; transferId?: string; status?: TransferState; detail?: string }> {
      let counterparty: string;
      try {
        const c = await call('POST', '/api/v1/counterparties', { data: { type: 'CounterParty', attributes: { bankCode: i.bank, accountName: i.name, accountNumber: i.account, verifyName: true } } });
        if (!ok(c) || !c.json?.data?.id) return { outcome: 'rejected', detail: 'counterparty_failed' }; // nothing has been sent yet
        counterparty = c.json.data.id;
      } catch { return { outcome: 'rejected', detail: 'counterparty_failed' }; }
      try {
        const r = await call('POST', '/api/v1/transfers', { data: { type: 'NIPTransfer',
          attributes: { amount: Number(i.kobo), currency: 'NGN', reason: i.reason, reference: i.reference },
          relationships: { account: { data: { id: i.sourceAccountId, type: 'DepositAccount' } }, counterParty: { data: { id: counterparty, type: 'CounterParty' } } } } }, i.reference);
        if (ok(r) && r.json?.data?.id) return { outcome: 'accepted', transferId: String(r.json.data.id), status: transferState(r.json.data.attributes?.status) };
        if ([400, 402, 404, 422].includes(r.http)) return { outcome: 'rejected', detail: String(r.json?.errors?.[0]?.detail ?? `http_${r.http}`).slice(0, 120) };
        return { outcome: 'unknown', detail: `http_${r.http}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    async verifyTransfer(id: string) {
      const r = await call('GET', `/api/v1/transfers/verify/${encodeURIComponent(id)}`);
      const a = r.json?.data?.attributes;
      if (!ok(r) || !a) throw new Error('provider_error');
      return { status: transferState(a.status), amount: a.amount as number, reference: a.reference as string | undefined, raw: r.json.data };
    },
    // Permanent account number for one customer. Anchor creates the customer in the same request.
    async createReservedAccount(i: { provider: string; firstName: string; lastName: string; email: string; bvn: string }) {
      const r = await call('POST', '/pay/reserved-account', { data: { type: 'ReservedAccount', attributes: { provider: i.provider,
        customer: { individualCustomer: { fullName: { firstName: i.firstName, lastName: i.lastName }, email: i.email, bvn: i.bvn } } } } });
      const d = r.json?.data;
      if (!ok(r) || !d?.id || !d?.attributes?.accountNumber) throw new ProviderRefusal(r.http, String(r.json?.errors?.[0]?.detail ?? ''));
      return { id: String(d.id), number: String(d.attributes.accountNumber), name: String(d.attributes.accountName), bank: String(d.attributes.bank?.name ?? i.provider) };
    },
    async getPayIn(id: string) {
      const r = await call('GET', `/pay/payin/${encodeURIComponent(id)}?include=Charge,ReservedAccount`);
      const d = r.json?.data;
      if (!ok(r) || !d?.attributes) throw new Error('provider_error');
      return { id: String(d.id), status: String(d.attributes.status), currency: String(d.attributes.currency), amount: d.attributes.amount as number, reservedAccountId: String(d.relationships?.reservedAccount?.data?.id ?? ''), raw: r.json };
    },
    async billers(category: string): Promise<{ id: string; name: string; slug: string }[]> {
      const r = await call('GET', `/api/v1/bills/billers?category=${encodeURIComponent(category)}`);
      if (!ok(r) || !Array.isArray(r.json?.data)) throw new Error('provider_error');
      return r.json.data.map((b: any) => ({ id: String(b.id), name: String(b.attributes.name), slug: String(b.attributes.slug) }));
    },
    async billProducts(billerId: string): Promise<{ slug: string; name: string; fixed: boolean; min: number; max: number }[]> {
      const r = await call('GET', `/api/v1/bills/billers/${encodeURIComponent(billerId)}/products`);
      if (!ok(r) || !Array.isArray(r.json?.data)) throw new Error('provider_error');
      return r.json.data.map((p: any) => ({ slug: String(p.attributes.slug), name: String(p.attributes.name), fixed: p.attributes.price?.type === 'Fixed', min: Number(p.attributes.price?.minimumAmount), max: Number(p.attributes.price?.maximumAmount) }));
    },
    async billCustomer(productSlug: string, number: string): Promise<string | null> {
      const r = await call('GET', `/api/v1/bills/customer-validation/${encodeURIComponent(productSlug)}/${encodeURIComponent(number)}`);
      return ok(r) ? String(r.json?.data?.attributes?.customerName ?? '') || null : null;
    },
    async payBill(type: 'Airtime' | 'Data' | 'Electricity' | 'Television', attributes: Record<string, unknown>, sourceAccountId: string): Promise<{ outcome: TransferState | 'rejected' | 'unknown'; billId?: string; token?: string; detail?: string }> {
      try {
        const r = await call('POST', '/api/v1/bills', { data: { type, attributes, relationships: { account: { data: { type: 'DepositAccount', id: sourceAccountId } } } } }, String(attributes.reference));
        const d = r.json?.data;
        if (ok(r) && d?.id) return { outcome: transferState(d.attributes?.status), billId: String(d.id), token: d.attributes?.detail?.token };
        if ([400, 402, 404, 422].includes(r.http)) return { outcome: 'rejected', detail: String(r.json?.errors?.[0]?.detail ?? `http_${r.http}`).slice(0, 120) };
        return { outcome: 'unknown', detail: `http_${r.http}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    // By id when we have it, otherwise by our own reference among recent payments.
    async findBill(billId: string | undefined, reference: string): Promise<{ state: TransferState; billId: string; amount: number; token?: string } | null> {
      const r = await call('GET', billId ? `/api/v1/bills/${encodeURIComponent(billId)}` : '/api/v1/bills?page=0&size=100');
      if (!ok(r)) throw new Error('provider_error');
      const d = billId ? r.json?.data : (r.json?.data ?? []).find((x: any) => x.attributes?.reference === reference);
      return d?.id ? { state: transferState(d.attributes.status), billId: String(d.id), amount: Number(d.attributes.amount), token: d.attributes.detail?.token } : null;
    },
    async listEvents(page: number): Promise<any[]> {
      const r = await call('GET', `/api/v1/events?page=${page}&size=100`);
      if (!ok(r) || !Array.isArray(r.json?.data)) throw new Error('provider_error');
      return r.json.data;
    },
  };
}

export class ProviderRefusal extends Error {
  status: number; detail: string;
  constructor(status: number, detail: string) { super('provider_refused'); this.status = status; this.detail = detail.slice(0, 160); }
}

// x-anchor-signature is base64(HMAC-SHA1(raw body)). Anchor's guide describes the raw digest; live deliveries have also been
// seen as base64 of the hex digest, so both are accepted. Each needs the secret token.
export function verifyAnchorWebhook(token: string, raw: string, signature: unknown): boolean {
  if (typeof signature !== 'string' || !token) return false;
  const h = () => createHmac('sha1', token).update(raw);
  return [h().digest('base64'), Buffer.from(h().digest('hex')).toString('base64')].some((e) => e.length === signature.length && timingSafeEqual(Buffer.from(e), Buffer.from(signature)));
}
