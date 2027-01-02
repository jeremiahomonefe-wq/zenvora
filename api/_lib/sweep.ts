// Finds what webhooks missed, and checks the company can cover customers' coins.
import { db } from './db.js';
import { log } from './log.js';
import { bank, br } from './providers.js';
import { applyEvent } from './events.js';
import { creditTrade } from './crypto.js';
import { nairaPrice } from './trading.js';
import { alertMail, sendMail } from './mail.js';
import { report } from './monitor.js';


export async function sweepMissed() {
  const out = { bank: 0, breet: 0, errors: 0 };
  const fail = async (e: unknown, where: string) => { out.errors++; log('warn', 'sweep_failed', { where, e: String((e as Error).message) }); await report(e, { where }); };
  try { // money that arrived while a webhook was lost: twenty accounts per run, oldest check first
    const accounts = await db()`update reserved_accounts set checked_at = now() where user_id in (select user_id from reserved_accounts order by checked_at limit 20) returning provider_id`;
    for (const a of accounts) {
      for (const t of await bank().inwardTransfers(a.provider_id)) {
        const id = String(t.sessionId ?? '');
        if (!id || (await db()`select 1 from transactions where provider = 'safehaven' and provider_ref = ${id}`).length) continue;
        try { if ((await applyEvent('safehaven', { eventType: 'account.credit', data: { sessionId: id } }, `sweep:${id}`)) === 'done') out.bank++; } catch (e) { await fail(e, 'bank_transfer'); }
      }
    }
  } catch (e) { await fail(e, 'bank_transfers'); }
  try {
    for (const t of await br().recentTrades()) {
      const id = String(t.id ?? t._id ?? '');
      if (!id || t.status !== 'completed') continue;
      const [had] = await db()`select 1 from webhook_events where provider = 'breet' and status in ('processed','ignored') and (payload->>'id' = ${id})`;
      if (had) continue;
      try { if ((await creditTrade(id, `sweep:${id}`)) === 'credited') out.breet++; } catch (e) { await fail(e, 'breet_trade'); }
    }
  } catch (e) { await fail(e, 'breet_trades'); }
  return out;
}

export async function treasury() {
  const sql = db();
  const held = await sql`select a.code, coalesce(sum(l.balance), 0)::text as total, a.decimals from assets a left join ledger_accounts l on l.asset = a.code and l.owner_user_id is not null where a.kind = 'crypto' group by a.code, a.decimals order by a.code`;
  const coins = [];
  let owedKobo = 0n;
  for (const h of held) {
    const price = BigInt(h.total) > 0n ? await nairaPrice(h.code) : 0n;
    const value = (BigInt(h.total) * price) / 10n ** BigInt(h.decimals);
    owedKobo += value;
    coins.push({ coin: h.code as string, held: h.total as string, valueKobo: value });
  }
  const b = await br().balances();
  const usdRate = b.usd > 0 ? await nairaPrice('USDT') : 0n;
  const haveKobo = BigInt(Math.floor(b.ngn * 100)) + BigInt(Math.floor(b.usd * Number(usdRate)));
  return { coins, owedKobo, haveKobo, usd: b.usd, ngnKobo: BigInt(Math.floor(b.ngn * 100)) };
}

// Runs from the daily job, and at most every 10 minutes while the app is in use.
export async function periodicChecks(force = false) {
  const sql = db();
  const bucket = `sweep:${Math.floor(Date.now() / 600_000)}`;
  if (!force && !(await sql`insert into team_alerts (key) values (${bucket}) on conflict do nothing returning key`).length) return null;
  const swept = await sweepMissed();
  try {
    const t = await treasury();
    if (t.owedKobo > t.haveKobo) {
      const key = `short:${new Date().toISOString().slice(0, 10)}`;
      if ((await sql`insert into team_alerts (key) values (${key}) on conflict do nothing returning key`).length) {
        const title = 'Zenvora: Breet balance is below what customers hold';
        for (const a of await sql`select email from admin_users where status = 'active' and role in ('super_admin','finance') limit 10`)
          await sendMail(a.email, title, alertMail(title, `Customers hold about NGN ${(t.owedKobo / 100n).toString()}. Breet holds about NGN ${(t.haveKobo / 100n).toString()}. Open Admin, Treasury.`));
      }
    }
  } catch (e) { log('warn', 'treasury_check_failed', { e: String((e as Error).message) }); }
  return swept;
}
