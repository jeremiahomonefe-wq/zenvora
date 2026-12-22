import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toPdf, verifyStatement, csvText, lagosTime, type Stmt } from '../api/_lib/statement-format.ts';
import { describe, money } from '../api/_lib/notify-text.ts';

const rows = (n: number) => { const out: Stmt['rows'] = []; let bal = 1_000_000n; for (let i = 0; i < n; i++) { const credit = i % 3 !== 0; const amt = BigInt(10_000 + i * 7); bal += credit ? amt : -amt; out.push({ at: '2026-12-19T23:30:00Z', reference: `JRN-ZV-D-${i}`, description: credit ? 'Top up' : 'Withdrawal (funds held)', side: (credit ? 'C' : 'D') as 'C' | 'D', amount: amt.toString(), balance: bal.toString() }); } return { rows: out, closing: bal }; };
const mk = (n: number, name = 'José Müller-Ade'): Stmt => { const r = rows(n); return { customer: { name, email: 'jose@example.com' }, asset: 'NGN', decimals: 2, accountRef: '…a1b2c3', from: '2026-12-01', to: '2026-12-31', generatedAt: '2026-12-20T09:00:00Z', opening: '1000000', closing: r.closing.toString(), rows: r.rows }; };

test('statement totals reconcile, and a tampered statement is refused', () => {
  verifyStatement(mk(40));
  const bad = mk(5); bad.rows[2].amount = '1'; assert.throws(() => verifyStatement(bad), /mismatch/);
  const bad2 = mk(5); bad2.closing = '1'; assert.throws(() => verifyStatement(bad2), /mismatch/);
});
test('times are shown in Nigerian time', () => { assert.equal(lagosTime('2026-12-19T23:30:00Z'), '20 Dec 2026 00:30'); });
test('CSV: formula characters are neutralised, quotes escaped, accents kept', () => {
  for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1']) assert.ok(csvText(evil).startsWith('"\''), evil);
  assert.equal(csvText('say "hi"'), '"say ""hi"""'); assert.equal(csvText('Jose'), '"Jose"');
  const csv = toCsv(mk(3, '=cmd|\' /C calc\'!A0'));
  assert.ok(csv.startsWith('\ufeff')); assert.ok(csv.includes('"\'=cmd')); assert.ok(csv.includes('José') || toCsv(mk(1)).includes('José Müller-Ade'));
  const lines = csv.trim().split('\r\n'); assert.ok(lines.some((l) => l.includes('Opening balance') && l.endsWith('10000.00'))); assert.ok(lines.some((l) => l.includes('Closing balance')));
});
test('PDF: valid structure, exact xref offsets, page numbers, accented names, Lagos time', () => {
  const pdf = toPdf(mk(120)).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4')); assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  const pages = Number(/\/Count (\d+)/.exec(pdf)![1]); assert.ok(pages >= 3);
  const size = Number(/\/Size (\d+)/.exec(pdf)![1]); assert.equal(size, 4 + pages * 2 + 1);
  const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)![1]); assert.equal(pdf.slice(xrefAt, xrefAt + 4), 'xref');
  const entries = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1])); assert.equal(entries.length, size - 1);
  entries.forEach((off, i) => assert.equal(pdf.slice(off, off + String(i + 1).length + 6), `${i + 1} 0 obj`, `object ${i + 1}`));
  for (let p = 1; p <= pages; p++) assert.ok(pdf.includes(`(Page ${p} of ${pages})`), `page ${p}`);
  assert.ok(pdf.includes('Jos\\351 M\\374ller-Ade'));        // é and ü as WinAnsi octal
  assert.ok(pdf.includes('20 Dec 2026 00:30'));
  const streams = [...pdf.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)]; streams.forEach((m) => assert.equal(Number(m[1]), m[2].length));
});
test('PDF: parentheses and unsupported scripts cannot break the file', () => {
  const s = mk(2, 'Ade (Jr) \\ 王小明'); const pdf = toPdf(s).toString('latin1');
  assert.ok(pdf.includes('Ade \\(Jr\\) \\\\ ???')); verifyStatement(s);
});
test('empty period still produces a valid statement', () => {
  const s: Stmt = { ...mk(0), closing: '1000000', rows: [] }; verifyStatement(s); assert.ok(toPdf(s).toString('latin1').includes('No transactions in this period.'));
});
test('notification wording', () => {
  assert.equal(money('150050', 'NGN'), '₦1,500.50'); assert.equal(money('3287000', 'USDT'), '3.287 USDT');
  assert.deepEqual(describe({ kind: 'transaction', data: { type: 'deposit', status: 'SUCCESSFUL', asset: 'NGN', amount: '500000' } }), { title: 'Top-up received', body: '₦5,000.00 has been added to your balance.' });
  assert.equal(describe({ kind: 'transaction', data: { type: 'withdrawal', status: 'FAILED', asset: 'NGN', amount: '500000' } }).title, 'Withdrawal returned');
  assert.equal(describe({ kind: 'transaction', data: { type: 'buy', status: 'SUCCESSFUL', asset: 'NGN', amount: '500000', recv_asset: 'USDT', recv_amount: '3287000' } }).title, 'You bought 3.287 USDT');
  assert.equal(describe({ kind: 'transaction', data: { type: 'withdrawal', status: 'REQUIRES_REVIEW', asset: 'NGN', amount: '100' } }).title, 'We’re reviewing your transaction');
  assert.equal(describe({ kind: 'security', data: { event: 'pin_changed' } }).title, 'Transaction PIN changed');
  assert.match(describe({ kind: 'price_alert', data: { asset: 'USDT', direction: 'above', price: 152000, target: 150000 } }).body, /above ₦1,520/);
});
