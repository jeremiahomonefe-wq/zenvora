// Every error the API can return, in words a customer understands. Codes stay stable for the app's logic.
export const MESSAGES: Record<string, string> = {
  // signing in and sessions
  invalid_credentials: 'Email or password is incorrect. Check both, or tap “Forgot password?”.',
  account_locked: 'Too many wrong passwords. Your account is locked for up to 30 minutes.',
  account_restricted: 'Your account is restricted. Please contact support.',
  email_not_verified: 'Please verify your email first. Enter the code we sent you.',
  invalid_code: 'That code is wrong or has expired. Check the latest email, or request a new code.',
  resend_cooldown: 'Please wait one minute before asking for another code.',
  rate_limited: 'Too many attempts. Please wait a while and try again.',
  username_set: 'You already have a username.',
  username_taken: 'That username is already taken. Try another one.',
  invalid_session: 'Your session has ended. Please sign in again.',
  unauthenticated: 'Please sign in to continue.',
  unauthorized: 'You are not allowed to do that.',
  forbidden: 'You do not have permission to do that.',
  csrf: 'This request came from an unrecognised web address. Open the official site and try again.',
  mail_failed: 'We could not send the email. Please try again in a few minutes.',
  // secure connection
  bad_key: 'We could not set up a secure connection. Refresh the page and try again.',
  channel_expired: 'Your secure connection expired. Please try again.',
  decrypt_failed: 'The secure connection was interrupted. Refresh the page and try again.',
  stale_request: 'Your device clock looks wrong. Turn on automatic date and time, then try again.',
  replay: 'That request was already sent. Please try again.',
  // PIN and identity
  pin_invalid: 'Wrong PIN. Check it and try again.',
  pin_locked: 'Your PIN is locked after too many wrong tries. Please try again later.',
  pin_not_set: 'Create a transaction PIN first, in Settings.',
  current_pin_required: 'Enter your current PIN to set a new one.',
  kyc_required: 'Verify your identity first, in Settings.',
  kyc_unavailable: 'Identity verification is unavailable right now. Please try again shortly.',
  already_verified: 'Your identity is already verified.',
  bvn_in_use: 'This BVN is already linked to another account.',
  bvn_not_found: 'We could not find that BVN. Check the 11 digits.',
  identity_mismatch: 'Your details do not match the BVN record.',
  selfie_no_match: 'Your photo did not match the BVN record. Try again in good light.',
  bad_image: 'We could not read that photo. Use good light and face the camera.',
  // money
  insufficient_funds: 'Your balance is not enough for this.',
  below_minimum: 'That amount is below the minimum.',
  amount_too_small: 'That amount is too small. Enter a larger amount.',
  daily_limit_exceeded: 'This would pass your daily limit. Try a smaller amount or wait until tomorrow.',
  payout_restricted: 'Withdrawals are paused for a short time after a security change.',
  payout_account_invalid: 'That bank account can no longer be used. Add it again in Settings.',
  payout_account_cooling_off: 'This bank account is new and still in its safety waiting period.',
  crypto_address_invalid: 'That wallet address can no longer be used. Add it again in Settings.',
  crypto_address_cooling_off: 'This wallet address is new and still in its safety waiting period.',
  account_name_mismatch: 'The bank account name must match your verified name.',
  account_not_found: 'We could not find that bank account. Check the account number and bank.',
  account_exists: 'You already saved this bank account.',
  unknown_bank: 'Please choose a bank from the list.',
  invalid_address: 'That wallet address is not valid for this network.',
  address_exists: 'You already saved this wallet address.',
  address_unavailable: 'We could not create a wallet address right now. Please try again shortly.',
  unsupported_asset: 'That coin is not supported.',
  unsupported_chain: 'That network is not supported for this coin.',
  asset_disabled: 'This coin is not switched on yet.',
  quote_invalid: 'That price has expired. Get a new price and try again.',
  quote_unavailable: 'We could not get a price right now. Please try again shortly.',
  price_unavailable: 'Prices are unavailable right now. Please try again shortly.',
  provider_unavailable: 'The payment company did not respond. Please try again. You will not be charged twice.',
  provider_rejected: 'The payment company declined this request. Check the details and try again.',
  service_paused: 'This service is paused for maintenance. Please try again later.',
  admin_exists: 'A team member with this email already exists.',
  self_change: 'You cannot change your own role or access. Ask another super admin.',
  passkey_failed: 'We could not sign you in with a passkey. Use your password, or try again.',
  account_refused: 'The bank did not accept these details. Check they match your BVN and try again.',
  held_for_review: 'For your safety this payment is on hold while our team takes a look. Your money is safe. Contact support if it is urgent.',
  bills_unavailable: 'Bill payments are unavailable right now. Please try again shortly.',
  bill_amount_out_of_range: 'That amount is outside the allowed range for this plan.',
  bill_customer_not_found: 'We could not find that number. Check it and the provider.',
  recipient_unavailable: 'No verified Zenvora user has that username.',
  self_transfer: 'You cannot send money to yourself.',
  trade_too_large: 'That is above the limit for one trade. Try a smaller amount.',
  banks_unavailable: 'We could not load the list of banks. Please try again shortly.',
  code_expired: 'That code is no longer valid. Please request a new one.',
  // other
  invalid_request: 'Some details are missing or incorrect. Check them and try again.',
  invalid_range: 'Check the dates. The start date must come before the end date.',
  range_too_long: 'Choose a period of up to 12 months.',
  range_too_large: 'That period has too many transactions. Choose a shorter one.',
  invalid_cursor: 'We could not load more items. Refresh the page.',
  too_many_alerts: 'You can have up to 10 active alerts. Delete one first.',
  conversation_closed: 'This conversation is closed. Please start a new one.',
  closure_blocked: 'Finish open transactions and withdraw your balance before closing your account.',
  balance_not_zero: 'The customer still has a balance.',
  open_transactions: 'The customer still has unfinished transactions.',
  already_requested: 'You already have a request waiting for review.',
  already_decided: 'Someone has already decided this request.',
  account_closed: 'This account is closed.',
  user_not_found: 'No customer was found with that ID.',
  not_reviewable: 'This transaction is not waiting for review.',
  not_resolvable: 'This type of transaction cannot be resolved here.',
  funds_not_held: 'The money for this transaction is no longer on hold.',
  invalid_setting: 'Some settings were not accepted.',
  statement_reconciliation_failed: 'We could not produce an accurate statement. Please contact support.',
  not_found: 'We could not find what you asked for.',
  bad_signature: 'The request signature is not valid.',
  processing_failed: 'The event could not be processed.',
  internal_error: 'Something went wrong on our side. Please try again.',
};

const FIELDS: Record<string, string> = {
  email: 'Enter a valid email address.',
  password: 'Your password must be 10 to 128 characters.',
  newPassword: 'Your new password must be 10 to 128 characters.',
  username: 'Usernames are 3 to 24 characters: small letters, numbers or _.',
  code: 'Enter the 6-digit code from your email.',
  pin: 'Your PIN must be 4 to 6 digits.',
  currentPin: 'Your current PIN must be 4 to 6 digits.',
  bvn: 'Your BVN must be 11 digits.',
  amount: 'Enter a valid amount.',
  accountNumber: 'Enter a valid account number.',
  address: 'Enter a valid wallet address.',
  reason: 'Please give a longer reason.',
  note: 'Please write a longer note.',
};

export function describe(code: string, extra: Record<string, unknown> = {}) {
  const fields = (extra.fields as string[] | undefined) ?? [];
  if (code === 'invalid_request' && fields.length) {
    const known = [...new Set(fields.map((f) => FIELDS[f]).filter(Boolean))];
    if (known.length) return known.join(' ');
  }
  if (code === 'invalid_setting' && fields.length) {
    return fields.map((f) => { const [k, why = ''] = f.split(':'); const r = /^must_be_integer_(\d+)_to_(\d+)$/.exec(why);
      return r ? `${k} must be a whole number from ${r[1]} to ${r[2]}.` : why === 'forbidden' ? `Your role cannot change ${k}.` : `${k} is not a known setting.`; }).join(' ');
  }
  const wait = Number(extra.retryAfter);
  if (code === 'rate_limited' && wait > 0) return `Too many attempts. Try again in ${wait < 90 ? 'about a minute' : `about ${Math.ceil(wait / 60)} minutes`}.`;
  return MESSAGES[code] ?? MESSAGES.internal_error;
}
