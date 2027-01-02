// Checks your Safe Haven setup from your own computer. Read-only: creates nothing and moves no money.
//   SAFEHAVEN_CLIENT_ID=... SAFEHAVEN_PRIVATE_KEY="$(cat private.pem)" SAFEHAVEN_ISSUER=https://your-site node scripts/check-safehaven.mjs
import { createSign } from 'node:crypto';
const { SAFEHAVEN_CLIENT_ID: id, SAFEHAVEN_PRIVATE_KEY: key, SAFEHAVEN_BASE_URL: url = 'https://api.sandbox.safehavenmfb.com', SAFEHAVEN_ISSUER: iss = 'https://localhost' } = process.env;
if (!id || !key) { console.log('Set SAFEHAVEN_CLIENT_ID and SAFEHAVEN_PRIVATE_KEY first.'); process.exit(1); }
const base = url.replace(/\/+$/, ''), now = Math.floor(Date.now() / 1000), part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const head = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss, sub: id, aud: base, iat: now - 30, exp: now + 300 })}`;
const assertion = `${head}.${createSign('RSA-SHA256').update(head).sign(key.replace(/\\n/g, '\n')).toString('base64url')}`;
const r = await fetch(`${base}/oauth2/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: id, client_assertion: assertion, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' }) });
const t = await r.json().catch(() => ({}));
if (!t.access_token) { console.log(`FAIL sign in: HTTP ${r.status} ${t.message ?? t.error_description ?? t.error ?? ''}`); process.exit(1); }
console.log('OK   sign in');
for (const [name, path] of [['bank list', '/transfers/banks'], ['bill services', '/vas/services'], ['your accounts', '/accounts?page=0&limit=10']]) {
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${t.access_token}`, ClientID: t.ibs_client_id } });
  const j = await res.json().catch(() => ({}));
  console.log(Array.isArray(j.data) ? `OK   ${name}: ${j.data.length} ${name === 'your accounts' ? j.data.map((a) => a.accountNumber).join(', ') : ''}` : `FAIL ${name}: HTTP ${res.status} ${j.message ?? ''}`);
}
