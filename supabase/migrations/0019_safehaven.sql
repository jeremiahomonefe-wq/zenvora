-- 0019: Safe Haven MFB replaces Anchor for all Naira business. Ledger logic is unchanged.
do $$ declare f text; begin
  for f in select pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%''anchor''%' loop
    execute replace(f, '''anchor''', '''safehaven''');
  end loop;
end $$;
alter table provider_balance_snapshots drop constraint if exists provider_balance_snapshots_provider_check;
alter table provider_balance_snapshots add constraint provider_balance_snapshots_provider_check check (provider in ('korapay','bitnob','quidax','anchor','breet','safehaven'));
update system_settings set value = '"safehaven"' where key = 'payout.provider';

alter table reserved_accounts rename to reserved_accounts_anchor;   -- kept as a record, no longer used
create table reserved_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  provider_id text not null unique, account_number text not null unique, account_name text not null, bank_name text not null,
  checked_at timestamptz not null default now(), created_at timestamptz not null default now()
);
-- the BVN code step that Safe Haven requires before it opens an account
create table identity_checks (
  user_id uuid primary key references users(id) on delete cascade,
  identity_id text not null, validated boolean not null default false, phone_enc text,
  attempts int not null default 0, created_at timestamptz not null default now()
);
select lock_down();
