// Customer-facing wording for notifications and emails, in one place. No imports.
const DEC: Record<string, number> = { NGN: 2, USDT: 6, USDC: 6, BTC: 8 };
export function money(minor: string, asset: string) {
  const d = DEC[asset] ?? 2, s = BigInt(minor).toString().padStart(d + 1, '0'), i = s.slice(0, -d).replace(/\B(?=(\d{3})+(?!\d))/g, ','), f = s.slice(-d);
  return asset === 'NGN' ? `₦${i}.${f}` : `${i}.${f.replace(/0+$/, '').padEnd(2, '0')} ${asset}`;
}
export type Note = { kind: string; data: Record<string, any> };
export function describe(n: Note): { title: string; body: string } {
  const d = n.data;
  if (n.kind === 'transaction') {
    const amt = money(String(d.amount), d.asset), got = d.recv_asset && d.recv_amount ? money(String(d.recv_amount), d.recv_asset) : '';
    const T = String(d.type), S = String(d.status);
    if (S === 'REQUIRES_REVIEW') return { title: 'We’re reviewing your transaction', body: `Your ${label(T)} of ${amt} needs a quick check by our team. Your money is safe and we’ll update you.` };
    const table: Record<string, Record<string, [string, string]>> = {
      deposit: { SUCCESSFUL: ['Top-up received', `${amt} has been added to your balance.`], FAILED: ['Top-up failed', `Your top-up of ${amt} did not go through. You were not charged by Zenvora.`], EXPIRED: ['Top-up expired', `Your top-up of ${amt} expired before payment was confirmed.`] },
      withdrawal: { SUCCESSFUL: ['Withdrawal sent', `${amt} was sent to your bank account.`], FAILED: ['Withdrawal returned', `Your withdrawal of ${amt} did not go through and the money is back in your balance.`] },
      buy: { SUCCESSFUL: [`You bought ${got}`, `${amt} was exchanged for ${got}.`], FAILED: ['Purchase did not go through', `Your purchase was cancelled and ${amt} is back in your balance.`] },
      sell: { SUCCESSFUL: [`You sold ${amt}`, `You received ${got}.`], FAILED: ['Sale did not go through', `Your sale was cancelled and ${amt} is back in your balance.`] },
      crypto_deposit: { SUCCESSFUL: ['Crypto received', `${amt} has arrived in your wallet.`] },
      crypto_withdrawal: { SUCCESSFUL: ['Crypto sent', `${amt} was sent to your saved address.`], FAILED: ['Crypto transfer returned', `Your transfer of ${amt} did not go through and the amount is back in your balance.`] },
      reward: { SUCCESSFUL: ['Reward credited', `${amt} was added to your balance.`] },
      adjustment: { SUCCESSFUL: ['Balance adjusted', `Your balance was adjusted by ${amt}. Contact support if you have questions.`] },
    };
    const hit = table[T]?.[S]; if (hit) return { title: hit[0], body: hit[1] };
    return { title: 'Transaction update', body: `Your ${label(T)} of ${amt} is now ${S.toLowerCase().replace('_', ' ')}.` };
  }
  if (n.kind === 'system' && d.title) return { title: String(d.title), body: String(d.body) };
  if (n.kind === 'security') {
    const ev: Record<string, [string, string]> = {
      new_device: ['New sign-in', `A new device (${d.device ?? 'unknown'}) signed in to your account.`], password_reset: ['Password changed', 'Your password was reset and all devices were signed out.'],
      pin_created: ['Transaction PIN created', 'A transaction PIN was set on your account.'], pin_changed: ['Transaction PIN changed', 'Withdrawals are paused for 24 hours as a safety measure.'],
      kyc_verified: ['Identity verified', 'Your identity is verified. You can now add a bank account.'], deletion_requested: ['Account closure requested', 'We received your request to close your account. Our team will review it. If this wasn’t you, sign in and cancel it now.'], account_closed: ['Account closed', 'Your account has been closed. Records that we must keep by law are retained securely.'], account_status: ['Account status changed', 'The status of your account was changed. Contact support if you have questions.'] };
    const e = ev[String(d.event)] ?? ['Security alert', 'There was a security event on your account.']; return { title: e[0], body: e[1] };
  }
  if (n.kind === 'support') return { title: 'Support replied', body: `We replied to “${String(d.subject ?? 'your request').slice(0, 80)}”. Open Help & support to read it.` };
  if (n.kind === 'price_alert') return { title: `${d.asset} price alert`, body: `${d.asset} is now ${d.direction} ₦${(Number(d.price) / 100).toLocaleString('en-NG')} (your target: ₦${(Number(d.target) / 100).toLocaleString('en-NG')}).` };
  if (n.kind === 'reward') return { title: 'Reward update', body: String(d.text ?? 'You earned a reward.') };
  return { title: String(d.title ?? 'Notice'), body: String(d.body ?? '') };
}
const label = (t: string) => ({ deposit: 'top-up', withdrawal: 'withdrawal', buy: 'purchase', sell: 'sale', crypto_deposit: 'crypto deposit', crypto_withdrawal: 'crypto transfer', reward: 'reward', adjustment: 'adjustment' } as Record<string, string>)[t] ?? 'transaction';
