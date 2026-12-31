-- 0018: any coin Breet lists can be loaded by an admin.
-- Breet's documented minimum crypto withdrawal is 10 USD, so raise the old 1-coin minimum.
update system_settings set value = '10000000' where key in ('crypto_withdrawal.min.USDT', 'crypto_withdrawal.min.USDC') and (value #>> '{}')::numeric < 10000000;
