-- Run after migrations 0001-0005. Rolls back; leaves no data.
begin;
do $$
declare u uuid; u2 uuid; ca uuid; ca2 uuid; tx uuid; tx2 uuid; bal numeric; r text; n int; fail_msg text; av uuid; rs uuid;
begin
  update assets set enabled = true where code = 'USDT';
  insert into users (email, password_hash, email_verified_at) values ('cr-a@test.local', 'x', now()) returning id into u;
  insert into users (email, password_hash, email_verified_at) values ('cr-b@test.local', 'x', now()) returning id into u2;
  insert into user_profiles (user_id) values (u), (u2); insert into user_security (user_id) values (u), (u2);
  insert into crypto_deposit_addresses (user_id, chain, address, reference) values (u, 'tron', 'TTESTADDRESS1', 'ref-1');

  -- 1. The same deposit delivered five times credits once
  for i in 1..5 loop r := credit_crypto_deposit('TTESTADDRESS1', 'tron', 'USDT', 'hash-1', 25000000, 'btx-1', 'ev-1'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  select count(*) into n from crypto_deposits where hash = 'hash-1';
  if bal <> 25000000 or n <> 1 then raise exception 'CHECK 1 FAILED: balance %, rows %', bal, n; end if;
  -- 2. A different transfer of the same size is a different deposit
  r := credit_crypto_deposit('TTESTADDRESS1', 'tron', 'USDT', 'hash-2', 25000000, 'btx-2', 'ev-2');
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if r <> 'credited' or bal <> 50000000 then raise exception 'CHECK 2 FAILED: (%, %)', r, bal; end if;
  -- 3. Unknown addresses, wrong chain, unsupported assets and bad amounts never credit
  if credit_crypto_deposit('TUNKNOWN', 'tron', 'USDT', 'h3', 1000000, 'b', 'e') <> 'unknown_address' then raise exception 'CHECK 3a FAILED'; end if;
  if credit_crypto_deposit('TTESTADDRESS1', 'ethereum', 'USDT', 'h4', 1000000, 'b', 'e') <> 'unknown_address' then raise exception 'CHECK 3b FAILED: wrong chain credited'; end if;
  if credit_crypto_deposit('TTESTADDRESS1', 'tron', 'USDC', 'h5', 1000000, 'b', 'e') <> 'unsupported_currency' then raise exception 'CHECK 3c FAILED'; end if;
  if credit_crypto_deposit('TTESTADDRESS1', 'tron', 'USDT', 'h6', 0, 'b', 'e') <> 'invalid_amount' then raise exception 'CHECK 3d FAILED'; end if;
  if credit_crypto_deposit('TTESTADDRESS1', 'tron', 'USDT', 'h7', 1.5, 'b', 'e') <> 'invalid_amount' then raise exception 'CHECK 3e FAILED'; end if;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if bal <> 50000000 then raise exception 'CHECK 3 FAILED: balance moved to %', bal; end if;

  -- 4. Withdrawal rules
  insert into crypto_addresses (user_id, asset, chain, address, active_from) values (u, 'USDT', 'tron', 'TDEST000000000000000000000000000X', now() + interval '24 hours') returning id into ca;
  begin perform reserve_crypto_withdrawal(u, 'cw-0', 'CW-0', 'USDT', 5000000, ca, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'crypto_address_cooling_off' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 4a FAILED: new address not in cooling-off (%)', fail_msg; end if;
  update crypto_addresses set active_from = now() - interval '1 minute' where id = ca;
  insert into crypto_addresses (user_id, asset, chain, address, active_from) values (u2, 'USDT', 'tron', 'TOTHERUSER00000000000000000000000Y', now() - interval '1 day') returning id into ca2;
  begin perform reserve_crypto_withdrawal(u, 'cw-x', 'CW-X', 'USDT', 5000000, ca2, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'crypto_address_invalid' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 4b FAILED: another user''s address accepted (%)', fail_msg; end if;
  begin perform reserve_crypto_withdrawal(u, 'cw-min', 'CW-MIN', 'USDT', 10, ca, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'below_minimum' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 4c FAILED: minimum ignored (%)', fail_msg; end if;
  begin perform reserve_crypto_withdrawal(u, 'cw-big', 'CW-BIG', 'USDT', 600000000, ca, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'daily_limit_exceeded' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 4d FAILED: daily limit ignored (%)', fail_msg; end if;

  -- 5. Fee is added on top, replays reserve once, funds are held
  update system_settings set value = '250000' where key = 'crypto_withdrawal.fee.USDT';
  tx  := reserve_crypto_withdrawal(u, 'cw-1', 'CW-1', 'USDT', 20000000, ca, 'bitnob');
  tx2 := reserve_crypto_withdrawal(u, 'cw-1', 'CW-1-AGAIN', 'USDT', 20000000, ca, 'bitnob');
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if tx <> tx2 or bal <> 29750000 then raise exception 'CHECK 5 FAILED: replay/fee (%, %)', tx = tx2, bal; end if;
  -- 6. Timeout keeps funds held; success settles once and pays the fee to the platform
  perform set_tx_status(tx, 'UNKNOWN', 'test');
  for i in 1..3 loop r := settle_withdrawal(tx, 'test'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_reserved' and asset = 'USDT';
  if bal <> 0 then raise exception 'CHECK 6 FAILED: reserved %', bal; end if;
  select balance into bal from ledger_accounts where owner_user_id is null and kind = 'platform_fees' and asset = 'USDT';
  if bal <> 250000 then raise exception 'CHECK 6 FAILED: fee income %', bal; end if;
  -- 7. Failure releases amount + fee exactly once
  tx := reserve_crypto_withdrawal(u, 'cw-2', 'CW-2', 'USDT', 10000000, ca, 'bitnob');
  for i in 1..3 loop r := fail_withdrawal(tx, 'test', 'provider_failed'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if bal <> 29750000 then raise exception 'CHECK 7 FAILED: balance after release %', bal; end if;
  -- 8. Overspend is blocked
  begin perform reserve_crypto_withdrawal(u, 'cw-3', 'CW-3', 'USDT', 29750001, ca, 'bitnob'); fail_msg := 'allowed'; exception when check_violation then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 8 FAILED: overspend allowed'; end if;
  -- 9. PIN-change restriction blocks crypto withdrawals too
  update user_security set payout_restricted_until = now() + interval '1 hour' where user_id = u;
  begin perform reserve_crypto_withdrawal(u, 'cw-4', 'CW-4', 'USDT', 5000000, ca, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'payout_restricted' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 9 FAILED: restriction ignored (%)', fail_msg; end if;

  select count(*) into n from (select journal_id from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0) x;
  if n <> 0 then raise exception 'CHECK 10 FAILED: % unbalanced journals', n; end if;
  select count(*) into n from ledger_balance_drift;
  if n <> 0 then raise exception 'CHECK 10 FAILED: % drifting accounts', n; end if;
  raise notice 'ALL CRYPTO INTEGRITY CHECKS PASSED';
end $$;
rollback;
