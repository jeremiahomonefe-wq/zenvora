-- Run after migrations 0001-0009. Rolls back; leaves no data.
begin;
do $$
declare u uuid; q uuid; tx uuid; dep uuid; ca uuid; r text; n int; bal numeric; fail_msg text;
begin
  -- 1. Platform accounts exist for every coin and creating them again changes nothing
  perform ensure_platform_accounts('USDC'); perform ensure_platform_accounts('BTC');
  select count(*) into n from ledger_accounts where owner_user_id is null and asset in ('USDC','BTC') and kind in ('provider_clearing','trade_clearing','adjustments','platform_fees');
  if n <> 8 then raise exception 'CHECK 1 FAILED: % platform accounts for USDC+BTC (expected 8)', n; end if;
  -- 2. The switch: off by default, on after set_asset_enabled, unknown coins refused
  if exists (select 1 from assets where code in ('USDC','BTC') and enabled) then raise exception 'CHECK 2 FAILED: a coin is on by default'; end if;
  begin perform set_asset_enabled('XYZ', true); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'unknown_asset' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 2 FAILED: unknown coin switched on (%)', fail_msg; end if;
  begin perform set_asset_enabled('NGN', true); fail_msg := 'allowed'; exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 2 FAILED: fiat treated as a coin'; end if;

  insert into users (email, password_hash, email_verified_at) values ('as-a@test.local','x',now()) returning id into u;
  insert into user_profiles (user_id) values (u); insert into user_security (user_id) values (u);
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side) select u, k, 'NGN', 'C' from unnest(array['user_available','user_reserved','user_pending']) k;
  insert into crypto_deposit_addresses (user_id, chain, address, reference) values (u, 'ethereum', '0xAS', 'as-ref');
  -- 3. A deposit of a coin that is switched OFF is never credited
  if credit_crypto_deposit('0xAS', 'ethereum', 'USDC', 'h1', 5000000, 'b1', 'e1') <> 'unsupported_currency' then raise exception 'CHECK 3 FAILED: credited a switched-off coin'; end if;
  perform set_asset_enabled('USDC', true);
  -- 4. Switched on: credits once (same address serves USDT and USDC), BTC still refused
  for i in 1..3 loop r := credit_crypto_deposit('0xAS', 'ethereum', 'USDC', 'h1', 5000000, 'b1', 'e1'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDC';
  if bal <> 5000000 then raise exception 'CHECK 4 FAILED: USDC credited % (expected 5000000)', bal; end if;
  if credit_crypto_deposit('0xAS', 'ethereum', 'BTC', 'h2', 1000, 'b2', 'e2') <> 'unsupported_currency' then raise exception 'CHECK 4 FAILED: BTC credited while off'; end if;
  -- 5. USDC withdrawal uses its own limits and fee
  insert into crypto_addresses (user_id, asset, chain, address, active_from) values (u, 'USDC', 'ethereum', '0xDEST', now() - interval '1 minute') returning id into ca;
  update system_settings set value = '100000' where key = 'crypto_withdrawal.fee.USDC';
  update system_settings set value = '1000000' where key = 'crypto_withdrawal.min.USDC'; -- this test sends 2 USDC (rolled back)
  tx := reserve_crypto_withdrawal(u, 'as-w1', 'AS-W1', 'USDC', 2000000, ca, 'bitnob');
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDC';
  if bal <> 2900000 then raise exception 'CHECK 5 FAILED: USDC available % (expected 2900000)', bal; end if;
  for i in 1..3 loop r := fail_withdrawal(tx, 'test', 'x'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'USDC';
  if bal <> 5000000 then raise exception 'CHECK 5 FAILED: USDC not returned exactly once (%)', bal; end if;
  begin perform reserve_crypto_withdrawal(u, 'as-w2', 'AS-W2', 'BTC', 1000, ca, 'bitnob'); fail_msg := 'allowed'; exception when others then fail_msg := null; end;
  if fail_msg is not null then raise exception 'CHECK 5 FAILED: BTC withdrawal allowed while off'; end if;
  -- 6. Buy BTC with Naira: refused while BTC is off; works once on; fee and holdings correct
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key) values ('AS-DEP', u, 'deposit', 'PENDING', 'NGN', 10000000, 'korapay', 'as-dep') returning id into dep;
  perform credit_deposit(dep, 'AS-DEP', 10000000, 'test');
  insert into trade_quotes (user_id, side, asset, send_asset, recv_asset, send_amount, fee, recv_amount, bitnob_quote_id, bitnob_price, expires_at)
    values (u, 'buy', 'BTC', 'NGN', 'BTC', 4950000, 50000, 3000, 'bq', '1', now() + interval '1 minute') returning id into q;
  begin perform reserve_trade(u, 'as-t0', 'AS-T0', q); fail_msg := 'allowed'; exception when others then fail_msg := case when sqlerrm = 'asset_disabled' then null else sqlerrm end; end;
  if fail_msg is not null then raise exception 'CHECK 6 FAILED: traded a switched-off coin (%)', fail_msg; end if;
  perform set_asset_enabled('BTC', true);
  tx := reserve_trade(u, 'as-t1', 'AS-T1', q);
  for i in 1..3 loop r := settle_trade(tx, 'test', 'ord'); end loop;
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'BTC';
  if bal <> 3000 then raise exception 'CHECK 6 FAILED: BTC credited % (expected 3000 sats)', bal; end if;
  select balance into bal from ledger_accounts where owner_user_id is null and kind = 'platform_fees' and asset = 'NGN';
  if bal < 50000 then raise exception 'CHECK 6 FAILED: fee income % ', bal; end if;
  -- 7. Admin can adjust any coin; books balance
  perform admin_adjust(gen_random_uuid(), u, 'BTC', 'credit', 500, 'test goodwill in satoshis', 'as-adj');
  select balance into bal from ledger_accounts where owner_user_id = u and kind = 'user_available' and asset = 'BTC';
  if bal <> 3500 then raise exception 'CHECK 7 FAILED: BTC after adjustment %', bal; end if;
  select count(*) into n from (select journal_id from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0) x;
  if n <> 0 then raise exception 'CHECK 7 FAILED: % unbalanced journals', n; end if;
  select count(*) into n from ledger_balance_drift;
  if n <> 0 then raise exception 'CHECK 7 FAILED: % drifting accounts', n; end if;
  raise notice 'ALL ASSET INTEGRITY CHECKS PASSED';
end $$;
rollback;
