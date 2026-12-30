# Security

## If your database was ever live before migration 0017
Check for tampering: see the queries below, then rotate the Supabase keys.
```sql
-- money movements with no matching provider record or admin approval
select j.reference, j.type, j.posted_at from ledger_journals j where j.type = 'adjustment' order by posted_at desc;
select reference, type, amount, created_at from transactions t where type = 'deposit' and status = 'SUCCESSFUL'
  and not exists (select 1 from provider_transactions p where p.provider_ref in (t.provider_ref, t.reference));
-- transactions marked by something other than the app
select * from transaction_events where source not in ('system','webhook','verify','admin','cron') order by created_at desc limit 100;
select code, enabled from assets;
```

## Open risks (not fixed in code)
1. No liveness detection: a photo of someone plus their BVN can pass identity checks.
2. The PIN lock screen is a privacy screen. The server does not require it for reading data.
3. Admin sign-in is password plus email code, on the same website as customers. Add an authenticator app and an IP allowlist.
4. Anyone can lock a customer's password login for a while by guessing wrongly (passkeys still work).
5. Reversed bank deposits are not detected.
6. The app connects to the database as the owner. Use a restricted role.
7. Trading: your company carries price risk; selling has no spread.
8. No independent penetration test has been done.

## Before each release
Run `npm audit`, the tests, and every file in `supabase/tests/` (includes `security_lockdown.sql`).
