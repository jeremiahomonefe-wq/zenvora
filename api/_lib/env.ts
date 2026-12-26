// Dashboards keep pasted quotes and spaces literally, which silently breaks keys, so strip them.
const req = (k: string) => { const v = process.env[k]?.trim().replace(/^(["'])([\s\S]*)\1$/, '$2'); if (!v) throw new Error(`Missing env ${k}`); return v; };
export const env = {
  get DATABASE_URL() { return req('DATABASE_URL'); },
  get APP_ORIGIN() { return req('APP_ORIGIN').replace(/\/+$/, ''); },
  get ACCESS_JWT_SECRET() { return req('ACCESS_JWT_SECRET'); },
  get CHANNEL_WRAP_KEY() { return Buffer.from(req('CHANNEL_WRAP_KEY'), 'base64'); },
  get SERVER_SIGNING_KEY() { return req('SERVER_SIGNING_KEY').replace(/\\n/g, '\n'); },
  get FIELD_KEYS() { return JSON.parse(req('FIELD_KEYS')) as Record<string, string>; },
  get FIELD_KEY_CURRENT() { return req('FIELD_KEY_CURRENT'); },
  get BVN_INDEX_KEY() { return req('BVN_INDEX_KEY'); },
  get OTP_PEPPER() { return req('OTP_PEPPER'); },
  get PIN_PEPPER() { return Buffer.from(req('PIN_PEPPER'), 'base64'); },
  get RESEND_API_KEY() { return req('RESEND_API_KEY'); },
  get MAIL_FROM() { return req('MAIL_FROM'); },
  get KORAPAY_SECRET_KEY() { return req('KORAPAY_SECRET_KEY'); },
  get BITNOB_CLIENT_ID() { return req('BITNOB_CLIENT_ID'); },
  get BITNOB_CLIENT_SECRET() { return req('BITNOB_CLIENT_SECRET'); },
  get BITNOB_WEBHOOK_SECRET() { return req('BITNOB_WEBHOOK_SECRET'); },
  get DOJAH_SECRET_KEY() { return req('DOJAH_SECRET_KEY'); },
  get DOJAH_APP_ID() { return req('DOJAH_APP_ID'); },
  get ADMIN_JWT_SECRET() { return req('ADMIN_JWT_SECRET'); },
  get CRON_SECRET() { return req('CRON_SECRET'); },
};
