// Checks your Anchor key from your own computer. Read-only: it creates nothing and moves no money.
//   ANCHOR_API_KEY=... ANCHOR_BASE_URL=https://api.sandbox.getanchor.co node scripts/check-anchor.mjs
const base = (process.env.ANCHOR_BASE_URL ?? 'https://api.sandbox.getanchor.co').replace(/\/+$/, ''), key = process.env.ANCHOR_API_KEY;
if (!key) { console.log('Set ANCHOR_API_KEY first.'); process.exit(1); }
async function check(name, path, show) {
  try {
    const r = await fetch(base + path, { headers: { 'x-anchor-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => null);
    if (!r.ok) return console.log(`FAIL ${name}: HTTP ${r.status} ${j?.errors?.[0]?.detail ?? ''}`);
    console.log(`OK   ${name}: ${show(j)}`);
  } catch (e) { console.log(`FAIL ${name}: ${e.message}`); }
}
await check('API key and bank list', '/api/v1/banks', (j) => `${j.data.length} banks`);
await check('FBO account (use its id as ANCHOR_SOURCE_ACCOUNT_ID)', '/api/v1/accounts?accountType=FBO', (j) => (j.data.length ? j.data.map((a) => a.id).join(', ') : 'none found: ask Anchor to set up sub-accounts'));
await check('customers', '/api/v1/customers', (j) => `${j.data?.length ?? 0} returned`);
