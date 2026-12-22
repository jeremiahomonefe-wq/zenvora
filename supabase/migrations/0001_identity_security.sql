-- 0001: identity, sessions, security, rate limiting, encrypted-channel state, audit.
-- The backend connects with a server-side database role. RLS is enabled everywhere with NO
-- policies, so Supabase's public API roles (anon/authenticated) can read nothing.

alter default privileges in schema public revoke all on functions from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;

create function forbid_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name; end $$;

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  email_verified_at timestamptz,
  password_hash text not null,
  status text not null default 'active' check (status in ('active','restricted','suspended','closed')),
  created_at timestamptz not null default now()
);
create unique index users_email_key on users (email);

create table user_profiles (
  user_id uuid primary key references users(id) on delete restrict,
  username text check (username ~ '^[a-z0-9_]{3,24}$'),
  full_name text,
  phone text,
  level smallint not null default 1,
  kyc_tier smallint not null default 0 check (kyc_tier between 0 and 3),
  created_at timestamptz not null default now()
);
create unique index user_profiles_username_key on user_profiles (username);

create table user_security (
  user_id uuid primary key references users(id) on delete restrict,
  pin_hash text,
  pin_changed_at timestamptz,
  pin_failed_count int not null default 0,
  pin_locked_until timestamptz,
  payout_restricted_until timestamptz,
  login_failed_count int not null default 0,
  login_locked_until timestamptz
);

create table user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  fingerprint_hash text not null,
  label text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, fingerprint_hash)
);

create table user_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  device_id uuid references user_devices(id),
  refresh_hash text not null,
  prev_refresh_hash text,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text
);
create index user_sessions_active_idx on user_sessions (user_id) where revoked_at is null;

create table auth_otps (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  purpose text not null check (purpose in ('register','password_reset','withdrawal','admin_login')),
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index auth_otps_lookup_idx on auth_otps (email, purpose, created_at desc);

create table rate_limits (
  key text primary key,
  window_start timestamptz not null,
  hits int not null
);

-- Atomic fixed-window limiter: one upsert per check.
create function rl_hit(p_key text, p_limit int, p_window_secs int)
returns table (allowed boolean, retry_after int) language plpgsql as $$
declare r rate_limits;
begin
  insert into rate_limits as t (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when t.window_start < now() - make_interval(secs => p_window_secs) then now() else t.window_start end,
    hits         = case when t.window_start < now() - make_interval(secs => p_window_secs) then 1 else t.hits + 1 end
  returning t.* into r;
  allowed := r.hits <= p_limit;
  retry_after := greatest(0, ceil(extract(epoch from (r.window_start + make_interval(secs => p_window_secs) - now())))::int);
  return next;
end $$;

create table channel_sessions (
  id uuid primary key,
  key_wrapped bytea not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index channel_sessions_exp_idx on channel_sessions (expires_at);

create table request_nonces (
  session_id uuid not null,
  nonce text not null,
  expires_at timestamptz not null,
  primary key (session_id, nonce)
);
create index request_nonces_exp_idx on request_nonces (expires_at);

create table system_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into system_settings (key, value) values
  ('pin.max_attempts', '5'),
  ('pin.lock_minutes', '60'),
  ('payout.cooling_off_hours', '24'),
  ('withdrawal.daily_limit_kobo', '50000000');

create table audit_logs (
  id bigint generated always as identity primary key,
  actor_type text not null check (actor_type in ('user','admin','system')),
  actor_id text,
  action text not null,
  target text,
  meta jsonb not null default '{}',
  ip inet,
  created_at timestamptz not null default now()
);
create trigger audit_logs_immutable before update or delete on audit_logs
  for each row execute function forbid_mutation();

-- Deny-by-default for Supabase API roles; re-run at the end of every migration.
create function lock_down() returns void language plpgsql as $$
declare r record;
begin
  for r in select tablename as n from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', r.n);
    execute format('revoke all on public.%I from anon, authenticated', r.n);
  end loop;
  for r in select viewname as n from pg_views where schemaname = 'public' loop
    execute format('revoke all on public.%I from anon, authenticated', r.n);
  end loop;
end $$;
select lock_down();
