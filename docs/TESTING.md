# Testing

## Automated, runs anywhere
`npm test` runs 41 Node tests (no database or network needed):
| File | Covers |
|---|---|
| `channel.test.ts` | browser and server derive the same key; replay rejected; wrong server key rejected; method/path binding; key wrapping |
| `money.test.ts` | exact kobo conversion, rejection of bad amounts, strict own-account name matching |
| `korapay.test.ts` | payout outcomes (a 5xx or timeout is never a failure), verification mapping, webhook signature |
| `bitnob.test.ts` | request signing exactly as documented, order outcomes, webhook signature, exact crypto units |
| `kyc_settings_crypto.test.ts` | Dojah name and selfie matching, admin setting limits and roles, crypto withdrawal outcomes, address creation |
| `chains.test.ts` | address formats per network (a Tron address is rejected on Ethereum) |
| `format.test.ts` | money entry and display in the browser |
| `statement.test.ts` | statement reconciliation, CSV injection, Lagos time, PDF structure and page numbers, notification wording |

Also: `npm run typecheck` (strict), and `tsc -p tsconfig.check.json` (checks our own code against stand-in library types; 0 errors at the last run).

## Database integrity scripts (run in Supabase SQL editor)
Each rolls back and ends with `ALL ... CHECKS PASSED`. Six scripts.
| Script | Proves |
|---|---|
| `financial_integrity.sql` | a deposit credits once; wrong or late confirmations are held; ledger is immutable and balanced; no overdraft; withdrawal rules (waiting period, restriction, minimum, limit); replay safe; UNKNOWN keeps funds; release and settle happen once; state machine; wrong-owner account refused |
| `trading_integrity.sql` | quote reuse, expiry, overspend, settle once, late fill to review, sell back, books balance |
| `crypto_integrity.sql` | a deposit delivered five times credits once; unknown address, wrong network, other coin never credit; withdrawal rules and fee; failure releases once |
| `operations_integrity.sql` | one notification per event; points once per trade, reversed with the trade, daily cap, levels; referrals (disabled, unverified, volume, once, shared device); adjustments |
| `assets_integrity.sql` | platform accounts for every coin; a switched-off coin is never credited, traded or sent; USDC deposits, withdrawals and fee; BTC trade settles once with fee; adjustments in any coin |
| `closure_integrity.sql` | closure refused with balance or open transactions; sessions and saved accounts closed; ledger untouched; repeat is a no-op |

## Not yet done (do these on staging)
- Run everything above against the real database. The SQL has never been executed.
- `npm install` and `npm run build` in `apps/web`; fix whatever the real compiler reports.
- Security tests from the brief against a deployed staging copy: unauthorised access and IDOR (one customer reading another's transactions, accounts, statements, support threads), replayed requests, reused refresh tokens, rate-limit bypass, privilege escalation across admin roles, XSS and CSRF checks, webhook signature bypass attempts.
- Load test of the router and a concurrent-withdrawal test through the API (the database test proves the locking; the API path is untested).

## Provider details to confirm in each sandbox
These were taken from provider documentation and spec summaries, not from a live call.
- **Korapay**: payout status path `GET /transactions/{reference}`; shape of the charge-verify answer (status, amount, currency); that `notification_url` is honoured on `charges/initialize`; account-resolve answer.
- **Bitnob, per coin before switching it on**: that an NGN pair exists for USDC and BTC (quote and order), the supported-chains endpoint `GET /api/stablecoins/supported-chains` and its answer shape, Bitcoin deposit address and withdrawal parameters (BTC is trade-only until then), and the minimum withdrawal per coin.
- **Bitnob**: quote path `POST /api/trading/quotes` and its fields (`id`, `price`, `expires_at`, `receive_quantity`, `receive_currency`); that a repeated Naira order returns the original; address creation answer (`data.address`); webhook payload layout (where `reference` and `event_id` sit for `trade.*` and `transfer.*`); minimum withdrawal and enabled USDT networks.
- **Dojah**: names in the selfie-verify answer (`first_name`, `last_name`), test BVN `22222222222`.
- **Vercel**: the `/api/:path*` rewrite keeps the original URL in `req.url`; `api/bitnob-webhook.ts` receives the unparsed body (`bodyParser: false`); the cron sends `Authorization: Bearer $CRON_SECRET`.
