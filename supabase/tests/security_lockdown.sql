-- Fails if any public function or table is reachable by Supabase's public roles.
do $$ declare bad text; begin
  select string_agg(p.proname, ', ') into bad from pg_proc p where p.pronamespace = 'public'::regnamespace
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  if bad is not null then raise exception 'SECURITY: functions callable by the public: %', bad; end if;
  select string_agg(tablename, ', ') into bad from pg_tables where schemaname = 'public'
    and (not rowsecurity or has_table_privilege('anon', format('public.%I', tablename), 'select,insert,update,delete'));
  if bad is not null then raise exception 'SECURITY: tables reachable by the public: %', bad; end if;
end $$;
