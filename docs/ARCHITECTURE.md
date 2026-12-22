# Architecture

## Shape of the system
```mermaid
flowchart LR
  B[Browser: React app + /admin] -->|HTTPS, sensitive routes also encrypted| API[Vercel function api/index.ts]
  KW[Korapay] -->|signed webhook| API
  BW[Bitnob] -->|signed webhook| BF[Vercel function api/bitnob-webhook.ts]
  API --> DB[(Supabase Postgres)]
  BF --> DB
  API -->|server-side only| K[Korapay API]
  API -->|server-side only| BN[Bitnob API]
  API -->|server-side only| DJ[Dojah API]
  API -->|outbox| RS[Resend email]
  CRON[Daily cron + optional external pinger] --> API
```
- The browser never talks to a provider or to Supabase. Supabase is used as Postgres only; every table has row-level security enabled with no policies, so its public API can read nothing.
- Two serverless functions (of 12 allowed on the free plan): the API router and the Bitnob webhook (it needs the raw body for its signature).
- Nothing relies on server memory between requests. Sessions, nonces, rate limits, queued emails and transaction state all live in Postgres.

## Where the money is
The **internal ledger is the source of truth**. Provider balances are never trusted; they are only compared against the ledger (reconciliation).

Accounts (`ledger_accounts`): per customer and asset `user_available`, `user_reserved`, `user_pending`; platform `provider_clearing`, `trade_clearing`, `platform_fees`, `promotions`, `adjustments`, `suspense`, `platform_treasury`. Amounts are integers of the smallest unit (kobo, micro-USDT, sats). A journal is a set of debit and credit entries that must balance per asset; this is enforced by a deferred database constraint at commit. Posted entries cannot be updated or deleted (triggers). Mistakes are fixed with new journals, never edits.

| Flow | Journal(s) |
|---|---|
| Naira top-up (after Korapay verifies) | debit provider_clearing, credit customer available |
| Withdrawal start | debit available, credit reserved (amount + fee) |
| Withdrawal paid | debit reserved, credit provider_clearing (amount), credit platform_fees (fee) |
| Withdrawal definitively failed | debit reserved, credit available (once) |
| Buy/sell start | debit available, credit reserved |
| Trade filled | debit reserved; credit trade_clearing (sent asset) and platform_fees; debit trade_clearing (received asset); credit customer available |
| Crypto deposit | debit provider_clearing, credit customer available |
| Referral reward | debit promotions, credit referrer available |
| Admin adjustment | against `adjustments`, with reason and admin id |

Every journal has a unique reference and a unique idempotency key. Posting the same key twice returns the first result and changes nothing.

## Transaction state machine
```mermaid
stateDiagram-v2
  [*] --> INITIATED
  [*] --> PENDING
  INITIATED --> PENDING
  PENDING --> PROCESSING
  PENDING --> UNKNOWN: timeout / 5xx (money stays held)
  PROCESSING --> UNKNOWN
  UNKNOWN --> PROCESSING
  PENDING --> SUCCESSFUL
  PROCESSING --> SUCCESSFUL
  UNKNOWN --> SUCCESSFUL
  PENDING --> FAILED: provider definitively refused
  PROCESSING --> FAILED
  UNKNOWN --> FAILED: provider says failed
  PENDING --> EXPIRED
  PENDING --> REQUIRES_REVIEW
  UNKNOWN --> REQUIRES_REVIEW
  FAILED --> REQUIRES_REVIEW: late confirmation
  EXPIRED --> REQUIRES_REVIEW: late confirmation
  REQUIRES_REVIEW --> SUCCESSFUL: admin
  REQUIRES_REVIEW --> FAILED: admin
  SUCCESSFUL --> REVERSED
```
Only database functions and verified provider answers change a status; the table of allowed moves is enforced by a trigger. The browser can never set a status.

## Rules that decide outcomes
1. A payment redirect is never proof. A deposit is credited only after the provider's own verification API confirms the exact amount in NGN.
2. A timeout, gateway error or unreadable answer is **UNKNOWN, never failure**. Money stays held. The result is read from the provider (same-reference re-send for Bitnob; status query for Korapay) or from a signed webhook.
3. Money is released back exactly once, and only on a definitive refusal or a definitive "failed" status.
4. A provider confirmation that arrives after we closed a transaction goes to REQUIRES_REVIEW. It is never silently applied.
5. Webhooks are stored first, deduplicated, then processed idempotently from the provider's own answer.

## Time-based work on the free plan
One daily cron (`/api/cron`): cleans expired nonces, sessions and codes; re-checks unfinished payments with providers; pays qualifying referrals; refreshes the price and fires alerts; sends queued emails; runs the reconciliation report. Because daily is slow, unfinished items are also checked whenever the customer opens them, on every webhook, and (optionally) by an external pinger calling `/api/cron/prices` every few minutes.
