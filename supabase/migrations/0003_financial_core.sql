-- 0003: transactions + state machine, deposits, withdrawals, payout accounts, webhooks, provider snapshots.
-- Every state change goes through set_tx_status(); every money movement goes through post_journal().

insert into system_settings (key, value) values
  ('deposit.min_kobo', '10000'),        -- ₦100, adjust to taste
  ('withdrawal.min_kobo', '10000'),     -- ₦100, adjust to taste
  ('withdrawal.fee_kobo', '0'),         -- Zenvora's own withdrawal fee, decide before launch
  ('payout.provider', '"korapay"')      -- "korapay" or "bitnob"
on conflict (key) do nothing;

create table kyc_records (
  user_id uuid primary key references users(id) on delete restrict,
  status text not null default 'none' check (status in ('none','pending','verified','rejected')),
  verified_full_name_enc text,
  bvn_enc text,
  bvn_index text unique,
  provider text, provider_ref text,
  verified_at timestamptz
);

create table payout_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  bank_code text not null, bank_name text not null,
  account_number_enc text not null, account_hash text not null, account_last4 text not null,
  account_name_enc text not null,
  status text not null default 'active' check (status in ('active','removed')),
  active_from timestamptz not null,
  created_at timestamptz not null default now(), removed_at timestamptz
);
create unique index payout_accounts_unique on payout_accounts (user_id, bank_code, account_hash) where status = 'active';

create table transactions (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  user_id uuid not null references users(id) on delete restrict,
  type text not null check (type in ('deposit','withdrawal','buy','sell','crypto_deposit','crypto_withdrawal','reward','adjustment')),
  status text not null default 'INITIATED' check (status in ('INITIATED','PENDING','PROCESSING','SUCCESSFUL','FAILED','CANCELLED','EXPIRED','REVERSED','REQUIRES_REVIEW','UNKNOWN')),
  asset text not null references assets(code),
  amount numeric(40,0) not null check (amount > 0),
  fee numeric(40,0) not null default 0 check (fee >= 0),
  provider text, provider_ref text,
  idempotency_key text not null,
  metadata jsonb not null default '{}',
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, idempotency_key)
);
create index transactions_user_idx on transactions (user_id, created_at desc, id desc);
create index transactions_open_idx on transactions (last_checked_at nulls first) where status in ('INITIATED','PENDING','PROCESSING','UNKNOWN');

create table transaction_transitions (from_status text not null, to_status text not null, primary key (from_status, to_status));
insert into transaction_transitions values
  ('INITIATED','PENDING'),('INITIATED','PROCESSING'),('INITIATED','SUCCESSFUL'),('INITIATED','FAILED'),('INITIATED','CANCELLED'),('INITIATED','EXPIRED'),('INITIATED','REQUIRES_REVIEW'),
  ('PENDING','PROCESSING'),('PENDING','SUCCESSFUL'),('PENDING','FAILED'),('PENDING','CANCELLED'),('PENDING','EXPIRED'),('PENDING','UNKNOWN'),('PENDING','REQUIRES_REVIEW'),
  ('PROCESSING','SUCCESSFUL'),('PROCESSING','FAILED'),('PROCESSING','UNKNOWN'),('PROCESSING','REQUIRES_REVIEW'),
  ('UNKNOWN','PROCESSING'),('UNKNOWN','SUCCESSFUL'),('UNKNOWN','FAILED'),('UNKNOWN','REQUIRES_REVIEW'),
  ('REQUIRES_REVIEW','SUCCESSFUL'),('REQUIRES_REVIEW','FAILED'),('REQUIRES_REVIEW','REVERSED'),
  ('SUCCESSFUL','REVERSED'),('SUCCESSFUL','REQUIRES_REVIEW'),
  -- a provider confirming something we had already closed is never ignored and never auto-applied:
  ('FAILED','REQUIRES_REVIEW'),('EXPIRED','REQUIRES_REVIEW'),('CANCELLED','REQUIRES_REVIEW');

create function enforce_transition() returns trigger language plpgsql as $$
begin
  if new.status <> old.status and not exists (select 1 from transaction_transitions where from_status = old.status and to_status = new.status) then
    raise exception 'illegal transition % -> %', old.status, new.status;
  end if;
  if new.id <> old.id or new.user_id <> old.user_id or new.amount <> old.amount or new.fee <> old.fee
     or new.type <> old.type or new.reference <> old.reference or new.asset <> old.asset then
    raise exception 'immutable transaction fields';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger transactions_state_machine before update on transactions for each row execute function enforce_transition();

create table transaction_events (
  id bigint generated always as identity primary key,
  transaction_id uuid not null references transactions(id),
  from_status text, to_status text not null,
  source text not null, detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index transaction_events_tx_idx on transaction_events (transaction_id, id);
create trigger transaction_events_immutable before update or delete on transaction_events for each row execute function forbid_mutation();

create table deposits (
  transaction_id uuid primary key references transactions(id),
  provider text not null, provider_ref text not null unique,
  checkout_url text, expires_at timestamptz
);
create table withdrawals (
  transaction_id uuid primary key references transactions(id),
  user_id uuid not null references users(id),
  payout_account_id uuid not null references payout_accounts(id),
  provider text not null, provider_ref text not null unique
);
create table provider_transactions (
  provider text not null, provider_ref text not null,
  status text not null, amount numeric(40,0), fee numeric(40,0),
  raw jsonb, checked_at timestamptz not null default now(),
  primary key (provider, provider_ref)
);
create table webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null, event_key text not null, event_type text not null,
  payload jsonb not null,
  status text not null default 'received' check (status in ('received','processed','failed','ignored')),
  attempts int not null default 1, error text,
  received_at timestamptz not null default now(), processed_at timestamptz,
  unique (provider, event_key)
);

create function set_tx_status(p_tx uuid, p_to text, p_source text, p_detail jsonb default '{}')
returns void language plpgsql security definer set search_path = public as $$
declare cur text;
begin
  select status into cur from transactions where id = p_tx for update;
  if cur is null then raise exception 'unknown transaction'; end if;
  if cur = p_to then return; end if;
  update transactions set status = p_to,
    completed_at = case when p_to in ('SUCCESSFUL','FAILED','CANCELLED','EXPIRED','REVERSED') then now() else completed_at end
  where id = p_tx;
  insert into transaction_events (transaction_id, from_status, to_status, source, detail) values (p_tx, cur, p_to, p_source, coalesce(p_detail, '{}'));
end $$;

create function mark_processing(p_tx uuid, p_source text) returns void language plpgsql security definer set search_path = public as $$
begin
  if (select status from transactions where id = p_tx for update) in ('PENDING','UNKNOWN','INITIATED') then
    perform set_tx_status(p_tx, 'PROCESSING', p_source);
  end if;
end $$;

create function flag_review(p_tx uuid, p_source text, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if (select status from transactions where id = p_tx for update) in ('INITIATED','PENDING','PROCESSING','UNKNOWN','SUCCESSFUL','FAILED','EXPIRED','CANCELLED') then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', p_reason));
  end if;
end $$;

-- DEPOSITS ---------------------------------------------------------------------------------------
-- Called only after the provider has confirmed the payment server-side. Safe to call repeatedly.
create function credit_deposit(p_tx uuid, p_provider_ref text, p_amount numeric, p_source text)
returns text language plpgsql security definer set search_path = public as $$
declare t transactions; a uuid; c uuid;
begin
  select * into t from transactions where id = p_tx and type = 'deposit' for update;
  if not found then raise exception 'unknown deposit'; end if;
  if t.status = 'SUCCESSFUL' then return 'already_credited'; end if;
  if t.status = 'REVERSED' then return 'ignored'; end if;
  if t.status in ('FAILED','EXPIRED','CANCELLED') then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'late_confirmation', 'provider_ref', p_provider_ref));
    return 'needs_review';
  end if;
  if p_amount <> t.amount then
    perform set_tx_status(p_tx, 'REQUIRES_REVIEW', p_source, jsonb_build_object('reason', 'amount_mismatch', 'expected', t.amount, 'received', p_amount));
    return 'needs_review';
  end if;
  select id into c from ledger_accounts where owner_user_id = t.user_id and kind = 'user_available' and asset = t.asset;
  select id into a from ledger_accounts where owner_user_id is null and kind = 'provider_clearing' and asset = t.asset;
  perform post_journal('JRN-' || t.reference, 'deposit:' || t.id, 'deposit', t.user_id, t.provider, p_provider_ref, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', a, 'side', 'D', 'amount', t.amount::text),
                      jsonb_build_object('account_id', c, 'side', 'C', 'amount', t.amount::text)));
  update transactions set provider_ref = coalesce(p_provider_ref, provider_ref) where id = p_tx;
  perform set_tx_status(p_tx, 'SUCCESSFUL', p_source, jsonb_build_object('provider_ref', p_provider_ref));
  return 'credited';
end $$;

create function fail_deposit(p_tx uuid, p_source text, p_reason text) returns text language plpgsql security definer set search_path = public as $$
begin
  if (select status from transactions where id = p_tx and type = 'deposit' for update) in ('INITIATED','PENDING','PROCESSING') then
    perform set_tx_status(p_tx, 'FAILED', p_source, jsonb_build_object('reason', p_reason));
    return 'failed';
  end if;
  return 'unchanged';
end $$;

create function expire_stale_deposits(p_hours int default 24) returns int language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from transactions where type = 'deposit' and status in ('INITIATED','PENDING') and created_at < now() - make_interval(hours => p_hours) loop
    begin perform set_tx_status(r.id, 'EXPIRED', 'cron'); n := n + 1; exception when others then null; end;
  end loop;
  return n;
end $$;

-- WITHDRAWALS ------------------------------------------------------------------------------------
-- Validates everything and moves available -> reserved in ONE database transaction.
-- Returns the transaction id; a repeated idempotency key returns the original id and changes nothing.
create function reserve_withdrawal(p_user uuid, p_idem text, p_reference text, p_amount numeric, p_account uuid, p_provider text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sec user_security; pa payout_accounts; tid uuid; fee numeric; daily numeric; minw numeric; used numeric; av uuid; rs uuid; day_start timestamptz;
begin
  select * into sec from user_security where user_id = p_user for update;   -- serialises this user's withdrawals
  select id into tid from transactions where user_id = p_user and idempotency_key = p_idem;
  if tid is not null then return tid; end if;
  if not exists (select 1 from users where id = p_user and status = 'active') then raise exception 'account_restricted'; end if;
  if sec.payout_restricted_until is not null and sec.payout_restricted_until > now() then raise exception 'payout_restricted'; end if;
  select * into pa from payout_accounts where id = p_account and user_id = p_user and status = 'active';
  if not found then raise exception 'payout_account_invalid'; end if;
  if pa.active_from > now() then raise exception 'payout_account_cooling_off'; end if;
  select (value #>> '{}')::numeric into minw  from system_settings where key = 'withdrawal.min_kobo';
  select (value #>> '{}')::numeric into daily from system_settings where key = 'withdrawal.daily_limit_kobo';
  select (value #>> '{}')::numeric into fee   from system_settings where key = 'withdrawal.fee_kobo';
  if p_amount < minw then raise exception 'below_minimum'; end if;
  day_start := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  select coalesce(sum(amount), 0) into used from transactions
    where user_id = p_user and type = 'withdrawal' and created_at >= day_start and status not in ('FAILED','CANCELLED','EXPIRED','REVERSED');
  if used + p_amount > daily then raise exception 'daily_limit_exceeded'; end if;
  select id into av from ledger_accounts where owner_user_id = p_user and kind = 'user_available' and asset = 'NGN';
  select id into rs from ledger_accounts where owner_user_id = p_user and kind = 'user_reserved'  and asset = 'NGN';
  insert into transactions (reference, user_id, type, status, asset, amount, fee, provider, idempotency_key, metadata)
  values (p_reference, p_user, 'withdrawal', 'PENDING', 'NGN', p_amount, fee, p_provider, p_idem,
          jsonb_build_object('payout_account_id', p_account, 'bank', pa.bank_name, 'last4', pa.account_last4))
  returning id into tid;
  insert into withdrawals (transaction_id, user_id, payout_account_id, provider, provider_ref) values (tid, p_user, p_account, p_provider, p_reference);
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'system');
  perform post_journal('JRN-' || p_reference || '-R', 'wd-reserve:' || tid, 'withdrawal_reserve', p_user, p_provider, p_reference, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', (p_amount + fee)::text),
                      jsonb_build_object('account_id', rs, 'side', 'C', 'amount', (p_amount + fee)::text)));  -- CHECK blocks overspend
  return tid;
end $$;

-- Provider confirmed the payout: reserved funds leave the platform. Once only.
create function settle_withdrawal(p_tx uuid, p_source text) returns text language plpgsql security definer set search_path = public as $$
declare t transactions; rs uuid; cl uuid; fe uuid; entries jsonb;
begin
  select * into t from transactions where id = p_tx and type = 'withdrawal' for update;
  if not found then raise exception 'unknown withdrawal'; end if;
  if t.status = 'SUCCESSFUL' then return 'already_settled'; end if;
  if t.status = 'REVERSED' then return 'ignored'; end if;
  if t.status in ('FAILED','CANCELLED','EXPIRED') then   -- funds were already released: a human must decide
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

-- Provider DEFINITIVELY failed the payout: give the money back. Once only.
create function fail_withdrawal(p_tx uuid, p_source text, p_reason text) returns text language plpgsql security definer set search_path = public as $$
declare t transactions; rs uuid; av uuid;
begin
  select * into t from transactions where id = p_tx and type = 'withdrawal' for update;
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
