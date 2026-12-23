import { db } from './db.js';
import { HttpError } from './http.js';
import { DECIMALS } from './money.js';
import { verifyStatement, type Stmt, type StmtRow } from './statement-format.js';

const DESC: Record<string, string> = { deposit: 'Top up', withdrawal_reserve: 'Withdrawal (funds held)', withdrawal_release: 'Withdrawal returned', trade_reserve: 'Trade (funds held)', trade_release: 'Trade returned',
  trade_settle: 'Trade proceeds', crypto_deposit: 'Crypto received', referral_reward: 'Referral reward', adjustment: 'Account adjustment', reversal: 'Reversal' };
const MAX_ROWS = 20000;

// Built from the ledger only. Opening + credits - debits must equal the closing balance AND the live account balance, or no statement is produced.
export async function buildStatement(userId: string, asset: string, from: string, to: string): Promise<Stmt> {
  if (!(asset in DECIMALS)) throw new HttpError(400, 'unsupported_asset');
  const sql = db();
  const [b] = await sql`select ((${to}::date - ${from}::date)) as days, (${from}::date::timestamp at time zone 'Africa/Lagos') as s, ((${to}::date + 1)::timestamp at time zone 'Africa/Lagos') as e`;
  if (b.days < 0) throw new HttpError(400, 'invalid_range');
  if (b.days > 365) throw new HttpError(400, 'range_too_long', 'Choose a period of up to 12 months.');
  const [u] = await sql`select u.email, coalesce(p.full_name, p.username, split_part(u.email, '@', 1)) as name from users u join user_profiles p on p.user_id = u.id where u.id = ${userId}`;
  const [a] = await sql`select id, balance::text as balance from ledger_accounts where owner_user_id = ${userId} and kind = 'user_available' and asset = ${asset}`;
  const base = { customer: { name: u.name as string, email: u.email as string }, asset, decimals: DECIMALS[asset], from, to, generatedAt: new Date().toISOString() };
  if (!a) return { ...base, accountRef: '—', opening: '0', closing: '0', rows: [] };
  const delta = sql`case when e.side = a.normal_side then e.amount else -e.amount end`;
  const [o] = await sql`select coalesce(sum(${delta}), 0)::text as v from ledger_entries e join ledger_accounts a on a.id = e.account_id join ledger_journals j on j.id = e.journal_id where e.account_id = ${a.id} and j.posted_at < ${b.s}`;
  const [after] = await sql`select coalesce(sum(${delta}), 0)::text as v from ledger_entries e join ledger_accounts a on a.id = e.account_id join ledger_journals j on j.id = e.journal_id where e.account_id = ${a.id} and j.posted_at >= ${b.e}`;
  const ents = await sql`select j.posted_at, j.reference, j.type, e.side, e.amount::text as amount from ledger_entries e join ledger_journals j on j.id = e.journal_id
    where e.account_id = ${a.id} and j.posted_at >= ${b.s} and j.posted_at < ${b.e} order by j.posted_at, e.id limit ${MAX_ROWS + 1}`;
  if (ents.length > MAX_ROWS) throw new HttpError(413, 'range_too_large', 'Too many transactions in this period. Choose a shorter one.');
  const [acc] = await sql`select normal_side from ledger_accounts where id = ${a.id}`;
  let bal = BigInt(o.v); const opening = bal; const rows: StmtRow[] = [];
  for (const e of ents) {
    const up = e.side === acc.normal_side, amt = BigInt(e.amount); bal += up ? amt : -amt;
    rows.push({ at: new Date(e.posted_at).toISOString(), reference: e.reference, description: DESC[e.type] ?? 'Transaction', side: up ? 'C' : 'D', amount: e.amount, balance: bal.toString() });
  }
  const s: Stmt = { ...base, accountRef: '…' + String(a.id).slice(-6), opening: opening.toString(), closing: bal.toString(), rows };
  verifyStatement(s);
  if (BigInt(a.balance) - BigInt(after.v) !== bal) throw new HttpError(500, 'statement_reconciliation_failed', 'We could not produce a statement that reconciles. Please contact support.');
  return s;
}
