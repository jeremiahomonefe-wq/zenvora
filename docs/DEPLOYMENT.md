# Deployment

Do this first in a **staging** copy (separate Supabase project, separate Vercel project, provider sandbox credentials). Repeat for production only after staging passes `docs/TESTING.md`.

## 1. Database (Supabase)
1. Create a project. Copy the **pooled** connection string (transaction mode, port 6543) for `DATABASE_URL`.
2. In the SQL editor run, in order: `supabase/migrations/0001` to `0013`.
3. Run each script in `supabase/tests/` (`financial`, `trading`, `crypto`, `operations`, `closure`, `assets`). Each ends with a NOTICE saying all checks passed, and rolls back. **Do not continue if any fails.**
4. Confirm backups: check what your Supabase plan includes. If it has no point-in-time recovery, schedule your own regular database dump and test a restore.
5. Do not expose the service-role key anywhere. The app connects with the database URL from the server only.

## 2. Secrets
`npm install`, then `npm run gen:keys`. Put every printed value in Vercel environment variables (see `docs/ENVIRONMENT.md`). Keep the public key `VITE_SERVER_SIGNING_PUBKEY` for the web build. Add provider keys: `KORAPAY_SECRET_KEY`, `BITNOB_CLIENT_ID`, `BITNOB_CLIENT_SECRET`, `BITNOB_WEBHOOK_SECRET`, `DOJAH_SECRET_KEY`, `DOJAH_APP_ID`, `RESEND_API_KEY`, `MAIL_FROM`. Set `APP_ORIGIN` to the exact site address (https, no trailing slash). Leave `REFERRAL_BONUS_KOBO` empty until you want referral rewards.

## 3. Vercel
1. Import the repository; keep the root as the project root (`vercel.json` sets the build command and output folder).
2. Plan: **Hobby is non-commercial.** Use Pro before taking customer funds. The code needs no change either way: it uses 2 functions and 1 daily cron.
3. Deploy. Open the site: you should see the welcome screen. `GET /api/me` without signing in should answer `401`.
4. Verify the two platform assumptions listed in `docs/TESTING.md` (rewrite keeps the original URL; the Bitnob webhook receives the raw body).

### Check the setup
Open `https://YOUR-DOMAIN/api/health`. Every item should read `ok`. It never shows secret values.

### If the Vercel build fails
| Error | Cause and fix |
|---|---|
| `Could not read package.json ... /apps/web/apps/web/package.json` | The project's **Root Directory** is `apps/web`. Open Project Settings, General, Root Directory, clear it (or set it to the folder that contains `api/`, `apps/` and `vercel.json`), save, and redeploy. If you pushed a parent folder, set it to the `zenvora` subfolder. The API lives in the root `api/` folder, so it will not deploy at all when the root is `apps/web`. |
| `FUNCTION_INVOCATION_FAILED` (plain-text 500) on every `/api` call | The function crashed before our own error handling ran. The known cause was extensionless relative imports in an ES-module project; fixed, and `tests/esm-imports.test.ts` guards it. If it still happens, open Vercel, Logs (or the deployment's Functions tab), filter by the failing path and read the first error line; that line names the real cause (a missing module, a native library, or an environment variable). |
| Handshake or sign-in returns a JSON `internal_error` | Our code is running now. The log line names the cause. The usual ones: `DATABASE_URL` missing or not the pooled string, migrations not run (the rate-limit table is missing), or a missing secret (`CHANNEL_WRAP_KEY`, `SERVER_SIGNING_KEY`, `ACCESS_JWT_SECRET`, `APP_ORIGIN`). |
| Browser says the connection "could not be verified" | `VITE_SERVER_SIGNING_PUBKEY` was missing or wrong at build time. It must match the `SERVER_SIGNING_KEY` pair printed by `npm run gen:keys`; set it in Vercel and redeploy. |
| `3 vulnerabilities` after `npm install` | These come from build-tool packages in `apps/web` (not shipped to customers). In `apps/web` run `npm audit`, then `npm audit fix` (without `--force`), commit the updated `package-lock.json`, and re-check. Do not skip a *critical* item without reading it. |
| `esbuild ... postinstall script not covered by allowScripts` | A warning from newer npm. Safe to ignore, or run `npm install-scripts approve esbuild`. |
| TypeScript errors in `npm run typecheck` | The web build (`vite build`) no longer stops on type errors so a deploy is not blocked, but fix them: run `npm --prefix apps/web run typecheck` locally and in CI. The code was only checked against stand-in library types. |

## 4. Email (Resend)
Add and verify your sending domain (SPF and DKIM records) and set `MAIL_FROM` to an address on it. Register a test user and confirm the code email arrives.

## 5. Webhooks
| Provider | URL | Secret |
|---|---|---|
| Korapay | `https://YOUR-DOMAIN/api/webhooks/korapay` | your Korapay secret key (signature) |
| Bitnob | `https://YOUR-DOMAIN/api/webhooks/bitnob` | `BITNOB_WEBHOOK_SECRET` |
Enable the events: Korapay charge and transfer events; Bitnob `deposit.success`, `trade.*`, `transfer.*`.

## 6. First admin and settings
1. `node scripts/create-admin.mjs you@company.com super_admin`, run the printed SQL.
2. Open `/admin`, sign in, set fees, limits and the PIN and verification thresholds you want.

## 7. Turn things on, one at a time
1. Naira top-ups and withdrawals (Korapay sandbox first): small deposit, verify the credit, add a bank account, withdraw.
2. Switch each coin on from `/admin` (Assets tab) only after its Bitnob sandbox checks pass. All coins start off. Start with USDT.
3. Fund the Bitnob Naira balance before testing trades.
4. Optional: point a free external scheduler at `GET https://YOUR-DOMAIN/api/cron/prices` with header `Authorization: Bearer <CRON_SECRET>` every 5 minutes. Vercel sends the same header to the daily cron automatically when `CRON_SECRET` is set.

## 8. Monitoring (recommended, not built)
Application logs are structured JSON with a request id on every line (Vercel, Logs). Set alerts for: failed webhooks, reconciliation "critical" above zero, a missed daily cron, and spikes in 5xx. Add an error reporter (for example Sentry) before launch.

## Rollback
Deploy the previous Vercel build. Database migrations are additive; do not edit applied migrations, add a new numbered one.

## Providers: Anchor (Naira) and Breet (crypto)
- Run migrations up to `0018`. Variables: see `.env.example`. Remove KORAPAY_*, BITNOB_* and QUIDAX_*.
- Test your Anchor key: `node scripts/check-anchor.mjs`.
- Anchor webhook: `https://YOUR-DOMAIN/api/webhooks/anchor` (payin.received, nip.transfer.*).
- Breet webhook: `https://YOUR-DOMAIN/api/webhooks/breet`.
- Deposits use reserved accounts (`POST /pay/reserved-account`). Anchor offers this only in PRODUCTION, to organisations with a payment programme. Default limit: 1,000 accounts.
- Customer flow: BVN and selfie (Dojah) -> one tap -> account number. Money lands in the payout/settlement account set on your Anchor dashboard.
- Crypto: Breet converts deposits into your Breet balance. Customers' coin balances are in this app's ledger, and buy, sell and convert are trades against your company.
  You carry the price risk. Keep your Breet balance above what customers hold. Set fee and spread in Admin, Fee configuration.
- Withdrawals and bills are paid from ANCHOR_SOURCE_ACCOUNT_ID. Make sure deposits settle there, or keep it funded.

## Bills, transfers and controls
- Anchor must enable bill payments. Add `bills.successful` and `bills.failed` to the Anchor webhook.
- Bills are paid from ANCHOR_SOURCE_ACCOUNT_ID, so keep it funded.
- The missed-deposit check runs while the app is in use and once a day. For quiet hours, have a scheduler call `GET /api/cron/prices` every 10 minutes with the header `Authorization: Bearer YOUR_CRON_SECRET`.
- Limits and fraud thresholds: Admin, Fee and limits. Held accounts: Admin, Fraud review.
- Sentry (optional): set SENTRY_DSN and VITE_SENTRY_DSN.

## More coins
Admin, Coins, Load coins from Breet, then switch coins on one at a time. Sending works for USDT, USDC, BTC, LTC, DOGE and BCH only.
Coins priced under NGN 10 each are refused. Test each coin with a small deposit before switching it on for customers.
