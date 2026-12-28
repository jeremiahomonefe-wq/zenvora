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
