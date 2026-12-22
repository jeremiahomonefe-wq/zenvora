# API reference

Generated from the route tables in `api/_routes/*.ts` by `scripts/gen-docs.mjs`. Do not edit by hand.

**Conventions.** JSON over HTTPS. Customer calls send `Authorization: Bearer <access token>`. Routes marked **encrypted** use the application-level envelope (see `docs/SECURITY.md`): the body is `{v,sid,ts,nonce,iv,ct}` and so is the response. Errors are `{ "error": { "code", "message", "requestId" } }`. Money is always a string of minor units (kobo, micro-USDT).

## Account and PIN

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/me` | customer |  |
| `POST` | `/api/security/pin` | customer | encrypted |

## Admin sign-in and settings

| Method | Path | Who | Body |
|---|---|---|---|
| `POST` | `/api/admin/login` | public | encrypted |
| `POST` | `/api/admin/verify` | public | encrypted |
| `GET` | `/api/admin/me` | any admin |  |
| `POST` | `/api/admin/logout` | any admin |  |
| `GET` | `/api/admin/settings` | any admin |  |
| `POST` | `/api/admin/step-up` | any admin |  |
| `PUT` | `/api/admin/settings` | super_admin, finance | encrypted |

## Admin operations

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/admin/overview` | any admin |  |
| `GET` | `/api/admin/users` | any admin |  |
| `GET` | `/api/admin/users/:id` | any admin |  |
| `POST` | `/api/admin/users/:id/status` | super_admin, operations, compliance | encrypted |
| `GET` | `/api/admin/transactions` | any admin |  |
| `GET` | `/api/admin/transactions/:ref` | any admin |  |
| `POST` | `/api/admin/transactions/:ref/resolve` | super_admin, finance | encrypted |
| `POST` | `/api/admin/adjustments` | super_admin, finance | encrypted |
| `GET` | `/api/admin/audit` | any admin |  |
| `GET` | `/api/admin/reports/transactions` | super_admin, finance, operations, auditor |  |
| `GET` | `/api/admin/reconciliation` | any admin |  |
| `POST` | `/api/admin/reconciliation/run` | super_admin, finance, operations |  |
| `POST` | `/api/admin/provider-balances` | super_admin, finance | encrypted |
| `GET` | `/api/admin/assets` | any admin |  |
| `POST` | `/api/admin/assets/:code/enabled` | super_admin | encrypted |
| `GET` | `/api/admin/support` | any admin |  |
| `GET` | `/api/admin/support/:id` | any admin |  |
| `POST` | `/api/admin/support/:id/reply` | super_admin, operations, support |  |
| `POST` | `/api/admin/support/:id/assign` | super_admin, operations, support |  |
| `POST` | `/api/admin/support/:id/status` | super_admin, operations, support |  |
| `POST` | `/api/admin/support/:id/escalate` | super_admin, operations, support |  |

## Customer sign-in

| Method | Path | Who | Body |
|---|---|---|---|
| `POST` | `/api/auth/register` | public | encrypted |
| `POST` | `/api/auth/verify-email` | public | encrypted |
| `POST` | `/api/auth/login` | public | encrypted |
| `POST` | `/api/auth/refresh` | public |  |
| `POST` | `/api/auth/logout` | customer |  |
| `POST` | `/api/auth/password/forgot` | public | encrypted |
| `POST` | `/api/auth/password/reset` | public | encrypted |

## Account closure

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/account/deletion-request` | customer |  |
| `POST` | `/api/account/deletion-request` | customer | encrypted |
| `POST` | `/api/account/deletion-request/cancel` | customer |  |
| `GET` | `/api/admin/deletions` | super_admin, compliance, operations, auditor |  |
| `POST` | `/api/admin/deletions/:id/decide` | super_admin, compliance | encrypted |

## Crypto deposits, addresses, withdrawals

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/crypto/networks` | customer |  |
| `GET` | `/api/crypto/deposit-address/:chain` | customer |  |
| `GET` | `/api/crypto-addresses` | customer |  |
| `POST` | `/api/crypto-addresses` | customer | encrypted |
| `DELETE` | `/api/crypto-addresses/:id` | customer | encrypted |
| `POST` | `/api/crypto-withdrawals` | customer | encrypted |

## Notifications, statements, rewards, alerts, support

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/notifications` | customer |  |
| `POST` | `/api/notifications/read` | customer |  |
| `GET` | `/api/notification-preferences` | customer |  |
| `PUT` | `/api/notification-preferences` | customer |  |
| `GET` | `/api/statements` | customer |  |
| `GET` | `/api/rewards` | customer |  |
| `GET` | `/api/referrals` | customer |  |
| `GET` | `/api/prices` | customer |  |
| `GET` | `/api/price-alerts` | customer |  |
| `POST` | `/api/price-alerts` | customer |  |
| `DELETE` | `/api/price-alerts/:id` | customer |  |
| `GET` | `/api/support/conversations` | customer |  |
| `POST` | `/api/support/conversations` | customer |  |
| `GET` | `/api/support/conversations/:id` | customer |  |
| `POST` | `/api/support/conversations/:id/messages` | customer |  |

## Identity verification

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/kyc` | customer |  |
| `POST` | `/api/kyc/bvn` | customer | encrypted |

## System

| Method | Path | Who | Body |
|---|---|---|---|
| `POST` | `/api/channel/handshake` | public |  |
| `GET` | `/api/cron` | public |  |
| `GET` | `/api/cron/prices` | public |  |

## Trading

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/assets` | customer |  |
| `POST` | `/api/trades/quote` | customer |  |
| `POST` | `/api/trades` | customer |  |

## Wallet, deposits, withdrawals, bank accounts, webhooks

| Method | Path | Who | Body |
|---|---|---|---|
| `GET` | `/api/wallet` | customer |  |
| `GET` | `/api/transactions` | customer |  |
| `GET` | `/api/transactions/:reference` | customer |  |
| `POST` | `/api/deposits` | customer |  |
| `GET` | `/api/banks` | customer |  |
| `GET` | `/api/payout-accounts` | customer |  |
| `POST` | `/api/payout-accounts` | customer | encrypted |
| `DELETE` | `/api/payout-accounts/:id` | customer | encrypted |
| `POST` | `/api/withdrawals/otp` | customer |  |
| `POST` | `/api/withdrawals` | customer | encrypted |
| `POST` | `/api/webhooks/korapay` | provider signature |  |

## Bitnob webhook (separate function)

| Method | Path | Who | Body |
|---|---|---|---|
| `POST` | `/api/webhooks/bitnob` | provider signature (HMAC-SHA512 of the raw body) | raw |

_83 endpoints._
