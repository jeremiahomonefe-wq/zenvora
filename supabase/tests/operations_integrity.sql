-- Run after migrations 0001-0006. Rolls back; leaves no data.
begin;
do $$
declare u uuid; u2 uuid; u3 uuid; u4 uuid; q uuid; tx uuid; tx2 uuid; dep uuid; n int; bal numeric; before_bal numeric; pts numeric; r text; fail_msg text; av uuid;
begin
  update assets set enabled = true where code = 'USDT';
  insert into users (email, password_hash, email_verified_at) values ('op-a@test.local','x',now()) returning id into u;
  insert into users (email, password_hash, email_verified_at) values ('op-b@test.local','x',now()) returning id into u2;
  insert into users (email, password_hash, email_verified_at) values ('op-c@test.local','x',now()) returning id into u3;
  insert into users (email, password_hash, email_verified_at) values ('op-d@test.local','x',now()) returning id into u4;
  insert into user_profiles (user_id) values (u),(u2),(u3),(u4); insert into user_security (user_id) values (u),(u2),(u3),(u4);
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side)
    select x, k, 'NGN', 'C' from unnest(array[u,u2,u3,u4]) x, unnest(array['user_available','user_reserved','user_pending']) k;
  select id into av from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'NGN';

  -- 1. One deposit success = exactly one notification and one queued email, however often it is confirmed
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('OP-D1', u, 'deposit', 'PENDING', 'NGN', 5000000, 'korapay', 'op-d1') returning id into dep;
  for i in 1..4 loop perform credit_deposit(dep, 'OP-D1', 5000000, 'test'); end loop;
  select count(*) into n from notifications where user_id = u and kind = 'transaction' and data->>'reference' = 'OP-D1' and data->>'status' = 'SUCCESSFUL';
  if n <> 1 then raise exception 'CHECK 1 FAILED: % notifications for one deposit', n; end if;
  select count(*) into n from email_outbox o join notifications x on x.id = o.notification_id where x.user_id = u and o.status = 'pending';
  if n <> 1 then raise exception 'CHECK 1 FAILED: % emails queued', n; end if;

  -- 2. A trade earns points once: 1 per ₦1,000 (₦25,000 = 25), repeated settles add nothing
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'USDT', 'NGN', 'USDT', 2500000, 0, 16000000, 'bq', '1520', now() + interval '1 minute') returning id into q;
  tx := reserve_trade(u, 'op-t1', 'OP-T1', q);
  for i in 1..3 loop r := settle_trade(tx, 'test', 'o1'); end loop;
  select points into pts from reward_accounts where user_id = u;
  if pts <> 25 then raise exception 'CHECK 2 FAILED: points % (expected 25)', pts; end if;

  -- 3. A reversal takes back exactly those points
  perform set_tx_status(tx, 'REVERSED', 'test');
  select points into pts from reward_accounts where user_id = u;
  if pts <> 0 then raise exception 'CHECK 3 FAILED: points after reversal %', pts; end if;

  -- 4. The daily cap stops point farming
  update system_settings set value = '33' where key = 'rewards.daily_cap_points';   -- 25 already earned today + 8 more allowed
  for i in 1..3 loop
    insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
      values (u, 'buy', 'USDT', 'NGN', 'USDT', 500000, 0, 3000000, 'bq' || i, '1520', now() + interval '1 minute') returning id into q;
    tx2 := reserve_trade(u, 'op-cap-' || i, 'OP-CAP-' || i, q); r := settle_trade(tx2, 'test', 'oc' || i);
  end loop;
  select coalesce(sum(points), 0) into pts from reward_transactions where user_id = u and reason = 'trade';
  if pts <> 33 then raise exception 'CHECK 4 FAILED: expected points to stop at the daily cap of 33, got %', pts; end if;
  update system_settings set value = '1000' where key = 'rewards.daily_cap_points';

  -- 5. Level follows points
  update reward_accounts set points = 600 where user_id = u;
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'sell', 'USDT', 'USDT', 'NGN', 1000000, 0, 1500000, 'bqs', '1500', now() + interval '1 minute') returning id into q;
  tx2 := reserve_trade(u, 'op-sell', 'OP-SELL', q); r := settle_trade(tx2, 'test', 'os');
  if (select level from user_profiles where user_id = u) < 3 then raise exception 'CHECK 5 FAILED: level not raised'; end if;

  -- 6. Referrals: off without a bonus; needs verification and volume; pays once; shared device rejected
  insert into referrals (referrer_id, referred_id) values (u2, u3);
  if pay_referral(u3, null) <> 'disabled' then raise exception 'CHECK 6a FAILED: paid while disabled'; end if;
  if pay_referral(u3, 100000) <> 'not_verified' then raise exception 'CHECK 6b FAILED: paid an unverified user'; end if;
  insert into kyc_records (user_id, status) values (u3, 'verified');
  if pay_referral(u3, 100000) <> 'volume_not_met' then raise exception 'CHECK 6c FAILED: paid without trading volume'; end if;
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata)
    values ('OP-U3-T', u3, 'buy', 'SUCCESSFUL', 'NGN', 1500000, 'bitnob', 'op-u3', '{"recv_asset":"USDT","recv_amount":"9000000"}');
  r := pay_referral(u3, 100000);
  select balance into bal from ledger_accounts where owner_user_id = u2 and kind = 'user_available' and asset = 'NGN';
  if r <> 'rewarded' or bal <> 100000 then raise exception 'CHECK 6d FAILED: (%, %)', r, bal; end if;
  for i in 1..3 loop r := pay_referral(u3, 100000); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u2 and kind = 'user_available' and asset = 'NGN';
  if bal <> 100000 then raise exception 'CHECK 6e FAILED: referral paid more than once (%)', bal; end if;
  insert into user_devices (user_id, fingerprint_hash) values (u, 'same-device'), (u4, 'same-device');
  insert into referrals (referrer_id, referred_id) values (u, u4);
  insert into kyc_records (user_id, status) values (u4, 'verified');
  if pay_referral(u4, 100000) <> 'rejected' then raise exception 'CHECK 6f FAILED: shared device not rejected'; end if;

  -- 7. Admin adjustments are separate, balanced transactions: credit, debit, replay-safe, overdraft-safe, reason required
  select balance into before_bal from ledger_accounts where id = av;
  tx := admin_adjust(gen_random_uuid(), u, 'NGN', 'credit', 70000, 'goodwill credit for delayed payout', 'adj-1');
  tx2 := admin_adjust(gen_random_uuid(), u, 'NGN', 'credit', 70000, 'goodwill credit for delayed payout', 'adj-1');
  select balance into bal from ledger_accounts where id = av;
  if tx <> tx2 or bal <> before_bal + 70000 then raise exception 'CHECK 7a FAILED: adjustment replay (% vs %)', bal, before_bal + 70000; end if;
  perform admin_adjust(gen_random_uuid(), u, 'NGN', 'debit', 20000, 'correcting a duplicate credit', 'adj-2');
  select balance into bal from ledger_accounts where id = av;
  if bal <> before_bal + 50000 then raise exception 'CHECK 7b FAILED: debit (%)', bal; end if;
  begin perform admin_adjust(gen_random_uuid(), u, 'NGN', 'debit', 900000000000, 'attempt to overdraw the account', 'adj-3'); fail_msg := 'allowed'; exception when check_violation then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 7c FAILED: adjustment overdrew the account'; end if;
  begin perform admin_adjust(gen_random_uuid(), u, 'NGN', 'credit', 100, 'no', 'adj-4'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'reason_required' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 7d FAILED: adjustment without a reason (%)', fail_msg; end if;

  -- 8. Books still balance
  select count(*) into n from (select journal_id from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0) x;
  if n <> 0 then raise exception 'CHECK 8 FAILED: % unbalanced journals', n; end if;
  select count(*) into n from ledger_balance_drift;
  if n <> 0 then raise exception 'CHECK 8 FAILED: % drifting accounts', n; end if;
  raise notice 'ALL OPERATIONS INTEGRITY CHECKS PASSED';
end $$;
rollback;
