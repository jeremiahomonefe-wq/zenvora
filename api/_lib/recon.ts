import { db } from './db.js';

const cap = <T,>(a: T[]) => a.slice(0, 100);
// Net movement of each provider's money according to OUR ledger (clearing accounts, grouped by the journal's provider).
export async function ledgerMovement() {
  const rows = await db()`select j.provider, e.asset, sum(case when e.side = 'D' then e.amount else -e.amount end)::text as net
    from ledger_entries e join ledger_accounts a on a.id = e.account_id join ledger_journals j on j.id = e.journal_id
    where a.kind in ('provider_clearing','trade_clearing') and j.provider in ('safehaven','breet') group by j.provider, e.asset`;
  return rows.map((r) => ({ provider: r.provider as string, asset: r.asset as string, net: r.net as string }));
}

// READ-ONLY comparison of our ledger with what providers told us. It never edits a financial record.
export async function runReconciliation(runBy: string) {
  const sql = db();
  const [unbalanced, drift, providerPaidNotCredited, creditedWithoutProvider, amountMismatch, stuck, review, dupRefs, failedHooks, fees, unverified, supportOpen] = await Promise.all([
    sql`select journal_id::text, asset from ledger_entries group by journal_id, asset having sum(case side when 'D' then amount else -amount end) <> 0`,
    sql`select id::text, balance::text, computed::text from ledger_balance_drift`,
    sql`select p.provider, p.provider_ref, p.status as provider_status, t.status as our_status, t.type, t.amount::text from provider_transactions p join transactions t on t.reference = p.provider_ref or t.provider_ref = p.provider_ref
        where p.status = 'success' and t.status not in ('SUCCESSFUL','REQUIRES_REVIEW','REVERSED') order by t.created_at desc`,
    sql`select t.reference, t.type, t.amount::text, t.created_at from transactions t where t.provider = 'safehaven' and t.status = 'SUCCESSFUL' and t.type in ('deposit','withdrawal')
        and not exists (select 1 from provider_transactions p where (p.provider_ref = t.reference or p.provider_ref = t.provider_ref) and p.status = 'success') order by t.created_at desc`,
    sql`select t.reference, t.type, t.amount::text as ours, p.amount::text as provider from provider_transactions p join transactions t on t.reference = p.provider_ref
        where p.amount is not null and p.amount <> t.amount and t.type in ('deposit','withdrawal')`,
    sql`select reference, type, status, amount::text, created_at from transactions where status in ('INITIATED','PENDING','PROCESSING','UNKNOWN') and created_at < now() - interval '24 hours' order by created_at`,
    sql`select reference, type, amount::text, updated_at from transactions where status = 'REQUIRES_REVIEW' order by updated_at`,
    sql`select provider, provider_ref, count(*)::int as n from transactions where provider_ref is not null group by provider, provider_ref having count(*) > 1`,
    sql`select provider, event_type, error, received_at from webhook_events where status = 'failed' order by received_at desc`,
    sql`select asset, balance::text from ledger_accounts where owner_user_id is null and kind = 'platform_fees' and balance <> 0`,
    sql`select count(*)::int as n from transactions where status = 'SUCCESSFUL' and type in ('buy','sell','crypto_deposit','crypto_withdrawal')`,
    sql`select count(*)::int as n from support_conversations where status in ('open','pending')`,
  ]);
  const snaps = await sql`select provider, asset, balance::text, ledger_movement::text, created_at from provider_balance_snapshots order by created_at desc`;
  const byKey = new Map<string, any[]>(); for (const s of snaps) { const k = `${s.provider}:${s.asset}`; byKey.set(k, [...(byKey.get(k) ?? []), s]); }
  const movement = [...byKey].filter(([, v]) => v.length >= 2).map(([k, v]) => {
    const [newer, older] = v, providerDelta = BigInt(newer.balance) - BigInt(older.balance), ledgerDelta = BigInt(newer.ledger_movement) - BigInt(older.ledger_movement);
    return { key: k, from: older.created_at, to: newer.created_at, providerDelta: providerDelta.toString(), ledgerDelta: ledgerDelta.toString(), unexplained: (providerDelta - ledgerDelta).toString() };
  });
  const findings = { ledgerUnbalanced: cap(unbalanced), ledgerDrift: cap(drift), providerPaidButNotCredited: cap(providerPaidNotCredited), creditedWithoutProviderConfirmation: cap(creditedWithoutProvider),
    amountMismatches: cap(amountMismatch), stuckOver24h: cap(stuck), needsReview: cap(review), duplicateProviderRefs: cap(dupRefs), failedWebhooks: cap(failedHooks), feeIncome: fees, providerBalanceChecks: movement };
  const summary = { critical: unbalanced.length + drift.length + providerPaidNotCredited.length + amountMismatch.length + dupRefs.length,
    attention: creditedWithoutProvider.length + stuck.length + review.length + failedHooks.length, ledgerUnbalanced: unbalanced.length, ledgerDrift: drift.length, providerPaidButNotCredited: providerPaidNotCredited.length,
    creditedWithoutProviderConfirmation: creditedWithoutProvider.length, amountMismatches: amountMismatch.length, stuckOver24h: stuck.length, needsReview: review.length, duplicateProviderRefs: dupRefs.length, failedWebhooks: failedHooks.length,
    unexplainedProviderDifferences: movement.filter((m) => m.unexplained !== '0').length, successfulTradesAndCryptoConfirmedBySignedWebhookOnly: unverified[0].n, openSupportConversations: supportOpen[0].n };
  const [rep] = await sql`insert into reconciliation_reports (run_by, summary, findings) values (${runBy}, ${sql.json(summary)}, ${sql.json(findings as never)}) returning id, run_at`;
  return { id: rep.id as string, runAt: rep.run_at as string, summary, findings };
}
