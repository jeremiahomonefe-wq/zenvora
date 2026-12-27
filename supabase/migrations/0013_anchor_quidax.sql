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
