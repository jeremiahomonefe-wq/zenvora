-- 0007: identity verification now requires a selfie that matches the BVN photo.
alter table kyc_records add column selfie_confidence numeric(5,2);
insert into system_settings (key, value) values ('kyc.min_selfie_confidence', '90') on conflict (key) do nothing;
-- Customers verified under the old name-and-date check (if any exist) keep working but are listed here so you can ask them to redo it.
create view kyc_needs_selfie as select user_id from kyc_records where status = 'verified' and selfie_confidence is null;
select lock_down();
