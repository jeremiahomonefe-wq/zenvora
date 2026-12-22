# Admin operations guide

Sign in at `/admin` with your work email, password and the code emailed to you. Sessions last 30 minutes. Create admins with `node scripts/create-admin.mjs email role`.

| Role | Can |
|---|---|
| super_admin | everything |
| finance | fees, limits that are not security-related, resolve items, adjustments, provider balances, reconciliation, exports |
| operations | users (status), reconciliation, support, view the rest |
| compliance | users (status, full email), account closures |
| support | support inbox, full email on request (logged) |
| auditor | read-only everywhere, audit log, exports |

## Every day (10 minutes)
1. **Overview.** Look at "Needs review", "Failed webhooks" and the last reconciliation.
2. **Reconciliation, Run now.** Anything under *Critical* needs action today: a provider says paid but we did not credit, amounts differ, journals do not balance, duplicates.
3. **Transactions, filter Status = REQUIRES_REVIEW (and UNKNOWN).** Open each one and read its history and provider records.
4. **Support inbox.** Escalated conversations come first.

## Resolving an item under review
Open the transaction. Check the provider's own dashboard first.
- Withdrawal or crypto withdrawal: *Release* if the provider did not pay (money goes back to the customer, once). *Mark successful* if it did pay.
- Trade: *Release* if no order filled, *Mark successful* if it did.
- Deposit: *Mark successful* only if the provider shows the exact amount received; otherwise *Release* and use an adjustment if a different amount really arrived.
- If the screen says "funds not held", the money was already returned. Use a documented adjustment instead.
Each decision needs a fresh emailed code and a note, and is written to the audit log.

## Adjustments
In the Users tab, pick the customer, choose credit or debit, amount, and a reason of at least 10 characters. It is posted as a separate transaction. Posted history is never edited.

## Fees and limits
Settings tab. Changes need an emailed code and apply to new quotes and transactions only. Each value has a safe minimum and maximum.

## Provider balances
Reconciliation tab, "Record a provider balance". Enter each provider's dashboard balance at least weekly. The report compares how much it changed with how much the ledger says it should have; the difference includes treasury transfers and provider fees, so it is a prompt to look.

## Treasury
Trades spend your Naira balance at Bitnob while Naira collected from customers sits at Korapay. Move Naira from Korapay to Bitnob on a schedule you choose and keep a record. If Bitnob runs short, trades are refused cleanly and customers are given their money back.

## Incidents
| Symptom | What to do |
|---|---|
| Payout stuck in UNKNOWN | Nothing is lost; money stays held. The next check, webhook or cron reads the real result. If it is still unknown after a day it moves to review. Check the provider dashboard and resolve. |
| Failed webhooks > 0 | Open Reconciliation, read the error, fix the cause, and the provider will retry. |
| Provider outage | Customers see errors or "confirming". Nothing is credited or released without a confirmed answer. |
| Suspected account takeover | Users, set status *Suspended* (signs the customer out everywhere), then contact them through support. |
| Admin laptop lost | Disable that admin (`update admin_users set status = 'disabled'`) and rotate `ADMIN_JWT_SECRET`. |
