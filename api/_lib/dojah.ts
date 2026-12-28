// Dojah BVN validation. No local imports. Auth header is the raw secret key (NOT "Bearer"), plus AppId.
export type SelfieResult = { outcome: 'match' | 'no_match' | 'not_found' | 'bad_image' | 'unavailable' | 'config'; firstName?: string; lastName?: string; confidence?: number; profile?: Record<string, string | undefined> };
export type BvnResult = { outcome: 'match' | 'mismatch' | 'not_found' | 'unavailable' | 'config'; dobChecked?: boolean };

export function dojah(cfg: { secret: string; appId: string; base?: string; f?: typeof fetch; timeoutMs?: number; minConfidence?: number }) {
  const f = cfg.f ?? fetch;
  return {
    // Matches a selfie against the photo held for the BVN. The NAME comes back from the BVN record itself, not from the customer.
    async verifyBvnSelfie(i: { bvn: string; selfieBase64: string; threshold: number }): Promise<SelfieResult> {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 20000);
      try {
        const r = await f(`${cfg.base ?? 'https://api.dojah.io'}/api/v1/kyc/bvn/verify`, { method: 'POST', headers: { Authorization: cfg.secret, AppId: cfg.appId, 'Content-Type': 'application/json' },
          body: JSON.stringify({ bvn: i.bvn, selfie_image: i.selfieBase64, threshold: i.threshold }), signal: ctl.signal });
        let j: any = null; try { j = await r.json(); } catch { /* non-JSON */ }
        const e = j?.entity;
        if (r.status === 200 && e?.selfie_verification && typeof e.selfie_verification.confidence_value === 'number') {
          // kept (encrypted) so the bank form can be pre-filled with what the BVN record holds
          const born = new Date(String(e.date_of_birth ?? '') + ' UTC'), sex = String(e.gender ?? '').toLowerCase();
          const profile = { firstName: e.first_name, lastName: e.last_name, middleName: e.middle_name || undefined, phone: String(e.phone_number1 ?? e.phone_number ?? '').replace(/^\+?234/, '0') || undefined,
            dob: Number.isNaN(born.getTime()) ? undefined : born.toISOString().slice(0, 10), gender: sex.startsWith('m') ? 'Male' : sex.startsWith('f') ? 'Female' : undefined };
          const sv = e.selfie_verification, first = String(e.first_name ?? e.firstname ?? '').trim(), last = String(e.last_name ?? e.surname ?? '').trim();
          const ok = sv.match === true && sv.confidence_value >= i.threshold && first.length > 0 && last.length > 0;   // trust our threshold as well as Dojah's flag
          return { outcome: ok ? 'match' : 'no_match', firstName: first, lastName: last, confidence: sv.confidence_value, profile };
        }
        if (r.status === 404 || (r.status === 400 && /not found|invalid bvn/i.test(String(j?.error ?? j?.message ?? '')))) return { outcome: 'not_found' };
        if (r.status === 400) return { outcome: 'bad_image' };
        if (r.status === 401 || r.status === 402) return { outcome: 'config' };
        return { outcome: 'unavailable' };
      } catch { return { outcome: 'unavailable' }; } finally { clearTimeout(timer); }
    },
    async validateBvn(i: { bvn: string; firstName: string; lastName: string; dob: string }): Promise<BvnResult> {
      const q = new URLSearchParams({ bvn: i.bvn, first_name: i.firstName, last_name: i.lastName, dob: i.dob });
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs ?? 10000);
      try {
        const r = await f(`${cfg.base ?? 'https://api.dojah.io'}/api/v1/kyc/bvn?${q}`, { headers: { Authorization: cfg.secret, AppId: cfg.appId }, signal: ctl.signal });
        let j: any = null; try { j = await r.json(); } catch { /* non-JSON */ }
        if (r.status === 200 && j?.entity) {
          const e = j.entity, min = cfg.minConfidence ?? 85;
          const nameOk = (n: any) => n?.status === true && Number(n?.confidence_value ?? 0) >= min;
          const dobE = e.date_of_birth ?? e.dob;
          const ok = e.bvn?.status !== false && nameOk(e.first_name) && nameOk(e.last_name) && (dobE === undefined || dobE?.status === true);
          return { outcome: ok ? 'match' : 'mismatch', dobChecked: dobE !== undefined };
        }
        if (r.status === 404 || (r.status === 400 && /not found/i.test(String(j?.error ?? '')))) return { outcome: 'not_found' };
        if (r.status === 400) return { outcome: 'mismatch' };
        if (r.status === 401 || r.status === 402) return { outcome: 'config' };      // our key or Dojah wallet balance: operator problem, not the user's
        return { outcome: 'unavailable' };                                              // 424 / 429 / 5xx
      } catch { return { outcome: 'unavailable' }; } finally { clearTimeout(timer); }
    },
  };
}
