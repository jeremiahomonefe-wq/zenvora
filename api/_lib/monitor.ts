import * as Sentry from '@sentry/node';

let on = false;
/** Sends a server error to Sentry when SENTRY_DSN is set. No request bodies, headers or user data. */
export async function report(e: unknown, tags: Record<string, string> = {}) {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return;
  try {
    if (!on) { Sentry.init({ dsn, sendDefaultPii: false, tracesSampleRate: 0, defaultIntegrations: false }); on = true; }
    Sentry.captureException(e, { tags });
    await Sentry.flush(2000); // serverless functions can freeze straight after responding
  } catch { /* monitoring must never break a request */ }
}
