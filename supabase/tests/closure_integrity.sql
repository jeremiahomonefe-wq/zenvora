-- Run after migrations 0001-0008. Rolls back; leaves no data.
begin;
do $$
declare u uuid; req uuid; dep uuid; n int; fail_msg text; r text; entries_before int; tx uuid;
begin
  insert into users (email, password_hash, email_verified_at) values ('cl-a@test.local','x',now()) returning id into u;
  insert into user_profiles (user_id, username, phone, full_name) values (u, 'closeme', '0800', 'TEST PERSON'); insert into user_security (user_id) values (u);
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side) select u, k, 'NGN', 'C' from unnest(array['user_available','user_reserved','user_pending']) k;
  insert into user_sessions (user_id, refresh_hash, expires_at) values (u, 'h', now() + interval '1 day');
  insert into payout_accounts (user_id, bank_code, bank_name, account_number_enc, account_hash, account_last4, account_name_enc, active_from) values (u, '044', 'Bank', 'e', 'h', '1234', 'e', now() - interval '1 day');
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('CL-D', u, 'deposit', 'PENDING', 'NGN', 100000, 'korapay', 'cl-d') returning id into dep;
  perform credit_deposit(dep, 'CL-D', 100000, 'test');
  insert into account_deletion_requests (user_id) values (u) returning id into req;
  -- 1. cannot close with money in the wallet
  begin perform close_account(req, null, 'note'); fail_msg := 'closed'; exception when others then fail_msg := case when sqlerrm = 'balance_not_zero' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 1 FAILED: closed with a balance (%)', fail_msg; end if;
  -- 2. empty the wallet via an admin debit; an unfinished transaction still blocks closure
  perform admin_adjust(gen_random_uuid(), u, 'NGN', 'debit', 100000, 'test: empty the wallet before closing', 'cl-adj');
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('CL-OPEN', u, 'deposit', 'PENDING', 'NGN', 5000, 'korapay', 'cl-open') returning id into tx;
  begin perform close_account(req, null, 'note'); fail_msg := 'closed'; exception when others then fail_msg := case when sqlerrm = 'open_transactions' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 2 FAILED: closed with an open transaction (%)', fail_msg; end if;
  perform set_tx_status(tx, 'EXPIRED', 'test');
  select count(*) into entries_before from ledger_entries where journal_id in (select id from ledger_journals where user_id = u);
  -- 3. now it closes: status, sessions, saved accounts and optional details are handled
  r := close_account(req, null, 'approved in test');
  if r <> 'closed' or (select status from users where id = u) <> 'closed' then raise exception 'CHECK 3 FAILED: (%)', r; end if;
  if exists (select 1 from user_sessions where user_id = u and revoked_at is null) then raise exception 'CHECK 3 FAILED: sessions still active'; end if;
  if exists (select 1 from payout_accounts where user_id = u and status = 'active') then raise exception 'CHECK 3 FAILED: bank account still active'; end if;
  if (select username from user_profiles where user_id = u) is not null or (select phone from user_profiles where user_id = u) is not null then raise exception 'CHECK 3 FAILED: optional details kept'; end if;
  -- 4. financial records are untouched, and closing twice does nothing
  select count(*) into n from ledger_entries where journal_id in (select id from ledger_journals where user_id = u);
  if n <> entries_before or n = 0 then raise exception 'CHECK 4 FAILED: ledger entries changed (% vs %)', n, entries_before; end if;
  if (select count(*) from transactions where user_id = u) < 3 then raise exception 'CHECK 4 FAILED: transactions removed'; end if;
  if close_account(req, null, 'again') <> 'approved' then raise exception 'CHECK 4 FAILED: second close not a no-op'; end if;
  raise notice 'ALL CLOSURE INTEGRITY CHECKS PASSED';
end $$;
rollback;
