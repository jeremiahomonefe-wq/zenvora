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
