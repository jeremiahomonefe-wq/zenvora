-- 0012: a customer's private remark and category for a transaction. Never touches the money records.
create table transaction_notes (
  user_id uuid not null references users(id) on delete cascade,
  reference text not null references transactions(reference) on delete cascade,
  category text not null default '', remark text not null default '',
  primary key (user_id, reference)
);
select lock_down();
