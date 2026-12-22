-- 0006: notifications + email outbox, rewards, referrals, price alerts, support, reconciliation, admin adjustments.

alter table ledger_accounts drop constraint ledger_accounts_kind_check;
alter table ledger_accounts add constraint ledger_accounts_kind_check check (kind in
  ('user_available','user_pending','user_reserved','platform_treasury','platform_fees','provider_clearing','suspense','adjustments','trade_clearing','promotions'));
insert into ledger_accounts (kind, asset, normal_side, allow_negative) values
  ('promotions','NGN','D',true), ('adjustments','USDT','D',true);
insert into system_settings (key, value) values
  ('rewards.kobo_per_point', '100000'),     -- 1 point per ₦1,000 traded
  ('rewards.daily_cap_points', '1000'),     -- placeholder anti-abuse cap per customer per Lagos day
  ('referral.min_volume_kobo', '1000000')   -- placeholder: referred customer must trade ₦10,000 first
on conflict (key) do nothing;

-- NOTIFICATIONS ----------------------------------------------------------------------------------
create table notification_preferences (
  user_id uuid primary key references users(id) on delete restrict,
  email_transactions boolean not null default true,    -- security emails are always sent
  updated_at timestamptz not null default now()
);
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  kind text not null check (kind in ('transaction','security','support','reward','price_alert','system')),
  data jsonb not null default '{}',
  created_at timestamptz not null default now(), read_at timestamptz
);
create index notifications_user_idx on notifications (user_id, created_at desc, id desc);
create table email_outbox (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references notifications(id),
  status text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  attempts int not null default 0, last_error text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create index email_outbox_pending_idx on email_outbox (created_at) where status = 'pending';

-- Every status change that matters to a customer creates exactly one notification (+ one pending email),
-- no matter which code path caused it: webhook, on-read check, cron or admin.
create function notify_on_event() returns trigger language plpgsql security definer set search_path = public as $$
declare t transactions; nid uuid;
begin
  if new.to_status not in ('SUCCESSFUL','FAILED','REQUIRES_REVIEW','EXPIRED') then return null; end if;
  select * into t from transactions where id = new.transaction_id;
  if t.type = 'adjustment' and new.to_status <> 'SUCCESSFUL' then return null; end if;
  insert into notifications (user_id, kind, data) values (t.user_id, 'transaction', jsonb_build_object(
    'reference', t.reference, 'type', t.type, 'status', new.to_status, 'asset', t.asset, 'amount', t.amount::text,
    'recv_asset', t.metadata->>'recv_asset', 'recv_amount', t.metadata->>'recv_amount')) returning id into nid;
  insert into email_outbox (notification_id) values (nid);
  return null;
end $$;
create trigger transaction_events_notify after insert on transaction_events for each row execute function notify_on_event();

-- REWARDS ----------------------------------------------------------------------------------------
create table reward_levels (level int primary key, min_points bigint not null, name text not null);
insert into reward_levels values (1, 0, 'Starter'), (2, 100, 'Bronze'), (3, 500, 'Silver'), (4, 2000, 'Gold'), (5, 10000, 'Platinum');
create table reward_accounts (user_id uuid primary key references users(id), points bigint not null default 0 check (points >= 0), updated_at timestamptz not null default now());
create table reward_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  transaction_id uuid not null references transactions(id),
  points bigint not null, reason text not null check (reason in ('trade','reversal')),
  created_at timestamptz not null default now(),
  unique (transaction_id, reason)                      -- a trade can earn points once, and be reversed once
);
create index reward_transactions_user_idx on reward_transactions (user_id, created_at desc);

create function award_points() returns trigger language plpgsql security definer set search_path = public as $$
declare t transactions; ngn numeric; kpp numeric; cap numeric; pts bigint; today numeric; day_start timestamptz; total bigint;
begin
  if new.to_status not in ('SUCCESSFUL','REVERSED') then return null; end if;
  select * into t from transactions where id = new.transaction_id;
  if t.type not in ('buy','sell') then return null; end if;
  ngn := case when t.type = 'buy' then t.amount + t.fee when t.metadata->>'recv_asset' = 'NGN' then (t.metadata->>'recv_amount')::numeric end;
  select (value #>> '{}')::numeric into kpp from system_settings where key = 'rewards.kobo_per_point';
  if ngn is null or kpp is null or kpp <= 0 then return null; end if;
  pts := floor(ngn / kpp);
  if pts <= 0 then return null; end if;
  insert into reward_accounts (user_id) values (t.user_id) on conflict do nothing;
  if new.to_status = 'SUCCESSFUL' then
    select (value #>> '{}')::numeric into cap from system_settings where key = 'rewards.daily_cap_points';
    day_start := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
    select coalesce(sum(points), 0) into today from reward_transactions where user_id = t.user_id and reason = 'trade' and created_at >= day_start;
    pts := least(pts, greatest(coalesce(cap, 0) - today, 0));
    if pts <= 0 then return null; end if;
    insert into reward_transactions (user_id, transaction_id, points, reason) values (t.user_id, t.id, pts, 'trade') on conflict do nothing;
    if found then update reward_accounts set points = points + pts, updated_at = now() where user_id = t.user_id; end if;
  else
    select points into pts from reward_transactions where transaction_id = t.id and reason = 'trade';
    if not found then return null; end if;
    insert into reward_transactions (user_id, transaction_id, points, reason) values (t.user_id, t.id, -pts, 'reversal') on conflict do nothing;
    if found then update reward_accounts set points = greatest(points - pts, 0), updated_at = now() where user_id = t.user_id; end if;
  end if;
  select points into total from reward_accounts where user_id = t.user_id;
  update user_profiles set level = (select max(level) from reward_levels where min_points <= total) where user_id = t.user_id;
  return null;
end $$;
create trigger transaction_events_rewards after insert on transaction_events for each row execute function award_points();

-- REFERRALS --------------------------------------------------------------------------------------
create table referral_codes (user_id uuid primary key references users(id), code text not null unique, created_at timestamptz not null default now());
create table referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references users(id), referred_id uuid not null unique references users(id),
  status text not null default 'registered' check (status in ('registered','rewarded','rejected')),
  reject_reason text, bonus_kobo numeric(40,0), rewarded_at timestamptz,
  created_at timestamptz not null default now(),
  check (referrer_id <> referred_id)
);
create index referrals_referrer_idx on referrals (referrer_id, created_at desc);

-- Pays the referrer once, only when: bonus configured, referred user verified, minimum confirmed trading volume reached
-- (SUCCESSFUL trades only, so reversed ones never count), and the two accounts never shared a device.
create function pay_referral(p_referred uuid, p_bonus numeric) returns text language plpgsql security definer set search_path = public as $$
declare r referrals; vol numeric; minv numeric; av uuid; pr uuid; tid uuid; ref text;
begin
  if p_bonus is null or p_bonus <= 0 then return 'disabled'; end if;
  select * into r from referrals where referred_id = p_referred for update;
  if not found then return 'none'; end if;
  if r.status <> 'registered' then return r.status; end if;
  if not exists (select 1 from kyc_records where user_id = p_referred and status = 'verified') then return 'not_verified'; end if;
  if not exists (select 1 from users where id = r.referrer_id and status = 'active') then return 'referrer_inactive'; end if;
  if exists (select 1 from user_devices a join user_devices b on a.fingerprint_hash = b.fingerprint_hash where a.user_id = r.referrer_id and b.user_id = p_referred) then
    update referrals set status = 'rejected', reject_reason = 'same_device' where id = r.id;
    return 'rejected';
  end if;
  select (value #>> '{}')::numeric into minv from system_settings where key = 'referral.min_volume_kobo';
  select coalesce(sum(case when t.type = 'buy' then t.amount + t.fee when t.metadata->>'recv_asset' = 'NGN' then (t.metadata->>'recv_amount')::numeric else 0 end), 0) into vol
    from transactions t where t.user_id = p_referred and t.type in ('buy','sell') and t.status = 'SUCCESSFUL';
  if vol < coalesce(minv, 0) then return 'volume_not_met'; end if;
  select id into av from ledger_accounts where owner_user_id = r.referrer_id and kind = 'user_available' and asset = 'NGN';
  select id into pr from ledger_accounts where owner_user_id is null and kind = 'promotions' and asset = 'NGN';
  ref := 'ZV-RF-' || substr(md5(r.id::text), 1, 16);
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata)
  values (ref, r.referrer_id, 'reward', 'PENDING', 'NGN', p_bonus, 'zenvora', 'referral:' || r.id, jsonb_build_object('kind', 'referral', 'referred', p_referred)) returning id into tid;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'system');
  perform post_journal('JRN-' || ref, 'referral:' || r.id, 'referral_reward', r.referrer_id, null, null, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('account_id', pr, 'side', 'D', 'amount', p_bonus::text), jsonb_build_object('account_id', av, 'side', 'C', 'amount', p_bonus::text)));
  perform set_tx_status(tid, 'SUCCESSFUL', 'system');
  update referrals set status = 'rewarded', bonus_kobo = p_bonus, rewarded_at = now() where id = r.id;
  return 'rewarded';
end $$;

-- PRICE ALERTS -----------------------------------------------------------------------------------
create table price_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id), asset text not null references assets(code),
  direction text not null check (direction in ('above','below')),
  target_kobo numeric(40,0) not null check (target_kobo > 0),          -- Naira per 1 unit of the asset, in kobo
  status text not null default 'active' check (status in ('active','triggered','cancelled')),
  created_at timestamptz not null default now(), triggered_at timestamptz, triggered_kobo numeric(40,0)
);
create index price_alerts_active_idx on price_alerts (asset) where status = 'active';
create index price_alerts_user_idx on price_alerts (user_id, created_at desc);
create table price_cache (asset text primary key references assets(code), price_kobo numeric(40,0) not null, fetched_at timestamptz not null);

-- SUPPORT ----------------------------------------------------------------------------------------
create table support_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  category text not null check (category in ('payments','withdrawals','trading','account','verification','other')),
  subject text not null check (length(subject) between 3 and 120),
  status text not null default 'open' check (status in ('open','pending','resolved','closed')),
  assigned_admin uuid references admin_users(id), escalated boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), last_message_at timestamptz not null default now()
);
create index support_conv_user_idx on support_conversations (user_id, last_message_at desc);
create index support_conv_status_idx on support_conversations (status, last_message_at desc);
create table support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references support_conversations(id),
  sender_type text not null check (sender_type in ('user','admin')), sender_id uuid not null,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index support_msg_conv_idx on support_messages (conversation_id, created_at, id);

-- RECONCILIATION ---------------------------------------------------------------------------------
create table reconciliation_reports (id uuid primary key default gen_random_uuid(), run_at timestamptz not null default now(), run_by text not null, summary jsonb not null, findings jsonb not null);
create table provider_balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('korapay','bitnob')), asset text not null references assets(code),
  balance numeric(40,0) not null,                                   -- from the provider's own dashboard, in minor units
  ledger_movement numeric(40,0) not null,                           -- our ledger's net movement for that provider at that moment
  note text, entered_by uuid references admin_users(id), created_at timestamptz not null default now()
);

-- ADMIN ADJUSTMENTS ------------------------------------------------------------------------------
-- A separate, authorised accounting transaction. Posted entries are never edited.
create function admin_adjust(p_admin uuid, p_user uuid, p_asset text, p_dir text, p_amount numeric, p_reason text, p_idem text)
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid; av uuid; adj uuid; ref text; ents jsonb;
begin
  if p_dir not in ('credit','debit') or p_amount <= 0 or p_amount <> trunc(p_amount) then raise exception 'invalid_adjustment'; end if;
  if length(coalesce(p_reason, '')) < 5 then raise exception 'reason_required'; end if;
  select id into tid from transactions where user_id = p_user and idempotency_key = p_idem;
  if tid is not null then return tid; end if;
  perform ensure_user_accounts(p_user, p_asset);
  select id into av from ledger_accounts where owner_user_id = p_user and kind = 'user_available' and asset = p_asset;
  select id into adj from ledger_accounts where owner_user_id is null and kind = 'adjustments' and asset = p_asset;
  if av is null or adj is null then raise exception 'unknown_account'; end if;
  ref := 'ZV-ADJ-' || substr(md5(p_idem), 1, 16);
  insert into transactions (reference, user_id, type, status, asset, amount, provider, idempotency_key, metadata)
  values (ref, p_user, 'adjustment', 'PENDING', p_asset, p_amount, 'zenvora', p_idem, jsonb_build_object('direction', p_dir, 'reason', p_reason, 'admin', p_admin)) returning id into tid;
  insert into transaction_events (transaction_id, from_status, to_status, source) values (tid, null, 'PENDING', 'admin');
  ents := case when p_dir = 'credit'
    then jsonb_build_array(jsonb_build_object('account_id', adj, 'side', 'D', 'amount', p_amount::text), jsonb_build_object('account_id', av, 'side', 'C', 'amount', p_amount::text))
    else jsonb_build_array(jsonb_build_object('account_id', av, 'side', 'D', 'amount', p_amount::text), jsonb_build_object('account_id', adj, 'side', 'C', 'amount', p_amount::text)) end;
  perform post_journal('JRN-' || ref, 'adjust:' || p_idem, 'adjustment', p_user, 'zenvora', null, jsonb_build_object('reason', p_reason, 'admin', p_admin), ents);
  perform set_tx_status(tid, 'SUCCESSFUL', 'admin', jsonb_build_object('admin', p_admin));
  return tid;
end $$;

select lock_down();
