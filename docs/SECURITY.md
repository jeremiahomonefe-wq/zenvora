# Security

## What is implemented
| Area | Control | Where |
|---|---|---|
| Transport | HTTPS only, HSTS, CSP, frame blocking, nosniff, strict referrer policy | `vercel.json` |
| App-layer encryption | ECDH P-256 + HKDF to AES-256-GCM on auth, PIN, KYC, bank/crypto address and withdrawal routes. Bound to method, path, timestamp, nonce and session; replay rejected from a Postgres nonce table; 60 s clock window; the server signs the handshake and the browser checks a pinned public key | `api/_lib/channel*.ts`, `apps/web/src/lib/channel.ts` |
| Passwords and PINs | Argon2id; PINs also use a server-side pepper; equal-time handling for unknown accounts | `api/_lib/secrets.ts` |
| Sessions | 10-minute access JWT held in memory; rotating 30-day refresh token in an HttpOnly, Secure, SameSite=Strict cookie; reuse of an old refresh token revokes the session; every request re-checks the session and account in the database | `api/_lib/session.ts` |
| Sensitive data | BVN and names encrypted with versioned AES-256-GCM keys bound to the owner; BVN duplicate detection by keyed hash; selfie never stored | `secrets.ts`, `routes/kyc.ts` |
| Brute force | Per-IP, per-account, OTP, PIN (lock after 5 wrong, 1 hour), BVN (3/day), admin login limits; all in Postgres | `ratelimit.ts`, `otp.ts`, `pin.ts` |
| Withdrawals | KYC verified, name-matched own account only, PIN, emailed code, 24 h wait for new bank accounts and crypto addresses, 24 h pause after a PIN change, daily limit, idempotency key, concurrency-safe reserve | `reserve_withdrawal`, `reserve_crypto_withdrawal` |
| Webhooks | Korapay HMAC-SHA256 of `data`; Bitnob HMAC-SHA512 of the raw body; stored and deduplicated | `korapay.ts`, `bitnob.ts` |
| Admin | Separate login, password plus emailed code on every sign-in, 30-minute sessions, roles, fresh emailed code for sensitive actions, masked emails, append-only audit log | `routes/admin*.ts` |
| Ledger | Balanced journals, immutable entries, no negative customer balances, idempotent posting | `0002_ledger_core.sql` |
| Logging | Keys that look sensitive (bvn, password, otp, pin, token, secret, authorization, cookie, account number) are redacted | `api/_lib/log.ts` |
| Statements | CSV formula injection neutralised; statement refused unless it reconciles | `statement-format.ts`, `statements.ts` |

## What the encryption layer does and does not do
It protects the body of sensitive requests from anyone who can see or alter traffic inside the TLS session (proxies, logging layers, browser extensions that read network bodies are NOT covered). It does not replace HTTPS and it does not hide data from the user's own browser. A signed handshake stops a network attacker substituting their own key.

## Known gaps (be honest with yourself before launch)
1. **No liveness check.** Identity is BVN + selfie-to-photo match. A good photo of the BVN owner may pass. Add Dojah liveness before high limits.
2. **Crypto deposits and trades are trusted on Bitnob's signed webhook** and cannot yet be cross-checked against a Bitnob transaction list.
3. **No automated dependency scanning or secret scanning** is configured. Pin versions are set in `package.json`; add `npm audit` and GitHub secret scanning in CI.
4. **No external penetration test** has been done. The security tests listed in the original brief (IDOR, replay, token reuse, rate-limit bypass, privilege escalation) exist only as design intent plus the unit and SQL tests in `docs/TESTING.md`; run a real test against a deployed staging copy.
5. **Admin adjustments need one admin plus an emailed code.** Consider two-person approval.
6. **Terms of Use and Privacy Policy pages are not written**; the app refers to them.
7. Statement PDFs cover Latin-script names only.
8. Vercel Hobby is licensed for non-commercial use. Move to a paid plan before taking customer funds.
