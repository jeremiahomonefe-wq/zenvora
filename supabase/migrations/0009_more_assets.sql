-- 0009: USDC and a switch for every coin. Coins stay DISABLED until an admin turns them on (Admin, Assets).
insert into assets (code, kind, decimals, enabled) values ('USDC', 'crypto', 6, false) on conflict (code) do nothing;

-- Every crypto asset needs the same platform accounts before it can move money.
create function ensure_platform_accounts(p_asset text) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into ledger_accounts (kind, asset, normal_side, allow_negative) values
    ('provider_clearing', p_asset, 'D', true), ('trade_clearing', p_asset, 'D', true), ('adjustments', p_asset, 'D', true), ('platform_fees', p_asset, 'C', false)
  on conflict do nothing;
end $$;
select ensure_platform_accounts('USDT'); select ensure_platform_accounts('USDC'); select ensure_platform_accounts('BTC');

insert into system_settings (key, value) values
  ('crypto_withdrawal.fee.USDC', '0'), ('crypto_withdrawal.min.USDC', '1000000'), ('crypto_withdrawal.daily_limit.USDC', '500000000')
on conflict (key) do nothing;

-- The admin "Assets" switch calls this. Turning a coin on makes sure its platform accounts exist first.
create function set_asset_enabled(p_code text, p_enabled boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from assets where code = p_code and kind = 'crypto') then raise exception 'unknown_asset'; end if;
  if p_enabled then perform ensure_platform_accounts(p_code); end if;
  update assets set enabled = p_enabled where code = p_code;
end $$;
select lock_down();
