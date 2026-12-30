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
