begin;
-- Paste this whole file into Supabase's SQL Editor and click Run.
-- It finds what your database already has and applies only the rest (0010 onwards). Safe to run twice.
-- It is all-or-nothing: if any step fails, nothing changes.
create temporary table _level on commit drop as select case
  when to_regclass('public.identity_checks') is not null then 19
  when exists (select 1 from pg_proc where proname = 'lock_down' and pronamespace = 'public'::regnamespace and prosrc like '%revoke execute%') then 17
  when to_regclass('public.anchor_accounts') is not null and to_regclass('public.reserved_accounts') is not null then 16
  when to_regclass('public.fraud_flags') is not null then 15
  when to_regclass('public.anchor_accounts') is not null then 14
  when to_regclass('public.reserved_accounts') is not null or to_regclass('public.quidax_accounts') is not null then 13
  when to_regclass('public.transaction_notes') is not null then 12
  when to_regclass('public.webauthn_credentials') is not null then 11
  when to_regclass('public.api_logs') is not null then 10
  else 9 end as v;

-- ===== 0010_admin_console.sql =====
do $run$ begin if (select v from _level) < 10 then execute $m10$
-- 0010: API request log for the admin console. Service switches live in system_settings ('service.<name>', 0 = paused).
create table api_logs (
  id bigint generated always as identity primary key,
  method text not null, path text not null, status int not null, ms int not null,
  code text, request_id text, ip text,
  created_at timestamptz not null default now()
);
create index api_logs_time_idx on api_logs (created_at desc);
select lock_down();

$m10$; end if; end $run$;

-- ===== 0011_app_features.sql =====
do $run$ begin if (select v from _level) < 11 then execute $m11$
-- 0011: passkeys, push alerts, price history and team alerts.
create table webauthn_credentials (
  id text primary key, user_id uuid not null references users(id) on delete cascade,
  public_key bytea not null, counter bigint not null default 0, transports text[] not null default '{}',
  label text, created_at timestamptz not null default now(), last_used_at timestamptz
);
create table webauthn_challenges (
  id uuid primary key default gen_random_uuid(), user_id uuid references users(id) on delete cascade,
  challenge text not null, purpose text not null, expires_at timestamptz not null default now() + interval '5 minutes'
);
create table push_subscriptions (
  endpoint text primary key, user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references user_sessions(id) on delete cascade,
  p256dh text not null, auth text not null, created_at timestamptz not null default now()
);
create table price_history (asset text not null, at timestamptz not null default now(), price_kobo bigint not null);
create index price_history_idx on price_history (asset, at desc);
create table team_alerts (key text primary key, created_at timestamptz not null default now());

alter table notifications add column pushed_at timestamptz;
update notifications set pushed_at = now();          -- do not push old news
insert into team_alerts (key) select 'tx:' || reference || ':' || status from transactions where status in ('REQUIRES_REVIEW','UNKNOWN','FAILED') on conflict do nothing;
insert into team_alerts (key) select 'hook:' || id from webhook_events where status = 'failed' on conflict do nothing;
select lock_down();

$m11$; end if; end $run$;

-- ===== 0012_tx_notes.sql =====
do $run$ begin if (select v from _level) < 12 then execute $m12$
-- 0012: a customer's private remark and category for a transaction. Never touches the money records.
create table transaction_notes (
  user_id uuid not null references users(id) on delete cascade,
  reference text not null references transactions(reference) on delete cascade,
  category text not null default '', remark text not null default '',
  primary key (user_id, reference)
);
select lock_down();

$m12$; end if; end $run$;

-- ===== 0013_anchor_quidax.sql =====
do $run$ begin if (select v from _level) < 13 then execute $m13$
-- 0013: providers are now Anchor (Naira) and Quidax (crypto).
-- Ledger functions that wrote 'bitnob' as the provider now write 'quidax'. Their logic is untouched.
do $$ declare f text; begin
  for f in select pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%''bitnob''%' loop
    execute replace(f, '''bitnob''', '''quidax''');
  end loop;
end $$;
update system_settings set value = '"anchor"' where key = 'payout.provider';
alter table provider_balance_snapshots drop constraint if exists provider_balance_snapshots_provider_check;
alter table provider_balance_snapshots add constraint provider_balance_snapshots_provider_check check (provider in ('korapay','bitnob','anchor','quidax'));

-- one permanent bank account number per verified customer
create table reserved_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  anchor_id text not null unique, account_number text not null, account_name text not null, bank_name text not null,
  created_at timestamptz not null default now()
);
create table quidax_accounts (user_id uuid primary key references users(id) on delete restrict, quidax_id text not null unique, created_at timestamptz not null default now());

-- Old bank codes and deposit addresses belong to the old providers. Customers add them again.
update payout_accounts set status = 'removed', removed_at = now() where status = 'active';
update crypto_deposit_addresses set chain = 'bitnob:' || chain where chain not like 'bitnob:%';
select lock_down();

$m13$; end if; end $run$;

-- ===== 0014_breet_subaccounts.sql =====
do $run$ begin if (select v from _level) < 14 then execute $m14$
-- 0014: crypto moves to Breet; Naira accounts become Anchor customer + sub-account.
do $$ declare f text; begin
  for f in select pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%''quidax''%' loop
    execute replace(f, '''quidax''', '''breet''');
  end loop;
end $$;
alter table provider_balance_snapshots drop constraint if exists provider_balance_snapshots_provider_check;
alter table provider_balance_snapshots add constraint provider_balance_snapshots_provider_check check (provider in ('korapay','bitnob','quidax','anchor','breet'));

alter table kyc_records add column profile_enc text;           -- phone, birth date and gender from the BVN record, encrypted
create table anchor_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  customer_id text not null unique, status text not null default 'pending',   -- pending | approved | rejected
  sub_account_id text unique, virtual_nuban_id text, account_number text, bank_name text, account_name text,
  created_at timestamptz not null default now()
);
drop table reserved_accounts;
drop table quidax_accounts;
update crypto_deposit_addresses set chain = 'quidax:' || chain where chain not like '%:%';
insert into system_settings (key, value) values ('trade.spread_bps', '100') on conflict (key) do nothing;
select lock_down();

$m14$; end if; end $run$;

-- ===== 0015_bills_transfers_controls.sql =====
do $run$ begin if (select v from _level) < 15 then execute $m15$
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

$m15$; end if; end $run$;

-- ===== 0016_reserved_accounts.sql =====
do $run$ begin if (select v from _level) < 16 then execute $m16$
-- 0016: Naira deposits use Anchor reserved accounts (one permanent number per verified customer).
-- anchor_accounts from 0014 is left in place, unused, so no record is destroyed.
create table if not exists reserved_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  anchor_id text not null unique, account_number text not null, account_name text not null, bank_name text not null,
  created_at timestamptz not null default now()
);
select lock_down();

$m16$; end if; end $run$;

-- ===== 0017_security_lockdown.sql =====
do $run$ begin if (select v from _level) < 17 then execute $m17$
-- 0017 SECURITY FIX. Postgres lets every role EXECUTE a new function by default, and Supabase exposes
-- functions over its public REST API. Only the app's own database connection (the owner) may call them.
revoke execute on all functions in schema public from public, anon, authenticated;
-- future functions too: the revoke must be global, a per-schema one cannot remove PUBLIC's default
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;

create or replace function lock_down() returns void language plpgsql as $$
declare r record;
begin
  for r in select tablename as n from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', r.n);
    execute format('revoke all on public.%I from anon, authenticated', r.n);
  end loop;
  for r in select viewname as n from pg_views where schemaname = 'public' loop
    execute format('revoke all on public.%I from anon, authenticated', r.n);
  end loop;
  execute 'revoke execute on all functions in schema public from public, anon, authenticated';
end $$;
select lock_down();

$m17$; end if; end $run$;

-- ===== 0018_more_coins.sql =====
do $run$ begin if (select v from _level) < 18 then execute $m18$
-- 0018: any coin Breet lists can be loaded by an admin.
-- Breet's documented minimum crypto withdrawal is 10 USD, so raise the old 1-coin minimum.
update system_settings set value = '10000000' where key in ('crypto_withdrawal.min.USDT', 'crypto_withdrawal.min.USDC') and (value #>> '{}')::numeric < 10000000;

$m18$; end if; end $run$;

-- ===== 0019_safehaven.sql =====
do $run$ begin if (select v from _level) < 19 then execute $m19$
-- 0019: Safe Haven MFB replaces Anchor for all Naira business. Ledger logic is unchanged.
do $$ declare f text; begin
  for f in select pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%''anchor''%' loop
    execute replace(f, '''anchor''', '''safehaven''');
  end loop;
end $$;
alter table provider_balance_snapshots drop constraint if exists provider_balance_snapshots_provider_check;
alter table provider_balance_snapshots add constraint provider_balance_snapshots_provider_check check (provider in ('korapay','bitnob','quidax','anchor','breet','safehaven'));
update system_settings set value = '"safehaven"' where key = 'payout.provider';

alter table reserved_accounts rename to reserved_accounts_anchor;   -- kept as a record, no longer used
create table reserved_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  provider_id text not null unique, account_number text not null unique, account_name text not null, bank_name text not null,
  checked_at timestamptz not null default now(), created_at timestamptz not null default now()
);
-- the BVN code step that Safe Haven requires before it opens an account
create table identity_checks (
  user_id uuid primary key references users(id) on delete cascade,
  identity_id text not null, validated boolean not null default false, phone_enc text,
  attempts int not null default 0, created_at timestamptz not null default now()
);
select lock_down();

$m19$; end if; end $run$;

select 'Database is up to date' as result;
commit;
