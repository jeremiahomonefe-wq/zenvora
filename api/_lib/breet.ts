// Breet adapter (docs.breet.io). No local imports, so it can be tested with a fake fetch.
// Breet converts deposits into the company's balance; customers' coin balances live in our own ledger.
import { timingSafeEqual } from 'node:crypto';

export type State = 'completed' | 'failed' | 'pending';
export type BreetAsset = { id: string; symbol: string; network: string };

export function breet(cfg: { appId: string; secret: string; env: string; base?: string; f?: typeof fetch; timeoutMs?: number }) {
  const base = (cfg.base || 'https://api.breet.io/v1').replace(/\/+$/, ''), f = cfg.f ?? fetch;
  async function call(method: string, path: string, body?: unknown) {
    const r = await f(base + path, { method, signal: AbortSignal.timeout(cfg.timeoutMs ?? 8000), body: body ? JSON.stringify(body) : undefined,
      headers: { 'x-app-id': cfg.appId, 'x-app-secret': cfg.secret, 'X-Breet-Env': cfg.env, accept: 'application/json', 'content-type': 'application/json' } });
    let json: any = null;
    try { json = await r.json(); } catch { /* non-JSON */ }
    return { http: r.status, data: json?.data, message: String(json?.message ?? '') };
  }
  const must = async (method: string, path: string, body?: unknown) => {
    const r = await call(method, path, body);
    if (r.http < 200 || r.http >= 300 || r.data === undefined) throw new Error(`breet_${r.http}`);
    return r.data;
  };
  const enc = encodeURIComponent;
  const state = (s: unknown): State => (s === 'completed' ? 'completed' : s === 'rejected' || s === 'reversed' ? 'failed' : 'pending');
  return {
    async assets(): Promise<BreetAsset[]> { return (await must('GET', '/trades/assets') as any[]).map((a) => ({ id: String(a.id), symbol: String(a.symbol).toUpperCase().split('_')[0] /* test assets carry a suffix */, network: String(a.network) })); },
    async generateAddress(assetId: string, label: string): Promise<string> {
      const r = await call('POST', `/trades/sell/assets/${enc(assetId)}/generate-address`, { label });
      if (!r.data?.address) throw new Error(`breet_${r.http}: ${r.message.slice(0, 80)}`);
      return String(r.data.address);
    },
    // Naira value and coin amount for a USD sum, at Breet's own rate.
    async rate(assetId: string, amountInUSD: number) {
      const d = await must('POST', `/trades/pbc/sell/rate-calculator/${enc(assetId)}`, { amountInUSD, currency: 'ngn' });
      if (!(d.NGNAmount > 0) || !(d.cryptoAmount > 0)) throw new Error('breet_rate');
      return { nairaPerCoin: d.NGNAmount / d.cryptoAmount as number };
    },
    async recentTrades(): Promise<any[]> { const d: any = await must('GET', '/trades/transactions'); return Array.isArray(d) ? d : (d.docs ?? d.data ?? []); },
    async balances(): Promise<{ usd: number; ngn: number }> {
      const d: any = await must('GET', '/users/fetch-integration');
      const of = (c: string) => Number(d.fiatWallets?.find((w: any) => w.currency === c)?.balance ?? 0);
      return { usd: of('usd'), ngn: of('ngn') };
    },
    async getTrade(id: string) { return must('GET', `/trades/transactions/${enc(id)}`); },
    async withdraw(i: { token: string; network?: string; amount: string; to: string; reference: string; pin: string }): Promise<{ outcome: State | 'rejected' | 'unknown'; detail?: string }> {
      try {
        const r = await call('POST', '/payments/withdraw/address', { cryptoAmount: Number(i.amount), walletAddress: i.to, token: i.token, pin: i.pin, externalId: i.reference, ...(i.network ? { network: i.network } : { feeLevel: 'medium' }) });
        if (r.http >= 200 && r.http < 300 && r.data?.id) return { outcome: 'pending' };
        if ([400, 403, 404, 422].includes(r.http)) {
          const have = await this.findWithdrawal(i.reference); // never release money for a withdrawal that exists
          return have === 'not_found' ? { outcome: 'rejected', detail: r.message.slice(0, 120) } : { outcome: have };
        }
        return { outcome: 'unknown', detail: `http_${r.http}` };
      } catch { return { outcome: 'unknown', detail: 'network' }; }
    },
    async findWithdrawal(reference: string): Promise<State | 'not_found'> {
      const r = await call('GET', `/payments/withdrawal/${enc(reference)}`);
      if (r.http === 200 && r.data?.id) return state(r.data.status);
      if (r.http === 404 || r.http === 400) return 'not_found';
      throw new Error(`breet_${r.http}`);
    },
  };
}

export function verifyBreetWebhook(secret: string, header: unknown): boolean {
  return typeof header === 'string' && !!secret && header.length === secret.length && timingSafeEqual(Buffer.from(header), Buffer.from(secret));
}
