import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';

export class HttpError extends Error {
  status: number; code: string; extra?: Record<string, unknown>;
  constructor(status: number, code: string, message?: string, extra?: Record<string, unknown>) {
    super(message ?? code); this.status = status; this.code = code; this.extra = extra;
  }
}
export type Ctx = { req: VercelRequest; res: VercelResponse; ip: string; ua: string; body: unknown; params?: Record<string, string>; userId?: string; sessionId?: string; adminId?: string; adminEmail?: string; adminRole?: string; adminSession?: string };
export type Route = { method: string; path: string; auth?: boolean; secure?: boolean; webhook?: boolean; admin?: string[]; handle: (c: Ctx) => Promise<unknown> };

export const clientIp = (req: VercelRequest) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || 'unknown';
export function parse<T extends z.ZodTypeAny>(schema: T, v: unknown): z.infer<T> {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, 'invalid_request', undefined, { fields: r.error.issues.map((i) => i.path.join('.')) });
  return r.data;
}
export function cookie(req: VercelRequest, name: string) {
  const m = String(req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : undefined;
}

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export function matchRoute(routes: Route[], method: string, path: string) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const a = r.path.split('/'), b = path.split('/');
    if (a.length !== b.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i].startsWith(':')) params[a[i].slice(1)] = safeDecode(b[i]);
      else if (a[i] !== b[i]) { ok = false; break; }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

/** Returned by a handler that has already written the HTTP response itself (file downloads). */
export const RAW = Symbol('raw');
