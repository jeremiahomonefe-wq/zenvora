// Safe Haven MFB adapter. No local imports, so it can be tested with a fake fetch.
// Safe Haven amounts are in NAIRA; the app holds kobo. A timeout or "Processing" is never a failure.
import { createSign } from 'node:crypto';

export type TransferState = 'success' | 'processing' | 'failed';
export const transferState = (s: unknown): TransferState => {
  const v = String(s ?? '').toLowerCase();
  return ['completed', 'successful'].includes(v) ? 'success' : ['failed', 'reversed'].includes(v) ? 'failed' : 'processing';
};
export const toNaira = (kobo: bigint | number) => Number(kobo) / 100;
export const toKobo = (naira: unknown): number => (typeof naira === 'number' || typeof naira === 'string' ? Math.round(Number(naira) * 100) : NaN);

export class ProviderRefusal extends Error {
  status: number; detail: string;
  constructor(status: number, detail: string) { super('provider_refused'); this.status = status; this.detail = String(detail).slice(0, 160); }
}
export type Config = { clientId: string; privateKey: string; issuer: string; base: string; account: string; f?: typeof fetch; timeoutMs?: number };
export type Product = { slug: string; name: string; fixed: boolean; min: number; max: number };
export type Outcome = { outcome: TransferState | 'rejected' | 'unknown'; id?: string; token?: string; detail?: string };

// RS256 client assertion, as Safe Haven's OAuth requires.
export function clientAssertion(c: Pick<Config, 'clientId' | 'privateKey' | 'issuer' | 'base'>, now = Math.floor(Date.now() / 1000)) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: c.issuer, sub: c.clientId, aud: c.base, iat: now - 30, exp: now + 300 })}`;
  const pem = c.privateKey.replace(/\\n/g, '\n');
  return `${body}.${createSign('RSA-SHA256').update(body).sign(pem).toString('base64url')}`;
}

const tokens = new Map<string, { token: string; ibs: string; until: number }>();
const REFUSED = [400, 402, 404, 409, 422];
const SERVICE = { airtime: /airtime/i, data: /data/i, electricity: /util|power|electric/i, television: /cable|tv/i } as const;

export function safehaven(cfg: Config) {
  const f = cfg.f ?? fetch, base = cfg.base.replace(/\/+$/, '');
  async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await f(base + path, { method, signal: AbortSignal.timeout(cfg.timeoutMs ?? 9000), body: body ? JSON.stringify(body) : undefined, headers: { accept: 'application/json', 'content-type': 'application/json', ...headers } });
    let json: any = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    // errors sometimes arrive with HTTP 200/201 and the real code in the body
    const code = Number(json?.statusCode) >= 300 ? Number(json.statusCode) : json?.error ? (r.status >= 300 ? r.status : 400) : r.status;
    return { code, data: json?.data, json, message: String(json?.message ?? json?.error_description ?? '') };
  }
  async function auth() {
    const key = `${base}|${cfg.clientId}`, have = tokens.get(key);
    if (have && have.until > Date.now()) return have;
    const r = await send('POST', '/oauth2/token', { grant_type: 'client_credentials', client_id: cfg.clientId, client_assertion: clientAssertion({ ...cfg, base }), client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' });
    if (!r.json?.access_token) throw new ProviderRefusal(r.code >= 300 ? r.code : 401, r.message || 'token_refused');
    const t = { token: String(r.json.access_token), ibs: String(r.json.ibs_client_id), until: Date.now() + (Number(r.json.expires_in ?? 600) - 60) * 1000 };
    tokens.set(key, t);
    return t;
  }
  async function call(method: string, path: string, body?: unknown) {
    const t = await auth();
    const r = await send(method, path, body, { authorization: `Bearer ${t.token}`, ClientID: t.ibs });
    if (r.code === 401) tokens.delete(`${base}|${cfg.clientId}`);
    return r;
  }
  const must = async (method: string, path: string, body?: unknown) => {
    const r = await call(method, path, body);
    if (r.code >= 300 || r.data === undefined) throw new ProviderRefusal(r.code >= 300 ? r.code : 502, r.message || 'unexpected_response');
    return r.data;
  };
  const enc = encodeURIComponent;
  const list = async (path: string) => { const d = await must('GET', path); if (!Array.isArray(d)) throw new ProviderRefusal(502, 'unexpected_response'); return d as any[]; };

  const api = {
    // ---- identity and customer accounts ----
    async startBvn(bvn: string): Promise<string> {
      const d = await must('POST', '/identity/v2', { type: 'BVN', number: bvn, debitAccountNumber: cfg.account, async: false });
      if (!d._id) throw new ProviderRefusal(502, 'no_identity_id');
      return String(d._id);
    },
    async validateBvn(identityId: string, otp: string): Promise<{ phone: string }> {
      const d = await must('POST', '/identity/v2/validate', { identityId, type: 'BVN', otp });
      return { phone: String(d.providerResponse?.phoneNumber1 ?? '') };
    },
    async createSubAccount(i: { phone: string; email: string; reference: string; bvn: string; identityId: string }) {
      const d = await must('POST', '/accounts/v2/subaccount', { phoneNumber: i.phone, emailAddress: i.email, externalReference: i.reference, identityType: 'BVN', identityNumber: i.bvn, identityId: i.identityId,
        autoSweep: true, autoSweepDetails: { schedule: 'Instant', accountNumber: cfg.account } });
      if (!d._id || !d.accountNumber) throw new ProviderRefusal(502, 'no_account');
      return { id: String(d._id), number: String(d.accountNumber), name: String(d.accountName ?? ''), bank: 'Safe Haven MFB' };
    },
    async inwardTransfers(accountId: string): Promise<{ sessionId: string }[]> { return list(`/transfers?accountId=${enc(accountId)}&type=Inwards&page=0&limit=25`); },
    // The only proof that money moved: webhooks are unsigned.
    async status(ref: { sessionId?: string; paymentReference?: string }): Promise<null | { state: TransferState; type: string; credit: string; debit: string; kobo: number; sessionId: string; reference: string; raw: any }> {
      const r = await call('POST', '/transfers/status', ref);
      if (r.data?.status) { const d = r.data; return { state: transferState(d.status), type: String(d.type ?? ''), credit: String(d.creditAccountNumber ?? ''), debit: String(d.debitAccountNumber ?? ''), kobo: toKobo(d.amount), sessionId: String(d.sessionId ?? ''), reference: String(d.paymentReference ?? ''), raw: d }; }
      if (r.code === 404 || r.code === 400) return null;
      throw new ProviderRefusal(r.code, r.message);
    },
    // ---- payouts ----
    async listBanks(): Promise<{ name: string; code: string }[]> { return (await list('/transfers/banks')).map((b) => ({ name: String(b.name).trim(), code: String(b.bankCode ?? b.code ?? b.institutionCode) })); },
    async nameEnquiry(bank: string, account: string) { return call('POST', '/transfers/name-enquiry', { bankCode: bank, accountNumber: account }); },
    async resolveAccount(bank: string, account: string): Promise<{ accountName: string } | null> {
      const r = await api.nameEnquiry(bank, account);
      if (r.data?.accountName) return { accountName: String(r.data.accountName) };
      if (REFUSED.includes(r.code)) return null;
      throw new ProviderRefusal(r.code, r.message);
    },
    async disburse(i: { reference: string; kobo: bigint; reason: string; bank: string; account: string }): Promise<Outcome> {
      let session: string;
      try {
        const n = await api.nameEnquiry(i.bank, i.account);
        if (!n.data?.sessionId) return { outcome: 'rejected', detail: 'name_enquiry_failed' }; // nothing has been sent yet
        session = String(n.data.sessionId);
      } catch { return { outcome: 'rejected', detail: 'name_enquiry_failed' }; }
      try {
        const r = await call('POST', '/transfers', { nameEnquiryReference: session, debitAccountNumber: cfg.account, beneficiaryBankCode: i.bank, beneficiaryAccountNumber: i.account, amount: toNaira(i.kobo), paymentReference: i.reference, saveBeneficiary: false, narration: i.reason });
        if (r.code < 300) return { outcome: r.code === 202 ? 'processing' : transferState(r.data?.status), id: r.data?.sessionId };
        if (REFUSED.includes(r.code)) { // a refusal is believed only once no transfer with our reference exists
          const have = await api.status({ paymentReference: i.reference });
          return have ? { outcome: have.state, id: have.sessionId } : { outcome: 'rejected', detail: r.message.slice(0, 120) };
        }
        return { outcome: 'unknown', detail: `http_${r.code}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    // ---- bills (VAS) ----
    async billers(category: keyof typeof SERVICE): Promise<{ id: string; name: string; slug: string }[]> {
      const services = await list('/vas/services');
      const s = services.find((x) => SERVICE[category].test(`${x.identifier} ${x.name}`));
      if (!s) return [];
      return (await list(`/vas/service/${enc(s._id)}/service-categories`)).map((c) => ({ id: String(c._id), name: String(c.name), slug: String(c.identifier ?? c.name) }));
    },
    async billProducts(categoryId: string, category: keyof typeof SERVICE): Promise<Product[]> {
      if (category === 'airtime') return [{ slug: 'airtime', name: 'Airtime', fixed: false, min: 5000, max: 5_000_000 }];
      if (category === 'electricity') return [{ slug: 'utility', name: 'Electricity', fixed: false, min: 50_000, max: 20_000_000 }];
      return (await list(`/vas/service-category/${enc(categoryId)}/products`)).flatMap((p) => {
        const slug = p.bundleCode ?? p.code, kobo = toKobo(p.amount ?? p.price);
        return slug && kobo > 0 ? [{ slug: String(slug), name: String(p.name ?? p.validity ?? slug), fixed: true, min: kobo, max: kobo }] : [];
      });
    },
    async verifyEntity(categoryId: string, number: string): Promise<{ name: string; vendType: string } | null> {
      const r = await call('POST', '/vas/verify', { serviceCategoryId: categoryId, entityNumber: number });
      const name = r.data?.name ?? r.data?.customerName;
      return r.code < 300 && name ? { name: String(name), vendType: String(r.data.vendType ?? 'PREPAID') } : null;
    },
    async payBill(i: { category: keyof typeof SERVICE; categoryId: string; product: string; number: string; phone: string; kobo: number; reference: string; vendType?: string; statusUrl?: string }): Promise<Outcome> {
      const common = { serviceCategoryId: i.categoryId, amount: toNaira(i.kobo), channel: 'WEB', debitAccountNumber: cfg.account, externalReference: i.reference, ...(i.statusUrl ? { statusUrl: i.statusUrl } : {}) };
      const [path, body] = i.category === 'airtime' ? ['airtime', { ...common, phoneNumber: i.phone }] : i.category === 'data' ? ['data', { ...common, bundleCode: i.product, phoneNumber: i.phone }]
        : i.category === 'television' ? ['cable-tv', { ...common, bundleCode: i.product, cardNumber: i.number }] : ['utility', { ...common, meterNumber: i.number, vendType: i.vendType }];
      try {
        const r = await call('POST', `/vas/pay/${path}`, body);
        if (r.code < 300 && r.data) return { outcome: transferState(r.data.status), id: String(r.data.id ?? r.data._id ?? r.data.reference ?? ''), token: r.data.utilityToken ?? r.data.token ?? r.data.metaData?.token };
        if (REFUSED.includes(r.code)) return { outcome: 'rejected', detail: r.message.slice(0, 120) };
        return { outcome: 'unknown', detail: `http_${r.code}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    async findBill(id: string | undefined, reference: string): Promise<{ state: TransferState; id: string; kobo: number; token?: string } | null> {
      const d: any = id ? await must('GET', `/vas/transaction/${enc(id)}`) : (await list('/vas/transactions')).find((x) => x.externalReference === reference || x.reference === reference);
      return d?.status ? { state: transferState(d.status), id: String(d._id ?? d.id ?? id), kobo: toKobo(d.amount), token: d.utilityToken ?? d.token ?? d.metaData?.token } : null;
    },
  };
  return api;
}
