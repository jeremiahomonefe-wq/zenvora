-- Run after migrations 0001-0004 (and after financial_integrity.sql). Rolls back; leaves no data.
begin;
do $$
declare u uuid; av uuid; uav uuid; tx uuid; tx2 uuid; q uuid; q2 uuid; r text; bal numeric; n int; fail_msg text; dep uuid;
begin
  update assets set enabled = true where code = 'USDT';
  insert into users (email, password_hash, email_verified_at) values ('tr-a@test.local', 'x', now()) returning id into u;
  insert into user_profiles (user_id) values (u); insert into user_security (user_id) values (u);
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side) values (u,'user_available','NGN','C'),(u,'user_reserved','NGN','C'),(u,'user_pending','NGN','C');
  select id into av from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'NGN';
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('TR-DEP', u, 'deposit', 'PENDING', 'NGN', 1000000, 'korapay', 'tr-dep') returning id into dep;
  perform credit_deposit(dep, 'TR-DEP', 1000000, 'test');       -- user has NGN 10,000.00

  -- buy: pay 500,000 kobo (+ 5,000 fee) for 3,287,000 micro-USDT
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'USDT', 'NGN', 'USDT', 500000, 5000, 3287000, 'bq1', '1520.5', now() + interval '10 seconds') returning id into q;
  tx := reserve_trade(u, 'tr-idem-1', 'TR-1', q);
  select balance into bal from ledger_accounts where id = av;
  if bal <> 495000 then raise exception 'CHECK 1 FAILED: reserve left % available (expected 495000)', bal; end if;
  tx2 := reserve_trade(u, 'tr-idem-1', 'TR-1-AGAIN', q);
  if tx <> tx2 then raise exception 'CHECK 2 FAILED: idempotent replay created a second trade'; end if;

  -- a used quote cannot be reused with a new key
  begin perform reserve_trade(u, 'tr-idem-2', 'TR-2', q); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'quote_invalid' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 3 FAILED: used quote accepted (%)', fail_msg; end if;

  -- settle many times -> credited once
  for i in 1..4 loop r := settle_trade(tx, 'test', 'order-1'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if bal <> 3287000 then raise exception 'CHECK 4 FAILED: USDT credited % (expected 3287000)', bal; end if;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_reserved' and asset = 'NGN';
  if bal <> 0 then raise exception 'CHECK 5 FAILED: reserved NGN left %', bal; end if;
  select balance into bal from ledger_accounts where id = av;
  if bal <> 495000 then raise exception 'CHECK 5 FAILED: NGN available %', bal; end if;

  -- a failure signal after success is escalated, not applied
  r := fail_trade(tx, 'test', 'x');
  select balance into bal from ledger_accounts where id = av;
  if r <> 'needs_review' or bal <> 495000 then raise exception 'CHECK 6 FAILED: failure after success (%, %)', r, bal; end if;

  -- expired quote and overspend are refused
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'USDT', 'NGN', 'USDT', 100000, 0, 600000, 'bq2', '1520.5', now() - interval '1 second') returning id into q2;
  begin perform reserve_trade(u, 'tr-idem-3', 'TR-3', q2); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'quote_invalid' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 7 FAILED: expired quote accepted (%)', fail_msg; end if;
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'USDT', 'NGN', 'USDT', 900000, 0, 5000000, 'bq3', '1520.5', now() + interval '10 seconds') returning id into q2;
  begin perform reserve_trade(u, 'tr-idem-4', 'TR-4', q2); fail_msg := 'allowed'; exception when check_violation then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 8 FAILED: trade exceeded balance'; end if;
  select count(*) into n from transactions where user_id = u and type = 'buy';
  if n <> 1 then raise exception 'CHECK 8 FAILED: a rejected trade left % rows', n; end if;

  -- definitive failure releases exactly once; a late "filled" goes to review
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'USDT', 'NGN', 'USDT', 100000, 0, 600000, 'bq4', '1520.5', now() + interval '10 seconds') returning id into q2;
  tx2 := reserve_trade(u, 'tr-idem-5', 'TR-5', q2);
  perform set_tx_status(tx2, 'UNKNOWN', 'test');
  select balance into bal from ledger_accounts where id = av;
  if bal <> 395000 then raise exception 'CHECK 9 FAILED: UNKNOWN changed funds (%)', bal; end if;
  for i in 1..3 loop r := fail_trade(tx2, 'test', 'order_failed'); end loop;
  select balance into bal from ledger_accounts where id = av;
  if bal <> 495000 then raise exception 'CHECK 10 FAILED: release not exactly once (%)', bal; end if;
  r := settle_trade(tx2, 'test', 'late');
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if r <> 'needs_review' or bal <> 3287000 then raise exception 'CHECK 11 FAILED: late fill credited (%, %)', r, bal; end if;

  -- sell back 1,000,000 micro-USDT for 1,500,000 kobo (user has USDT; fee 0)
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'sell', 'USDT', 'USDT', 'NGN', 1000000, 0, 1500000, 'bq5', '1500', now() + interval '10 seconds') returning id into q2;
  tx2 := reserve_trade(u, 'tr-idem-6', 'TR-6', q2);
  r := settle_trade(tx2, 'test', 'order-2');
  select balance into bal from ledger_accounts where id = av;
  if bal <> 1995000 then raise exception 'CHECK 12 FAILED: NGN after sell %', bal; end if;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDT';
  if bal <> 2287000 then raise exception 'CHECK 12 FAILED: USDT after sell %', bal; end if;

  -- the books still balance, per journal and per account
  select count(*) into n from (select journal_id from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0) x;
  if n <> 0 then raise exception 'CHECK 13 FAILED: % unbalanced journals', n; end if;
  select count(*) into n from ledger_balance_drift;
  if n <> 0 then raise exception 'CHECK 13 FAILED: % drifting accounts', n; end if;
  raise notice 'ALL TRADING INTEGRITY CHECKS PASSED';
end $$;
rollback;
