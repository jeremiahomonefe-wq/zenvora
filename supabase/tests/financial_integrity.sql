-- Financial integrity checks. Run in the Supabase SQL editor AFTER migrations 0001-0003.
-- Everything runs inside one transaction that is rolled back, so it leaves no data behind.
-- Any failed check raises an exception with the name of the check. A final NOTICE means all passed.
begin;
do $$
declare
  u uuid; u2 uuid; av uuid; rs uuid; cl uuid; pa uuid; tx uuid; tx2 uuid; j1 uuid; j2 uuid; r text; n int; bal numeric;
  fail_msg text;
  procedure_dummy int;
begin
  insert into users (email, password_hash, email_verified_at) values ('it-a@test.local', 'x', now()) returning id into u;
  insert into users (email, password_hash, email_verified_at) values ('it-b@test.local', 'x', now()) returning id into u2;
  insert into user_profiles (user_id) values (u), (u2);
  insert into user_security (user_id) values (u), (u2);
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side) values (u,'user_available','NGN','C'),(u,'user_reserved','NGN','C'),(u,'user_pending','NGN','C');
  select id into av from ledger_accounts where owner_user_id = u and kind = 'user_available';
  select id into rs from ledger_accounts where owner_user_id = u and kind = 'user_reserved';
  select id into cl from ledger_accounts where owner_user_id is null and kind = 'provider_clearing' and asset = 'NGN';

  -- 1. A deposit credits exactly once, even when confirmed five times
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('IT-DEP-1', u, 'deposit', 'PENDING', 'NGN', 100000, 'korapay', 'idem-dep-1') returning id into tx;
  for i in 1..5 loop perform credit_deposit(tx, 'IT-DEP-1', 100000, 'test'); end loop;
  select balance into bal from ledger_accounts where id = av;
  if bal <> 100000 then raise exception 'CHECK 1 FAILED: duplicate confirmations credited % instead of 100000', bal; end if;

  -- 2. Wrong amount from the provider never credits; it goes to review
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('IT-DEP-2', u, 'deposit', 'PENDING', 'NGN', 50000, 'korapay', 'idem-dep-2') returning id into tx2;
  r := credit_deposit(tx2, 'IT-DEP-2', 40000, 'test');
  select balance into bal from ledger_accounts where id = av;
  if r <> 'needs_review' or bal <> 100000 then raise exception 'CHECK 2 FAILED: amount mismatch handling (%, %)', r, bal; end if;

  -- 3. A confirmation that arrives after the deposit was closed is held for review, not credited
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('IT-DEP-3', u, 'deposit', 'PENDING', 'NGN', 20000, 'korapay', 'idem-dep-3') returning id into tx2;
  perform fail_deposit(tx2, 'test', 'x');
  r := credit_deposit(tx2, 'IT-DEP-3', 20000, 'test');
  select balance into bal from ledger_accounts where id = av;
  if r <> 'needs_review' or bal <> 100000 then raise exception 'CHECK 3 FAILED: late confirmation (%, %)', r, bal; end if;

  -- 4. Posted entries cannot be edited or deleted
  begin update ledger_entries set amount = 1 where journal_id = (select id from ledger_journals where idempotency_key = 'deposit:' || tx limit 1); fail_msg := 'updated';
  exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 4 FAILED: ledger entry was editable'; end if;
  begin delete from ledger_journals; fail_msg := 'deleted'; exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 4 FAILED: journal was deletable'; end if;

  -- 5. An unbalanced journal is rejected
  begin
    perform post_journal('IT-BAD', 'idem-bad', 'test', u, null, null, '{}'::jsonb,
      jsonb_build_array(jsonb_build_object('account_id', cl, 'side', 'D', 'amount', '100'), jsonb_build_object('account_id', av, 'side', 'C', 'amount', '90')));
    set constraints all immediate; fail_msg := 'accepted';
  exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 5 FAILED: unbalanced journal accepted'; end if;

  -- 6. A user cannot spend more than they have, and fractional amounts are refused
  begin
    perform post_journal('IT-OVER', 'idem-over', 'test', u, null, null, '{}'::jsonb,
      jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', '100001'), jsonb_build_object('account_id', cl, 'side', 'C', 'amount', '100001')));
    fail_msg := 'allowed';
  exception when check_violation then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 6 FAILED: overdraft allowed'; end if;
  begin
    perform post_journal('IT-FRAC', 'idem-frac', 'test', u, null, null, '{}'::jsonb,
      jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', '10.5'), jsonb_build_object('account_id', cl, 'side', 'C', 'amount', '10.5')));
    fail_msg := 'allowed';
  exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 6 FAILED: fractional amount accepted'; end if;

  -- 7. Same idempotency key twice posts one journal
  j1 := post_journal('IT-IDEM-1', 'idem-same', 'test', u, null, null, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', '1'), jsonb_build_object('account_id', cl, 'side', 'C', 'amount', '1')));
  j2 := post_journal('IT-IDEM-2', 'idem-same', 'test', u, null, null, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', '1'), jsonb_build_object('account_id', cl, 'side', 'C', 'amount', '1')));
  select balance into bal from ledger_accounts where id = av;
  if j1 <> j2 or bal <> 99999 then raise exception 'CHECK 7 FAILED: idempotency (%, %)', j1 = j2, bal; end if;

  -- 8. Withdrawal rules: cooling-off, restriction, minimum, daily limit, overdraft, idempotent replay
  insert into payout_accounts (user_id, bank_code, bank_name, account_number_enc, account_hash, account_last4, account_name_enc, active_from)
    values (u, '044', 'Access', 'enc', 'h1', '6789', 'enc', now() + interval '24 hours') returning id into pa;
  begin perform reserve_withdrawal(u, 'idem-w0', 'IT-W0', 20000, pa, 'korapay'); fail_msg := 'allowed';
  exception when others then fail_msg := case when sqlerrm = 'payout_account_cooling_off' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 8a FAILED: new account not in cooling-off (%)', fail_msg; end if;
  update payout_accounts set active_from = now() - interval '1 minute' where id = pa;
  update user_security set payout_restricted_until = now() + interval '1 hour' where user_id = u;
  begin perform reserve_withdrawal(u, 'idem-w0b', 'IT-W0B', 20000, pa, 'korapay'); fail_msg := 'allowed';
  exception when others then fail_msg := case when sqlerrm = 'payout_restricted' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 8b FAILED: PIN-change restriction ignored (%)', fail_msg; end if;
  update user_security set payout_restricted_until = null where user_id = u;
  begin perform reserve_withdrawal(u, 'idem-w0c', 'IT-W0C', 5, pa, 'korapay'); fail_msg := 'allowed';
  exception when others then fail_msg := case when sqlerrm = 'below_minimum' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 8c FAILED: minimum not enforced (%)', fail_msg; end if;
  begin perform reserve_withdrawal(u, 'idem-w0d', 'IT-W0D', 60000000, pa, 'korapay'); fail_msg := 'allowed';
  exception when others then fail_msg := case when sqlerrm = 'daily_limit_exceeded' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 8d FAILED: daily limit not enforced (%)', fail_msg; end if;
  begin perform reserve_withdrawal(u, 'idem-w0e', 'IT-W0E', 100000, pa, 'korapay'); fail_msg := 'allowed';
  exception when check_violation then fail_msg := null; end;   -- balance is 99,999: cannot cover 100,000
  if fail_msg is not null then raise exception 'CHECK 8e FAILED: withdrawal exceeded balance'; end if;

  tx := reserve_withdrawal(u, 'idem-w1', 'IT-W1', 60000, pa, 'korapay');
  tx2 := reserve_withdrawal(u, 'idem-w1', 'IT-W1-AGAIN', 60000, pa, 'korapay');
  select count(*) into n from transactions where user_id = u and type = 'withdrawal';
  select balance into bal from ledger_accounts where id = av;
  if tx <> tx2 or n <> 1 or bal <> 39999 then raise exception 'CHECK 8f FAILED: replay reserved twice (%, %)', n, bal; end if;
  select balance into bal from ledger_accounts where id = rs;
  if bal <> 60000 then raise exception 'CHECK 8g FAILED: reserved balance %', bal; end if;

  -- 9. Timeout (UNKNOWN) does not refund; a definitive failure refunds exactly once; later "success" goes to review
  perform set_tx_status(tx, 'UNKNOWN', 'test');
  select balance into bal from ledger_accounts where id = av;
  if bal <> 39999 then raise exception 'CHECK 9a FAILED: UNKNOWN changed the balance'; end if;
  for i in 1..3 loop r := fail_withdrawal(tx, 'test', 'provider_failed'); end loop;
  select balance into bal from ledger_accounts where id = av;
  if bal <> 99999 then raise exception 'CHECK 9b FAILED: refund not exactly once (%)', bal; end if;
  r := settle_withdrawal(tx, 'test');
  select balance into bal from ledger_accounts where id = av;
  if r <> 'needs_review' or bal <> 99999 or (select status from transactions where id = tx) <> 'REQUIRES_REVIEW' then raise exception 'CHECK 9c FAILED: paid-after-refund not escalated (%)', r; end if;

  -- 10. Success settles once, no matter how many confirmations arrive; reserved is released
  tx := reserve_withdrawal(u, 'idem-w2', 'IT-W2', 30000, pa, 'korapay');
  for i in 1..4 loop r := settle_withdrawal(tx, 'test'); end loop;
  select balance into bal from ledger_accounts where id = rs;
  if bal <> 0 then raise exception 'CHECK 10 FAILED: reserved after settle = %', bal; end if;
  select balance into bal from ledger_accounts where id = av;
  if bal <> 69999 then raise exception 'CHECK 10 FAILED: available after settle = %', bal; end if;

  -- 11. State machine rejects illegal jumps and edits to immutable fields
  begin update transactions set status = 'INITIATED' where id = tx; fail_msg := 'allowed'; exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 11 FAILED: SUCCESSFUL -> INITIATED allowed'; end if;
  begin update transactions set amount = 1 where id = tx; fail_msg := 'allowed'; exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 11 FAILED: amount editable'; end if;

  -- 12. Another user cannot use this user's payout account
  begin perform reserve_withdrawal(u2, 'idem-x', 'IT-X', 20000, pa, 'korapay'); fail_msg := 'allowed';
  exception when others then fail_msg := case when sqlerrm = 'payout_account_invalid' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 12 FAILED: wrong-owner payout account accepted (%)', fail_msg; end if;

  -- 13. Every journal balances and stored balances match the entries
  select count(*) into n from (select journal_id from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0) x;
  if n <> 0 then raise exception 'CHECK 13 FAILED: % unbalanced journals', n; end if;
  select count(*) into n from ledger_balance_drift;
  if n <> 0 then raise exception 'CHECK 13 FAILED: % accounts drifted from their entries', n; end if;

  raise notice 'ALL FINANCIAL INTEGRITY CHECKS PASSED';
end $$;
rollback;
