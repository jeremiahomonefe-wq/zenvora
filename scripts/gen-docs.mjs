// Generates docs/API.md and docs/ENVIRONMENT.md from the source. Run: node scripts/gen-docs.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const ROLES = { ALL: 'any admin', FIN: 'super_admin, finance', OPS: 'super_admin, operations, compliance', SUP: 'super_admin, operations, support' };
const files = readdirSync('api/_routes').filter((f) => f.endsWith('.ts')).sort();
const TITLE = { account: 'Account and PIN', admin: 'Admin sign-in and settings', adminOps: 'Admin operations', auth: 'Customer sign-in', closure: 'Account closure', crypto: 'Crypto deposits, addresses, withdrawals', engagement: 'Notifications, statements, rewards, alerts, support', kyc: 'Identity verification', system: 'System', trades: 'Trading', wallet: 'Wallet, deposits, withdrawals, bank accounts, webhooks' };
let md = '# API reference\n\nGenerated from the route tables in `api/_routes/*.ts` by `scripts/gen-docs.mjs`. Do not edit by hand.\n\n' +
  '**Conventions.** JSON over HTTPS. Customer calls send `Authorization: Bearer <access token>`. Routes marked **encrypted** use the application-level envelope (see `docs/SECURITY.md`): the body is `{v,sid,ts,nonce,iv,ct}` and so is the response. Errors are `{ "error": { "code", "message", "requestId" } }`. Money is always a string of minor units (kobo, micro-USDT).\n\n';
let count = 0;
for (const f of files) {
  const src = readFileSync(`api/_routes/${f}`, 'utf8'), rows = [];
  for (const m of src.matchAll(/\{ method: '(\w+)', path: '([^']+)'([^\n]*)/g)) {
    const [, method, path, rest] = m;
    const admin = /admin: (\w+|\[[^\]]*\])/.exec(rest)?.[1];
    const who = admin ? (ROLES[admin] ?? admin.replace(/[\[\]']/g, '')) : /auth: true/.test(rest) ? 'customer' : /webhook: true/.test(rest) ? 'provider signature' : 'public';
    rows.push(`| \`${method}\` | \`${path}\` | ${who} | ${/secure: true/.test(rest) ? 'encrypted' : ''} |`); count++;
  }
  if (rows.length) md += `## ${TITLE[f.replace('.ts', '')] ?? f}\n\n| Method | Path | Who | Body |\n|---|---|---|---|\n${rows.join('\n')}\n\n`;
}
md += `## Bitnob webhook (separate function)\n\n| Method | Path | Who | Body |\n|---|---|---|---|\n| \`POST\` | \`/api/webhooks/bitnob\` | provider signature (HMAC-SHA512 of the raw body) | raw |\n\n`;
md += `_${count + 1} endpoints._\n`;
writeFileSync('docs/API.md', md);

const env = readFileSync('api/_lib/env.ts', 'utf8'), ex = readFileSync('.env.example', 'utf8');
const names = [...env.matchAll(/get (\w+)\(\)/g)].map((m) => m[1]);
const comment = (n) => (new RegExp(`^${n}=.*?#\\s*(.*)$`, 'm').exec(ex)?.[1] ?? '').trim();
let e = '# Environment variables\n\nGenerated from `api/_lib/env.ts` and `.env.example`. Set them in Vercel (Project, Settings, Environment Variables). `npm run gen:keys` generates every secret that is not issued by a provider. Never commit real values.\n\n| Variable | Notes |\n|---|---|\n';
for (const n of names) e += `| \`${n}\` | ${comment(n) || 'required'} |\n`;
e += `| \`REFERRAL_BONUS_KOBO\` | optional; leave empty to keep referral rewards disabled |\n| \`DOJAH_BASE\` | optional; \`https://sandbox.dojah.io\` while testing |\n| \`VITE_SERVER_SIGNING_PUBKEY\` | web build only; public key printed by \`npm run gen:keys\` |\n`;
writeFileSync('docs/ENVIRONMENT.md', e);
console.log(`API.md: ${count + 1} endpoints, ENVIRONMENT.md: ${names.length + 3} variables`);
