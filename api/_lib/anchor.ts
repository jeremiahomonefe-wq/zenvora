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
      if (!ok(r) || !Array.isArray(r.json?.data)) throw new Error('provider_error');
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
    async createReservedAccount(i: { provider: string; firstName: string; lastName: string; email: string; bvn: string }) {
      const r = await call('POST', '/pay/reserved-account', { data: { type: 'ReservedAccount', attributes: { provider: i.provider, customer: { individualCustomer: { fullName: { firstName: i.firstName, lastName: i.lastName }, email: i.email, bvn: i.bvn } } } } });
      const d = r.json?.data;
      if (!ok(r) || !d?.id || !d?.attributes?.accountNumber) throw new Error('provider_error');
      return { id: String(d.id), number: String(d.attributes.accountNumber), name: String(d.attributes.accountName), bank: String(d.attributes.bank?.name ?? i.provider) };
    },
    async getPayIn(id: string) {
      const r = await call('GET', `/pay/payin/${encodeURIComponent(id)}?include=Charge,ReservedAccount`);
      const d = r.json?.data;
      if (!ok(r) || !d?.attributes) throw new Error('provider_error');
      return { id: String(d.id), status: String(d.attributes.status), currency: String(d.attributes.currency), amount: d.attributes.amount as number, reservedAccountId: String(d.relationships?.reservedAccount?.data?.id ?? ''), raw: r.json };
    },
  };
}

// x-anchor-signature is base64(HMAC-SHA1(raw body)). Anchor's guide describes the raw digest; live deliveries have also been
// seen as base64 of the hex digest, so both are accepted. Each needs the secret token.
export function verifyAnchorWebhook(token: string, raw: string, signature: unknown): boolean {
  if (typeof signature !== 'string' || !token) return false;
  const h = () => createHmac('sha1', token).update(raw);
  return [h().digest('base64'), Buffer.from(h().digest('hex')).toString('base64')].some((e) => e.length === signature.length && timingSafeEqual(Buffer.from(e), Buffer.from(signature)));
}
