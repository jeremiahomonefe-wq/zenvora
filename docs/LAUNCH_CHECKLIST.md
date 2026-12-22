# Launch checklist

Tick every box in staging, then again in production. Items marked (blocker) must not be skipped.

## Legal and business
- [ ] (blocker) Written advice on whether you need a licence to offer crypto buy, sell and custody services in Nigeria, and what your obligations are.
- [ ] (blocker) Written advice on holding BVN and selfie data (consent, retention, breach reporting) and on how long identity and transaction records must be kept. The account-closure flow keeps them; confirm the period.
- [ ] (blocker) Terms of Use and Privacy Policy written, reviewed and linked in the app. They are not written yet.
- [ ] Your fees, limits and minimums decided and set on `/admin`.
- [ ] A treasury routine for moving Naira from Korapay to Bitnob, and a person responsible.

## Platform
- [ ] (blocker) Vercel on a paid plan.
- [ ] (blocker) All nine migrations run; all six SQL test scripts pass on the production database.
- [ ] (blocker) Backups confirmed and a restore tested.
- [ ] `npm run build` and `npm test` pass; real strict typecheck passes.
- [ ] Domain, HTTPS, Resend domain verified, emails arrive.
- [ ] Every item in the "provider details to confirm" list is confirmed in sandbox.
- [ ] Production provider keys in Vercel; sandbox keys removed; webhooks registered and tested with a real event each.

## Coins
- [ ] For each coin you switch on: Naira trading pair confirmed, quote and order tested both ways, deposit on every network you offer (and a wrong-network deposit is NOT credited), withdrawal to a saved address, minimum and fee set on `/admin`.
- [ ] Bitnob balance funded in every coin customers can sell you and in Naira for buys.

## Money safety rehearsals (sandbox, then tiny amounts live)
- [ ] Deposit succeeds, fails, and is abandoned; each ends correctly.
- [ ] Deposit confirmed twice: credited once.
- [ ] Withdrawal succeeds; fails; times out (simulate): money stays held, then resolves.
- [ ] A customer tries two withdrawals at once: only one can spend the balance.
- [ ] Trade fills; trade refused for low Bitnob balance returns the customer's money.
- [ ] Crypto deposit on the right network credits; wrong network does not.
- [ ] Reconciliation shows no critical items after the rehearsals.

## Security
- [ ] (blocker) Dojah liveness added, or limits kept very low until it is.
- [ ] (blocker) Independent penetration test, or at minimum the security checks in `docs/TESTING.md` done by someone who did not write the code.
- [ ] Dependency and secret scanning in CI. Error reporting and alerts (failed webhooks, reconciliation critical, missed cron, 5xx spikes).
- [ ] Admin accounts created for named people only; roles reviewed.
- [ ] Secrets rotated from any value ever shared in chat or email.

## First week
- [ ] Start with low limits and few customers. Review reconciliation and the audit log every day.
