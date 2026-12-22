-- 0005: crypto deposits/withdrawals (Bitnob), saved crypto addresses, admin accounts, KYC settings.

alter table auth_otps drop constraint auth_otps_purpose_check;
alter table auth_otps add constraint auth_otps_purpose_check check (purpose in ('register','password_reset','withdrawal','admin_login','admin_action'));

insert into ledger_accounts (kind, asset, normal_side, allow_negative) values ('provider_clearing','USDT','D',true);
insert into system_settings (key, value) values
  ('crypto_withdrawal.fee.USDT', '0'),                 -- flat fee in micro-USDT, set from the admin page
  ('crypto_withdrawal.min.USDT', '1000000'),            -- 1 USDT, placeholder until Bitnob confirms its minimum
  ('crypto_withdrawal.daily_limit.USDT', '500000000'),  -- 500 USDT per Lagos day, placeholder
  ('kyc.min_name_confidence', '85')
on conflict (key) do nothing;

-- ADMIN ------------------------------------------------------------------------------------------
create table admin_users (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  password_hash text not null,
  role text not null check (role in ('super_admin','operations','finance','compliance','support','auditor')),
  status text not null default 'active' check (status in ('active','disabled')),
  failed_count int not null default 0, locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index admin_users_email_key on admin_users (email);
create table admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references admin_users(id),
  ip inet, user_agent text,
  created_at timestamptz not null default now(), expires_at timestamptz not null, revoked_at timestamptz
);

-- CRYPTO -----------------------------------------------------------------------------------------
create table crypto_deposit_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  chain text not null, address text not null, reference text not null unique,
  created_at timestamptz not null default now(),
  unique (user_id, chain), unique (chain, address)
);
create table crypto_deposits (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references transactions(id),
  user_id uuid not null references users(id),
  address text not null, chain text not null, currency text not null, hash text not null,
  amount numeric(40,0) not null, bitnob_tx_id text, event_id text,
  created_at timestamptz not null default now(),
  unique (address, chain, currency, hash)            -- Bitnob's documented deposit identity
);
create table crypto_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  asset text not null references assets(code), chain text not null, address text not null, label text,
  status text not null default 'active' check (status in ('active','removed')),
  active_from timestamptz not null,
  created_at timestamptz not null default now(), removed_at timestamptz
);
create unique index crypto_addresses_unique on crypto_addresses (user_id, chain, address) where status = 'active';
create table crypto_withdrawals (
  transaction_id uuid primary key references transactions(id),
  user_id uuid not null references users(id),
  crypto_address_id uuid not null references crypto_addresses(id),
  chain text not null, to_address text not null, provider_ref text not null unique
);

-- Credits a Bitnob deposit.success exactly once. Never credits unknown addresses or unsupported assets.
create function credit_crypto_deposit(p_address text, p_chain text, p_currency text, p_hash text, p_amount numeric, p_bitnob_tx text, p_event text)
returns text language plpgsql security definer set search_path = public as $$
declare d crypto_deposit_addresses; a assets; tid uuid; av uuid; cl uuid; ref text;
begin
  ref := 'ZV-CD-' || substr(md5(p_address || p_chain || p_currency || p_hash), 1, 20);
  perform pg_advisory_xact_lock(hashtext(ref));
  select * into d from crypto_deposit_addresses where address = p_address and chain = p_chain;
  if not found then return 'unknown_address'; end if;
  if exists (select 1 from crypto_deposits where address = p_address and chain = p_chain and currency = p_currency and hash = p_hash) then return 'duplicate'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount) then return 'invalid_amount'; end if;
  select * into a from assets where code = p_currency;
  if not found or a.kind <> 'crypto' or not a.enabled then return 'unsupported_currency'; end if;
  perform ensure_user_accounts(d.user_id, p_currency);
  select id into av from ledger_accounts where owner_user_id = d.user_id and kind = 'user_available' and asset = p_currency;
  select id into cl from ledger_accounts where owner_user_id is null and kind = 'provider_clearing' and asset = p_currency;
  insert into transactions (reference, user_id, type, status, asset, amount, provider, provider_ref, idempotency_key, metadata)
  values (ref, d.user_id, 'crypto_deposit', 'PENDING', p_currency, p_amount, 'bitnob', p_bitnob_tx, 'cdep:' || ref, jsonb_build_object('chain', p_chain, 'hash', p_hash))
  returning id into tid;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'webhook');
  insert into crypto_deposits (transaction_id, user_id, address, chain, currency, hash, amount, bitnob_tx_id, event_id)
  values (tid, d.user_id, p_address, p_chain, p_currency, p_hash, p_amount, p_bitnob_tx, p_event);
  perform post_journal('JRN-' || ref, 'cdep:' || ref, 'crypto_deposit', d.user_id, 'bitnob', p_bitnob_tx, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', cl, 'side', 'D', 'amount', p_amount::text),
                      jsonb_build_object('account_id', av, 'side', 'C', 'amount', p_amount::text)));
  perform set_tx_status(tid, 'SUCCESSFUL', 'webhook', jsonb_build_object('hash', p_hash));
  return 'credited';
end $$;

create function reserve_crypto_withdrawal(p_user uuid, p_idem text, p_reference text, p_asset text, p_amount numeric, p_addr uuid, p_provider text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sec user_security; ca crypto_addresses; tid uuid; fee numeric; minw numeric; daily numeric; used numeric; av uuid; rs uuid; day_start timestamptz;
begin
  select * into sec from user_security where user_id = p_user for update;
  select id into tid from transactions where user_id = p_user and idempotency_key = p_idem;
  if tid is not null then return tid; end if;
  if not exists (select 1 from users where id = p_user and status = 'active') then raise exception 'account_restricted'; end if;
  if sec.payout_restricted_until is not null and sec.payout_restricted_until > now() then raise exception 'payout_restricted'; end if;
  if not exists (select 1 from assets where code = p_asset and enabled and kind = 'crypto') then raise exception 'asset_disabled'; end if;
  select * into ca from crypto_addresses where id = p_addr and user_id = p_user and status = 'active' and asset = p_asset;
  if not found then raise exception 'crypto_address_invalid'; end if;
  if ca.active_from > now() then raise exception 'crypto_address_cooling_off'; end if;
  select (value #>> '{}')::numeric into minw  from system_settings where key = 'crypto_withdrawal.min.' || p_asset;
  select (value #>> '{}')::numeric into daily from system_settings where key = 'crypto_withdrawal.daily_limit.' || p_asset;
  select (value #>> '{}')::numeric into fee   from system_settings where key = 'crypto_withdrawal.fee.' || p_asset;
  if minw is null or daily is null or fee is null then raise exception 'asset_disabled'; end if;
  if p_amount < minw then raise exception 'below_minimum'; end if;
  day_start := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  select coalesce(sum(amount), 0) into used from transactions
    where user_id = p_user and type = 'crypto_withdrawal' and asset = p_asset and created_at >= day_start and status not in ('FAILED','CANCELLED','EXPIRED','REVERSED');
  if used + p_amount > daily then raise exception 'daily_limit_exceeded'; end if;
  select id into av from ledger_accounts where owner_user_id = p_user and kind = 'user_available' and asset = p_asset;
  select id into rs from ledger_accounts where owner_user_id = p_user and kind = 'user_reserved'  and asset = p_asset;
  if av is null or rs is null then raise exception 'insufficient_funds'; end if;
  insert into transactions (reference, user_id, type, status, asset, amount, fee, provider, idempotency_key, metadata)
  values (p_reference, p_user, 'crypto_withdrawal', 'PENDING', p_asset, p_amount, fee, p_provider, p_idem,
          jsonb_build_object('chain', ca.chain, 'to_tail', right(ca.address, 6), 'crypto_address_id', p_addr))
  returning id into tid;
  insert into crypto_withdrawals (transaction_id, user_id, crypto_address_id, chain, to_address, provider_ref) values (tid, p_user, p_addr, ca.chain, ca.address, p_reference);
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'system');
  perform post_journal('JRN-' || p_reference || '-R', 'wd-reserve:' || tid, 'withdrawal_reserve', p_user, p_provider, p_reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', (p_amount + fee)::text),
                      jsonb_build_object('account_id', rs, 'side', 'C', 'amount', (p_amount + fee)::text)));
  return tid;
end $$;

-- The NGN and crypto withdrawal settle/release functions are identical in logic: widen them to both types.
create or replace function settle_withdrawal(p_tx uuid, p_source text) returns text language plpgsql security definer set search_path = public as $$
declare t transactions; rs uuid; cl uuid; fe uuid; entries jsonb;
begin
  select * into t from transactions where id = p_tx and type in ('withdrawal','crypto_withdrawal') for update;
  if not found then raise exception 'unknown withdrawal'; end if;
  if t.status = 'SUCCESSFUL' then return 'already_settled'; end if;
  if t.status = 'REVERSED' then return 'ignored'; end if;
  if t.status in ('FAILED','CANCELLED','EXPIRED') then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'paid_after_release'));
    return 'needs_review';
  end if;
  select id into rs from ledger_accounts where owner_user_id = t.user_id and kind = 'user_reserved' and asset = t.asset;
  select id into cl from ledger_accounts where owner_user_id is null and kind = 'provider_clearing' and asset = t.asset;
  entries := jsonb_build_array(jsonb_build_object('account_id', rs, 'side', 'D', 'amount', (t.amount + t.fee)::text),
                               jsonb_build_object('account_id', cl, 'side', 'C', 'amount', t.amount::text));
  if t.fee > 0 then
    select id into fe from ledger_accounts where owner_user_id is null and kind = 'platform_fees' and asset = t.asset;
    entries := entries || jsonb_build_array(jsonb_build_object('account_id', fe, 'side', 'C', 'amount', t.fee::text));
  end if;
  perform post_journal('JRN-' || t.reference || '-S', 'wd-settle:' || t.id, 'withdrawal_settle', t.user_id, t.provider, t.provider_ref, '{}'::jsonb, entries);
  perform set_tx_status(p_tx, 'SUCCESSFUL', p_source);
  return 'settled';
end $$;

create or replace function fail_withdrawal(p_tx uuid, p_source text, p_reason text) returns text language plpgsql security definer set search_path = public as $$
declare t transactions; rs uuid; av uuid;
begin
  select * into t from transactions where id = p_tx and type in ('withdrawal','crypto_withdrawal') for update;
  if not found then raise exception 'unknown withdrawal'; end if;
  if t.status = 'FAILED' then return 'already_failed'; end if;
  if t.status in ('CANCELLED','EXPIRED','REVERSED') then return 'ignored'; end if;
  if t.status = 'SUCCESSFUL' then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'failure_after_success'));
    return 'needs_review';
  end if;
  select id into rs from ledger_accounts where owner_user_id = t.user_id and kind = 'user_reserved'  and asset = t.asset;
  select id into av from ledger_accounts where owner_user_id = t.user_id and kind = 'user_available' and asset = t.asset;
  perform post_journal('JRN-' || t.reference || '-X', 'wd-release:' || t.id, 'withdrawal_release', t.user_id, t.provider, t.provider_ref, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', rs, 'side', 'D', 'amount', (t.amount + t.fee)::text),
                      jsonb_build_object('account_id', av, 'side', 'C', 'amount', (t.amount + t.fee)::text)));
  perform set_tx_status(p_tx, 'FAILED', p_source, jsonb_build_object('reason', p_reason));
  return 'released';
end $$;

select lock_down();
