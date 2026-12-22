-- 0004: NGN <-> USDT trading on locked Bitnob quotes. Crypto assets stay DISABLED until you enable them (see README).

alter table ledger_accounts drop constraint ledger_accounts_kind_check;
alter table ledger_accounts add constraint ledger_accounts_kind_check check (kind in
  ('user_available','user_pending','user_reserved','platform_treasury','platform_fees','provider_clearing','suspense','adjustments','trade_clearing'));

insert into ledger_accounts (kind, asset, normal_side, allow_negative) values
  ('trade_clearing','NGN','D',true), ('trade_clearing','USDT','D',true), ('platform_fees','USDT','C',false);
insert into system_settings (key, value) values ('trade.fee_bps', '0') on conflict (key) do nothing;  -- your fee, in basis points

create table trade_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  side text not null check (side in ('buy','sell')),
  asset text not null references assets(code),            -- the crypto asset
  send_asset text not null references assets(code), recv_asset text not null references assets(code),
  send_amount numeric(40,0) not null check (send_amount > 0),   -- before our fee
  fee numeric(40,0) not null check (fee >= 0),                  -- charged in the send asset
  recv_amount numeric(40,0) not null check (recv_amount > 0),
  bitnob_quote_id text not null, bitnob_price text not null,
  expires_at timestamptz not null, used_at timestamptz,
  created_at timestamptz not null default now()
);
create index trade_quotes_user_idx on trade_quotes (user_id, created_at desc);

create function ensure_user_accounts(p_user uuid, p_asset text) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into ledger_accounts (owner_user_id, kind, asset, normal_side)
  select p_user, k, p_asset, 'C' from unnest(array['user_available','user_pending','user_reserved']) k
  on conflict do nothing;
end $$;

-- Locks the quote, checks it, and moves the send amount (+fee) from available to reserved. One database transaction.
create function reserve_trade(p_user uuid, p_idem text, p_reference text, p_quote uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare q trade_quotes; tid uuid; av uuid; rs uuid;
begin
  perform 1 from user_security where user_id = p_user for update;
  select id into tid from transactions where user_id = p_user and idempotency_key = p_idem;
  if tid is not null then return tid; end if;
  if not exists (select 1 from users where id = p_user and status = 'active') then raise exception 'account_restricted'; end if;
  select * into q from trade_quotes where id = p_quote and user_id = p_user for update;
  if not found or q.used_at is not null or q.expires_at < now() + interval '3 seconds' then raise exception 'quote_invalid'; end if;
  if not exists (select 1 from assets where code = q.asset and enabled) then raise exception 'asset_disabled'; end if;
  perform ensure_user_accounts(p_user, q.recv_asset);
  select id into av from ledger_accounts where owner_user_id = p_user and kind = 'user_available' and asset = q.send_asset;
  select id into rs from ledger_accounts where owner_user_id = p_user and kind = 'user_reserved'  and asset = q.send_asset;
  if av is null or rs is null then raise exception 'insufficient_funds'; end if;
  insert into transactions (reference, user_id, type, status, asset, amount, fee, provider, idempotency_key, metadata)
  values (p_reference, p_user, q.side, 'PENDING', q.send_asset, q.send_amount, q.fee, 'bitnob', p_idem,
          jsonb_build_object('quote_id', q.id, 'recv_asset', q.recv_asset, 'recv_amount', q.recv_amount::text, 'crypto', q.asset, 'bitnob_quote_id', q.bitnob_quote_id, 'bitnob_price', q.bitnob_price))
  returning id into tid;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'system');
  update trade_quotes set used_at = now() where id = q.id;
  perform post_journal('JRN-' || p_reference || '-R', 'trade-reserve:' || tid, 'trade_reserve', p_user, 'bitnob', p_reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', (q.send_amount + q.fee)::text),
                      jsonb_build_object('account_id', rs, 'side', 'C', 'amount', (q.send_amount + q.fee)::text)));   -- CHECK blocks overspend
  return tid;
end $$;

-- Bitnob filled the order: spend the reserved funds, credit what the locked quote promised. Once only.
create function settle_trade(p_tx uuid, p_source text, p_order_id text default null) returns text
language plpgsql security definer set search_path = public as $$
declare t transactions; ra text; rv numeric; rs uuid; ur uuid; cs uuid; cr uuid; fe uuid; entries jsonb;
begin
  select * into t from transactions where id = p_tx and type in ('buy','sell') for update;
  if not found then raise exception 'unknown trade'; end if;
  if t.status = 'SUCCESSFUL' then return 'already_settled'; end if;
  if t.status = 'REVERSED' then return 'ignored'; end if;
  if t.status in ('FAILED','CANCELLED','EXPIRED') then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'filled_after_release', 'order_id', p_order_id));
    return 'needs_review';
  end if;
  ra := t.metadata->>'recv_asset'; rv := (t.metadata->>'recv_amount')::numeric;
  select id into rs from ledger_accounts where owner_user_id = t.user_id and kind = 'user_reserved'  and asset = t.asset;
  select id into cs from ledger_accounts where owner_user_id is null and kind = 'trade_clearing' and asset = t.asset;
  select id into cr from ledger_accounts where owner_user_id is null and kind = 'trade_clearing' and asset = ra;
  select id into ur from ledger_accounts where owner_user_id = t.user_id and kind = 'user_available' and asset = ra;
  entries := jsonb_build_array(
    jsonb_build_object('account_id', rs, 'side', 'D', 'amount', (t.amount + t.fee)::text),
    jsonb_build_object('account_id', cs, 'side', 'C', 'amount', t.amount::text),
    jsonb_build_object('account_id', cr, 'side', 'D', 'amount', rv::text),
    jsonb_build_object('account_id', ur, 'side', 'C', 'amount', rv::text));
  if t.fee > 0 then
    select id into fe from ledger_accounts where owner_user_id is null and kind = 'platform_fees' and asset = t.asset;
    entries := entries || jsonb_build_array(jsonb_build_object('account_id', fe, 'side', 'C', 'amount', t.fee::text));
  end if;
  perform post_journal('JRN-' || t.reference || '-S', 'trade-settle:' || t.id, 'trade_settle', t.user_id, 'bitnob', coalesce(p_order_id, t.reference), '{}'::jsonb, entries);
  update transactions set provider_ref = coalesce(p_order_id, provider_ref) where id = p_tx;
  perform set_tx_status(p_tx, 'SUCCESSFUL', p_source, jsonb_build_object('order_id', p_order_id));
  return 'settled';
end $$;

create function fail_trade(p_tx uuid, p_source text, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare t transactions; rs uuid; av uuid;
begin
  select * into t from transactions where id = p_tx and type in ('buy','sell') for update;
  if not found then raise exception 'unknown trade'; end if;
  if t.status = 'FAILED' then return 'already_failed'; end if;
  if t.status in ('CANCELLED','EXPIRED','REVERSED') then return 'ignored'; end if;
  if t.status = 'SUCCESSFUL' then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'failure_after_success'));
    return 'needs_review';
  end if;
  select id into rs from ledger_accounts where owner_user_id = t.user_id and kind = 'user_reserved'  and asset = t.asset;
  select id into av from ledger_accounts where owner_user_id = t.user_id and kind = 'user_available' and asset = t.asset;
  perform post_journal('JRN-' || t.reference || '-X', 'trade-release:' || t.id, 'trade_release', t.user_id, 'bitnob', t.reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', rs, 'side', 'D', 'amount', (t.amount + t.fee)::text),
                      jsonb_build_object('account_id', av, 'side', 'C', 'amount', (t.amount + t.fee)::text)));
  perform set_tx_status(p_tx, 'FAILED', p_source, jsonb_build_object('reason', p_reason));
  return 'released';
end $$;

select lock_down();
