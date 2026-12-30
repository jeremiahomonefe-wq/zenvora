-- 0015: bill payments, transfers between customers, trade limits, fraud holds and PIN reset.
alter table transactions drop constraint transactions_type_check;
alter table transactions add constraint transactions_type_check check (type in ('deposit','withdrawal','buy','sell','crypto_deposit','crypto_withdrawal','reward','adjustment','bill','transfer','transfer_in'));
alter table auth_otps drop constraint auth_otps_purpose_check;
alter table auth_otps add constraint auth_otps_purpose_check check (purpose in ('register','password_reset','withdrawal','admin_login','admin_action','pin_reset'));
alter table trade_quotes add column ngn_value numeric(40,0) not null default 0;

-- bills reserve and settle exactly like withdrawals
do $$ declare f text; begin
  for f in select pg_get_functiondef(oid) from pg_proc where proname in ('settle_withdrawal','fail_withdrawal') loop
    execute replace(f, 'type in (''withdrawal'',''crypto_withdrawal'')', 'type in (''withdrawal'',''crypto_withdrawal'',''bill'')');
  end loop;
end $$;

insert into system_settings (key, value) values
  ('bill.daily_limit_kobo', '10000000'), ('transfer.daily_limit_kobo', '50000000'),
  ('trade.max_kobo', '100000000'), ('trade.daily_limit_kobo', '300000000'), ('trade.max_price_move_pct', '10'),
  ('fraud.large_kobo', '20000000'), ('fraud.max_outflows_10m', '5')
on conflict (key) do nothing;

create function reserve_bill(p_user uuid, p_idem text, p_reference text, p_amount numeric, p_meta jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare sec user_security; tid uuid; used numeric; av uuid; rs uuid;
begin
  select * into sec from user_security where user_id = p_user for update;
  select id into tid from transactions where user_id = p_user and idempotency_key = p_idem;
  if tid is not null then return tid; end if;
  if not exists (select 1 from users where id = p_user and status = 'active') then raise exception 'account_restricted'; end if;
  if sec.payout_restricted_until > now() then raise exception 'payout_restricted'; end if;
  select coalesce(sum(amount), 0) into used from transactions where user_id = p_user and type = 'bill' and status not in ('FAILED','CANCELLED','EXPIRED','REVERSED')
    and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  if used + p_amount > (select (value #>> '{}')::numeric from system_settings where key = 'bill.daily_limit_kobo') then raise exception 'daily_limit_exceeded'; end if;
  select id into av from ledger_accounts where owner_user_id = p_user and kind = 'user_available' and asset = 'NGN';
  select id into rs from ledger_accounts where owner_user_id = p_user and kind = 'user_reserved' and asset = 'NGN';
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata)
    values (p_reference, p_user, 'bill', 'PENDING', 'NGN', p_amount, 'anchor', p_idem, p_meta) returning id into tid;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'system');
  perform post_journal('JRN-' || p_reference || '-R', 'wd-reserve:' || tid, 'withdrawal_reserve', p_user, 'anchor', p_reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', p_amount::text), jsonb_build_object('account_id', rs, 'side', 'C', 'amount', p_amount::text)));
  return tid;
end $$;

-- both sides move in one transaction, or neither does
create function p2p_transfer(p_from uuid, p_to uuid, p_amount numeric, p_idem text, p_reference text, p_meta_out jsonb, p_meta_in jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare sec user_security; used numeric; a uuid; b uuid; t_out uuid; t_in uuid; had text;
begin
  select * into sec from user_security where user_id = p_from for update;
  select reference into had from transactions where user_id = p_from and idempotency_key = p_idem;
  if had is not null then return had; end if;
  if p_from = p_to then raise exception 'self_transfer'; end if;
  if not exists (select 1 from users where id = p_from and status = 'active') then raise exception 'account_restricted'; end if;
  if not exists (select 1 from users where id = p_to and status in ('active','restricted')) then raise exception 'recipient_unavailable'; end if;
  if sec.payout_restricted_until > now() then raise exception 'payout_restricted'; end if;
  if p_amount < 10000 then raise exception 'below_minimum'; end if;
  select coalesce(sum(amount), 0) into used from transactions where user_id = p_from and type = 'transfer'
    and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  if used + p_amount > (select (value #>> '{}')::numeric from system_settings where key = 'transfer.daily_limit_kobo') then raise exception 'daily_limit_exceeded'; end if;
  perform ensure_user_accounts(p_to, 'NGN');
  select id into a from ledger_accounts where owner_user_id = p_from and kind = 'user_available' and asset = 'NGN';
  select id into b from ledger_accounts where owner_user_id = p_to and kind = 'user_available' and asset = 'NGN';
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata, completed_at)
    values (p_reference, p_from, 'transfer', 'SUCCESSFUL', 'NGN', p_amount, 'zenvora', p_idem, p_meta_out, now()) returning id into t_out;
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata, completed_at)
    values (p_reference || '-IN', p_to, 'transfer_in', 'SUCCESSFUL', 'NGN', p_amount, 'zenvora', 'p2p:' || p_reference, p_meta_in, now()) returning id into t_in;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (t_out, null, 'SUCCESSFUL', 'system'), (t_in, null, 'SUCCESSFUL', 'system');
  perform post_journal('JRN-' || p_reference, 'p2p:' || t_out, 'p2p_transfer', p_from, 'zenvora', p_reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', a, 'side', 'D', 'amount', p_amount::text), jsonb_build_object('account_id', b, 'side', 'C', 'amount', p_amount::text)));
  return p_reference;
end $$;

create table fraud_flags (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade,
  rule text not null, detail jsonb not null default '{}', status text not null default 'open' check (status in ('open','cleared','confirmed')),
  created_at timestamptz not null default now(), decided_at timestamptz, decided_by uuid
);
create unique index fraud_flags_open on fraud_flags (user_id) where status = 'open';
select lock_down();
