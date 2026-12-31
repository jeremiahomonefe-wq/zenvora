// The catalogue of settings an admin may change from the dashboard. Everything else stays locked.
// Values are validated here (server side) and again by the database functions that read them.
export type Def = { key: string; label: string; group: 'Fees' | 'Limits' | 'Security' | 'Rewards'; unit: 'kobo' | 'bps' | 'usdt_micro' | 'usdc_micro' | 'coin8' | 'hours' | 'minutes' | 'count' | 'percent'; min: number; max: number; help: string; roles: string[] };
const FIN = ['super_admin', 'finance'], SUPER = ['super_admin'];

export const SETTINGS: Def[] = [
  { key: 'crypto_withdrawal.fee.BTC', label: 'BTC withdrawal fee', group: 'Fees', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.min.BTC', label: 'Minimum BTC withdrawal', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.BTC', label: 'Daily BTC withdrawal limit', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: SUPER },
  { key: 'crypto_withdrawal.fee.LTC', label: 'LTC withdrawal fee', group: 'Fees', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.min.LTC', label: 'Minimum LTC withdrawal', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.LTC', label: 'Daily LTC withdrawal limit', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: SUPER },
  { key: 'crypto_withdrawal.fee.DOGE', label: 'DOGE withdrawal fee', group: 'Fees', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.min.DOGE', label: 'Minimum DOGE withdrawal', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.DOGE', label: 'Daily DOGE withdrawal limit', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: SUPER },
  { key: 'crypto_withdrawal.fee.BCH', label: 'BCH withdrawal fee', group: 'Fees', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.min.BCH', label: 'Minimum BCH withdrawal', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.BCH', label: 'Daily BCH withdrawal limit', group: 'Limits', unit: 'coin8', min: 0, max: 9_000_000_000_000_000, help: 'Set when coins are loaded from Breet.', roles: SUPER },
  { key: 'trade.fee_bps', label: 'Buy / sell fee', group: 'Fees', unit: 'bps', min: 0, max: 1000, help: 'Charged on the amount the customer sends. 100 = 1%. Applies to new quotes only.', roles: FIN },
  { key: 'trade.max_kobo', label: 'Largest single trade', group: 'Limits', unit: 'kobo', min: 0, max: 1000000000000, help: 'Per trade, in Naira value.', roles: FIN },
  { key: 'trade.daily_limit_kobo', label: 'Daily trade limit per customer', group: 'Limits', unit: 'kobo', min: 0, max: 10000000000000, help: 'Per customer, per Lagos day.', roles: FIN },
  { key: 'trade.max_price_move_pct', label: 'Price jump that blocks quotes', group: 'Security', unit: 'percent', min: 1, max: 100, help: 'A quote is refused if the price moved more than this since the last check.', roles: FIN },
  { key: 'bill.daily_limit_kobo', label: 'Daily bill payment limit', group: 'Limits', unit: 'kobo', min: 0, max: 1000000000000, help: 'Per customer, per Lagos day.', roles: FIN },
  { key: 'transfer.daily_limit_kobo', label: 'Daily limit for transfers to users', group: 'Limits', unit: 'kobo', min: 0, max: 1000000000000, help: 'Per customer, per Lagos day.', roles: FIN },
  { key: 'fraud.large_kobo', label: 'Amount the fraud rules treat as large', group: 'Security', unit: 'kobo', min: 100000, max: 1000000000000, help: 'Used to hold unusual payments for review.', roles: FIN },
  { key: 'fraud.max_outflows_10m', label: 'Payments in 10 minutes before a hold', group: 'Security', unit: 'count', min: 2, max: 100, help: 'Across withdrawals, bills, transfers and crypto sends.', roles: FIN },
  { key: 'trade.spread_bps', label: 'Price spread on buys and conversions', group: 'Fees', unit: 'bps', min: 0, max: 1000, help: '100 = 1%.', roles: FIN },
  { key: 'withdrawal.fee_kobo', label: 'Naira withdrawal fee', group: 'Fees', unit: 'kobo', min: 0, max: 1_000_000, help: 'Flat fee per bank withdrawal, added on top of the amount.', roles: FIN },
  { key: 'crypto_withdrawal.fee.USDT', label: 'USDT withdrawal fee', group: 'Fees', unit: 'usdt_micro', min: 0, max: 100_000_000, help: 'Flat fee per USDT withdrawal, added on top of the amount.', roles: FIN },
  { key: 'crypto_withdrawal.fee.USDC', label: 'USDC withdrawal fee', group: 'Fees', unit: 'usdc_micro', min: 0, max: 100_000_000, help: 'Flat fee per USDC withdrawal, added on top of the amount.', roles: FIN },
  { key: 'crypto_withdrawal.min.USDC', label: 'Minimum USDC withdrawal', group: 'Limits', unit: 'usdc_micro', min: 0, max: 1_000_000_000, help: 'Check Breet’s own minimum before lowering.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.USDC', label: 'Daily USDC withdrawal limit', group: 'Limits', unit: 'usdc_micro', min: 0, max: 10_000_000_000_000, help: 'Per customer, per Lagos day.', roles: SUPER },
  { key: 'deposit.min_kobo', label: 'Minimum Naira top-up', group: 'Limits', unit: 'kobo', min: 100, max: 100_000_000, help: 'Smallest deposit a customer can start.', roles: FIN },
  { key: 'withdrawal.min_kobo', label: 'Minimum Naira withdrawal', group: 'Limits', unit: 'kobo', min: 100, max: 100_000_000, help: 'Smallest bank withdrawal.', roles: FIN },
  { key: 'withdrawal.daily_limit_kobo', label: 'Daily Naira withdrawal limit', group: 'Limits', unit: 'kobo', min: 0, max: 10_000_000_000, help: 'Per customer, per Lagos day.', roles: SUPER },
  { key: 'crypto_withdrawal.min.USDT', label: 'Minimum USDT withdrawal', group: 'Limits', unit: 'usdt_micro', min: 0, max: 1_000_000_000, help: 'Check Breet’s own minimum before lowering.', roles: FIN },
  { key: 'crypto_withdrawal.daily_limit.USDT', label: 'Daily USDT withdrawal limit', group: 'Limits', unit: 'usdt_micro', min: 0, max: 10_000_000_000_000, help: 'Per customer, per Lagos day.', roles: SUPER },
  { key: 'payout.cooling_off_hours', label: 'New payout account waiting period', group: 'Security', unit: 'hours', min: 0, max: 168, help: 'Applies to new bank accounts and crypto addresses.', roles: SUPER },
  { key: 'pin.max_attempts', label: 'Wrong PIN attempts before lock', group: 'Security', unit: 'count', min: 3, max: 10, help: '', roles: SUPER },
  { key: 'pin.lock_minutes', label: 'PIN lock duration', group: 'Security', unit: 'minutes', min: 5, max: 1440, help: '', roles: SUPER },
  { key: 'kyc.min_selfie_confidence', label: 'Minimum selfie match', group: 'Security', unit: 'percent', min: 80, max: 100, help: 'How closely the selfie must match the BVN photo. Dojah’s default is 90; lower values let more genuine customers through but also more impostors.', roles: SUPER },
  { key: 'rewards.kobo_per_point', label: 'Naira traded per reward point', group: 'Rewards', unit: 'kobo', min: 100, max: 100_000_000, help: '₦1,000 per point = 1,000.00 here.', roles: SUPER },
  { key: 'rewards.daily_cap_points', label: 'Daily points cap per customer', group: 'Rewards', unit: 'count', min: 0, max: 100000, help: 'Limits point farming. Resets each Lagos day.', roles: SUPER },
  { key: 'referral.min_volume_kobo', label: 'Trading needed before a referral pays', group: 'Rewards', unit: 'kobo', min: 0, max: 10_000_000_000, help: 'Referred customer must complete this much in confirmed trades. The bonus amount itself is the REFERRAL_BONUS_KOBO environment variable.', roles: SUPER },
];

export const defFor = (key: string) => SETTINGS.find((d) => d.key === key);
export function validateSetting(key: string, value: unknown, role: string): { ok: true; value: number } | { ok: false; reason: string } {
  const d = defFor(key);
  if (!d) return { ok: false, reason: 'unknown_setting' };
  if (!d.roles.includes(role)) return { ok: false, reason: 'forbidden' };
  if (typeof value !== 'number' || !Number.isInteger(value) || value < d.min || value > d.max) return { ok: false, reason: `must_be_integer_${d.min}_to_${d.max}` };
  return { ok: true, value };
}
