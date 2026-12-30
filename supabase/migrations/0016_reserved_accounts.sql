-- 0016: Naira deposits use Anchor reserved accounts (one permanent number per verified customer).
-- anchor_accounts from 0014 is left in place, unused, so no record is destroyed.
create table if not exists reserved_accounts (
  user_id uuid primary key references users(id) on delete restrict,
  anchor_id text not null unique, account_number text not null, account_name text not null, bank_name text not null,
  created_at timestamptz not null default now()
);
select lock_down();
