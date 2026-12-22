-- 0008: account deletion requests. "Deletion" closes the account and removes optional personal data, but NEVER deletes
-- ledger entries, transactions or KYC evidence: those must be kept for the legally required retention period.
create table account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reason text, decided_by uuid references admin_users(id), decided_at timestamptz, decision_note text,
  created_at timestamptz not null default now()
);
create unique index account_deletion_one_pending on account_deletion_requests (user_id) where status = 'pending';

-- Refuses unless every balance is zero and nothing is in flight, so no customer money is ever stranded.
create function close_account(p_request uuid, p_admin uuid, p_note text) returns text language plpgsql security definer set search_path = public as $$
declare r account_deletion_requests;
begin
  select * into r from account_deletion_requests where id = p_request for update;
  if not found then raise exception 'unknown_request'; end if;
  if r.status <> 'pending' then return r.status; end if;
  perform 1 from user_security where user_id = r.user_id for update;
  if exists (select 1 from ledger_accounts where owner_user_id = r.user_id and balance <> 0) then raise exception 'balance_not_zero'; end if;
  if exists (select 1 from transactions where user_id = r.user_id and status in ('INITIATED','PENDING','PROCESSING','UNKNOWN','REQUIRES_REVIEW')) then raise exception 'open_transactions'; end if;
  update users set status = 'closed' where id = r.user_id;
  update user_sessions set revoked_at = now(), revoked_reason = 'account_closed' where user_id = r.user_id and revoked_at is null;
  update payout_accounts set status = 'removed', removed_at = now() where user_id = r.user_id and status = 'active';
  update crypto_addresses set status = 'removed', removed_at = now() where user_id = r.user_id and status = 'active';
  update price_alerts set status = 'cancelled' where user_id = r.user_id and status = 'active';
  update user_profiles set username = null, phone = null, full_name = null where user_id = r.user_id;
  delete from referral_codes where user_id = r.user_id;
  delete from notifications where user_id = r.user_id and kind in ('price_alert','support','system');
  update account_deletion_requests set status = 'approved', decided_by = p_admin, decided_at = now(), decision_note = p_note where id = p_request;
  return 'closed';
end $$;
select lock_down();
