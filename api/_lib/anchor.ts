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
    // Order matters: customer, then KYC verification, then the sub-account.
    async createCustomer(i: Person): Promise<string> {
      const r = await call('POST', '/api/v1/customers', { data: { type: 'IndividualCustomer', attributes: {
        fullName: { firstName: i.firstName, lastName: i.lastName, ...(i.middleName ? { middleName: i.middleName } : {}) },
        address: { addressLine_1: i.address, city: i.city, state: i.state, postalCode: i.postalCode, country: 'NG' },
        email: i.email, phoneNumber: i.phone, identificationLevel2: { dateOfBirth: i.dob, gender: i.gender, bvn: i.bvn } } } });
      if (!ok(r) || !r.json?.data?.id) throw new ProviderRefusal(r.http, String(r.json?.errors?.[0]?.detail ?? ''));
      return String(r.json.data.id);
    },
    async verifyCustomer(id: string, p: Pick<Person, 'bvn' | 'dob' | 'gender'>) {
      const r = await call('POST', `/api/v1/customers/${encodeURIComponent(id)}/verification/individual`, { data: { type: 'Verification', attributes: { level: 'TIER_2', level2: { bvn: p.bvn, dateOfBirth: p.dob, gender: p.gender } } } });
      if (!ok(r)) throw new ProviderRefusal(r.http, String(r.json?.errors?.[0]?.detail ?? ''));
    },
    async customerStatus(id: string): Promise<'approved' | 'rejected' | 'pending'> {
      const r = await call('GET', `/api/v1/customers/${encodeURIComponent(id)}`);
      const s = String(r.json?.data?.attributes?.verification?.status ?? '').toLowerCase();
      return ['approved', 'verified'].includes(s) ? 'approved' : s === 'rejected' ? 'rejected' : 'pending';
    },
    async createSubAccount(customerId: string, parentId: string): Promise<string> {
      const r = await call('POST', '/api/v1/sub-accounts', { data: { type: 'SubAccount', attributes: { createVirtualNuban: true },
        relationships: { customer: { data: { id: customerId, type: 'IndividualCustomer' } }, parentAccount: { data: { id: parentId, type: 'DepositAccount' } } } } }, `sub-${customerId}`);
      const d = Array.isArray(r.json?.data) ? r.json.data[0] : r.json?.data;
      if (!ok(r) || !d?.id) throw new ProviderRefusal(r.http, String(r.json?.errors?.[0]?.detail ?? ''));
      return String(d.id);
    },
    async accountNumber(subId: string): Promise<{ nubanId: string; number: string; bank: string; name: string } | null> {
      const r = await call('GET', `/api/v1/sub-accounts/${encodeURIComponent(subId)}?include=VirtualNuban`);
      const d = Array.isArray(r.json?.data) ? r.json.data[0] : r.json?.data;
      const ref = d?.relationships?.virtualNubans?.data?.[0];
      if (!ref?.id) return null; // not issued yet
      let n = (r.json.included ?? []).find((x: any) => x.id === ref.id);
      if (!n?.attributes?.accountNumber) n = (await call('GET', `/api/v1/virtual-nubans/${encodeURIComponent(ref.id)}`)).json?.data;
      const a = n?.attributes;
      return a?.accountNumber ? { nubanId: String(ref.id), number: String(a.accountNumber), bank: String(a.bank?.name ?? 'Anchor partner bank'), name: String(a.accountName ?? '') } : null;
    },
    // Money received. Read back from Anchor; `ids` are every resource the payment points to.
    async getPayment(id: string) {
      const r = await call('GET', `/api/v1/payments/${encodeURIComponent(id)}`);
      const d = r.json?.data;
      if (!ok(r) || !d?.attributes) throw new Error('provider_error');
      const ids = Object.values(d.relationships ?? {}).flatMap((x: any) => [x?.data].flat()).map((x: any) => String(x?.id ?? ''));
      return { id: String(d.id), currency: String(d.attributes.currency ?? 'NGN'), amount: d.attributes.amount as number, ids, raw: r.json };
    },
  };
}

export type Person = { firstName: string; lastName: string; middleName?: string; email: string; phone: string; address: string; city: string; state: string; postalCode: string; dob: string; gender: 'Male' | 'Female'; bvn: string };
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
