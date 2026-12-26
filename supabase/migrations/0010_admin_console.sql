-- 0010: API request log for the admin console. Service switches live in system_settings ('service.<name>', 0 = paused).
create table api_logs (
  id bigint generated always as identity primary key,
  method text not null, path text not null, status int not null, ms int not null,
  code text, request_id text, ip text,
  created_at timestamptz not null default now()
);
create index api_logs_time_idx on api_logs (created_at desc);
select lock_down();
