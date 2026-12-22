-- 0002: double-entry ledger. All amounts are integers in the asset's smallest unit
-- (kobo for NGN, sats for BTC, 1e-6 for USDT). No floating point anywhere.

create table assets (
  code text primary key,
  kind text not null check (kind in ('fiat','crypto')),
  decimals smallint not null check (decimals between 0 and 36),
  enabled boolean not null default false
);
-- Crypto stays disabled until each provider route is verified end to end.
insert into assets (code, kind, decimals, enabled) values
  ('NGN','fiat',2,true), ('USDT','crypto',6,false), ('BTC','crypto',8,false);

create table ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid references users(id) on delete restrict,
  kind text not null check (kind in ('user_available','user_pending','user_reserved',
        'platform_treasury','platform_fees','provider_clearing','suspense','adjustments')),
  asset text not null references assets(code),
  normal_side char(1) not null check (normal_side in ('D','C')),
  balance numeric(40,0) not null default 0,
  allow_negative boolean not null default false,
  created_at timestamptz not null default now(),
  check (allow_negative or balance >= 0),
  check ((owner_user_id is null) = (left(kind, 5) <> 'user_')),
  unique (id, asset)
);
create unique index ledger_accounts_user_key on ledger_accounts (owner_user_id, kind, asset) where owner_user_id is not null;
create unique index ledger_accounts_system_key on ledger_accounts (kind, asset) where owner_user_id is null;

create table ledger_journals (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  idempotency_key text not null unique,
  type text not null,
  user_id uuid references users(id) on delete restrict,
  provider text,
  provider_ref text,
  reverses_journal_id uuid unique references ledger_journals(id),
  metadata jsonb not null default '{}',
  posted_at timestamptz not null default now()
);

create table ledger_entries (
  id bigint generated always as identity primary key,
  journal_id uuid not null references ledger_journals(id),
  account_id uuid not null,
  asset text not null,
  side char(1) not null check (side in ('D','C')),
  amount numeric(40,0) not null check (amount > 0),
  foreign key (account_id, asset) references ledger_accounts (id, asset)
);
create index ledger_entries_journal_idx on ledger_entries (journal_id);
create index ledger_entries_account_idx on ledger_entries (account_id, id);

create trigger ledger_journals_immutable before update or delete on ledger_journals
  for each row execute function forbid_mutation();
create trigger ledger_entries_immutable before update or delete on ledger_entries
  for each row execute function forbid_mutation();

-- Every journal must balance per asset, checked when the transaction commits.
create function check_journal_balanced() returns trigger language plpgsql as $$
begin
  if exists (
    select 1 from ledger_entries where journal_id = new.journal_id
    group by asset
    having sum(case side when 'D' then amount else -amount end) <> 0
  ) then raise exception 'journal % is not balanced', new.journal_id; end if;
  return null;
end $$;
create constraint trigger journal_balanced after insert on ledger_entries
  deferrable initially deferred for each row execute function check_journal_balanced();

-- p_entries: [{"account_id": uuid, "side": "D"|"C", "amount": "123"}]
create function post_journal(
  p_reference text, p_idem text, p_type text, p_user uuid, p_provider text, p_provider_ref text,
  p_meta jsonb, p_entries jsonb, p_reverses uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare j uuid; e record; a record; delta numeric;
begin
  if p_entries is null or jsonb_array_length(p_entries) < 2 then
    raise exception 'a journal needs at least two entries';
  end if;
  insert into ledger_journals (reference, idempotency_key, type, user_id, provider, provider_ref, metadata, reverses_journal_id)
  values (p_reference, p_idem, p_type, p_user, p_provider, p_provider_ref, coalesce(p_meta, '{}'), p_reverses)
  on conflict (idempotency_key) do nothing returning id into j;
  if j is null then
    select id into j from ledger_journals where idempotency_key = p_idem;
    return j;                                   -- replay: same result, nothing posted twice
  end if;
  perform 1 from ledger_accounts
    where id in (select (x->>'account_id')::uuid from jsonb_array_elements(p_entries) x)
    order by id for update;                     -- stable lock order prevents deadlocks
  for e in select (x->>'account_id')::uuid as acc, x->>'side' as side, (x->>'amount')::numeric as amt
           from jsonb_array_elements(p_entries) x loop
    if e.amt <> trunc(e.amt) or e.amt <= 0 then raise exception 'amounts must be positive integers'; end if;
    select * into a from ledger_accounts where id = e.acc;
    if not found then raise exception 'unknown account %', e.acc; end if;
    insert into ledger_entries (journal_id, account_id, asset, side, amount) values (j, e.acc, a.asset, e.side, e.amt);
    delta := case when e.side = a.normal_side then e.amt else -e.amt end;
    update ledger_accounts set balance = balance + delta where id = e.acc;  -- CHECK blocks overdrafts
  end loop;
  return j;
end $$;

create function reverse_journal(p_journal uuid, p_reference text, p_idem text)
returns uuid language plpgsql security definer set search_path = public as $$
declare ents jsonb; uid uuid;
begin
  select jsonb_agg(jsonb_build_object('account_id', account_id, 'side', case side when 'D' then 'C' else 'D' end, 'amount', amount))
    into ents from ledger_entries where journal_id = p_journal;
  if ents is null then raise exception 'journal not found'; end if;
  select user_id into uid from ledger_journals where id = p_journal;
  return post_journal(p_reference, p_idem, 'reversal', uid, null, null,
                      jsonb_build_object('reverses', p_journal), ents, p_journal);
end $$;

-- Should always return zero rows. Reconciliation and tests read this.
create view ledger_balance_drift as
select a.id, a.balance, coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0) as computed
from ledger_accounts a left join ledger_entries e on e.account_id = a.id
group by a.id, a.balance
having a.balance <> coalesce(sum(case when e.side = a.normal_side then e.amount else -e.amount end), 0);

insert into ledger_accounts (kind, asset, normal_side, allow_negative) values
  ('platform_treasury','NGN','D',true), ('platform_fees','NGN','C',false),
  ('provider_clearing','NGN','D',true), ('suspense','NGN','D',true), ('adjustments','NGN','D',true);

select lock_down();
