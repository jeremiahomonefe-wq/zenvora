// Pure statement rendering (no imports): CSV and a dependency-free PDF writer. Amounts are bigint strings of minor units.
export type StmtRow = { at: string; reference: string; description: string; side: 'D' | 'C'; amount: string; balance: string };
export type Stmt = { customer: { name: string; email: string }; asset: string; decimals: number; accountRef: string; from: string; to: string; generatedAt: string;
  opening: string; closing: string; rows: StmtRow[] };

const LAGOS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const lagosTime = (iso: string) => LAGOS.format(new Date(iso)).replace(',', '');
const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function plain(minor: string | bigint, decimals: number) {
  const n = BigInt(minor), neg = n < 0n, s = (neg ? -n : n).toString().padStart(decimals + 1, '0');
  return (neg ? '-' : '') + (decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s);
}
export const pretty = (minor: string | bigint, decimals: number) => { const p = plain(minor, decimals), [i, f] = p.split('.'); return group(i) + (f ? '.' + f : ''); };

export function totals(s: Stmt) {
  let d = 0n, c = 0n;
  for (const r of s.rows) (r.side === 'D' ? (d += BigInt(r.amount)) : (c += BigInt(r.amount)));
  return { debit: d, credit: c };
}
// Defence in depth: refuse to produce a statement whose numbers do not add up.
export function verifyStatement(s: Stmt): void {
  let bal = BigInt(s.opening);
  for (const r of s.rows) { bal += r.side === 'C' ? BigInt(r.amount) : -BigInt(r.amount); if (bal.toString() !== r.balance) throw new Error('running_balance_mismatch'); }
  const t = totals(s);
  if (BigInt(s.opening) + t.credit - t.debit !== BigInt(s.closing) || bal !== BigInt(s.closing)) throw new Error('closing_balance_mismatch');
}

// Spreadsheet formula injection: text that starts with = + - @ (or a control char) gets a leading apostrophe.
export const csvText = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
export function toCsv(s: Stmt): string {
  const t = totals(s), L: string[] = [];
  const meta = (k: string, v: string) => L.push(`${csvText(k)},${csvText(v)}`);
  meta('Zenvora account statement', ''); meta('Customer', s.customer.name); meta('Email', s.customer.email); meta('Account', s.accountRef); meta('Asset', s.asset);
  meta('Period (Africa/Lagos)', `${s.from} to ${s.to}`); meta('Generated (Africa/Lagos)', lagosTime(s.generatedAt)); L.push('');
  L.push(['Date (Africa/Lagos)', 'Transaction reference', 'Description', 'Debit', 'Credit', 'Balance'].map(csvText).join(','));
  L.push([csvText(s.from), '""', csvText('Opening balance'), '', '', plain(s.opening, s.decimals)].join(','));
  for (const r of s.rows) L.push([csvText(lagosTime(r.at)), csvText(r.reference), csvText(r.description), r.side === 'D' ? plain(r.amount, s.decimals) : '', r.side === 'C' ? plain(r.amount, s.decimals) : '', plain(r.balance, s.decimals)].join(','));
  L.push([csvText(s.to), '""', csvText('Closing balance'), '', '', plain(s.closing, s.decimals)].join(','));
  L.push(['""', '""', csvText('Totals'), plain(t.debit, s.decimals), plain(t.credit, s.decimals), ''].join(','));
  return '\ufeff' + L.join('\r\n') + '\r\n';
}

// ---- PDF (Helvetica, WinAnsi: covers Latin letters with accents; other scripts are transliterated or shown as "?") ----
const CP1252: Record<string, number> = { '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, '•': 0x95, '€': 0x80, '…': 0x85 };
function winAnsi(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const c = ch.codePointAt(0)!; let b: number;
    if (c >= 0x20 && c <= 0x7e) b = c; else if (c >= 0xa0 && c <= 0xff) b = c; else if (CP1252[ch]) b = CP1252[ch];
    else { const base = ch.normalize('NFD').replace(/\p{M}/gu, ''); b = base.length === 1 && base.charCodeAt(0) >= 0x20 && base.charCodeAt(0) < 0x7f ? base.charCodeAt(0) : 0x3f; }
    out += b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 0x20 || b > 0x7e ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b);
  }
  return out;
}
const numWidth = (s: string, size: number) => [...s].reduce((w, c) => w + (/\d/.test(c) ? 0.556 : c === ',' || c === '.' || c === ' ' ? 0.278 : c === '-' ? 0.333 : 0.556), 0) * size;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

export function toPdf(s: Stmt): Buffer {
  const W = 595.28, H = 841.89, M = 40, R = W - M, t = totals(s), pages: string[][] = [[]];
  let y = 0;
  const cur = () => pages[pages.length - 1];
  const text = (x: number, yy: number, str: string, size = 8, bold = false) => cur().push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${winAnsi(str)}) Tj ET`);
  const right = (xr: number, yy: number, str: string, size = 8, bold = false) => text(xr - numWidth(str, size), yy, str, size, bold);
  const rule = (yy: number) => cur().push(`0.6 w ${M} ${yy.toFixed(1)} m ${R} ${yy.toFixed(1)} l S`);
  const head = () => { text(M, H - 40, 'Zenvora', 16, true); text(R - 90, H - 38, 'Account statement', 9); rule(H - 48); y = H - 66; };
  const tableHead = () => { text(M, y, 'Date (Lagos)', 7.5, true); text(114, y, 'Reference', 7.5, true); text(236, y, 'Description', 7.5, true); right(430, y, 'Debit', 7.5, true); right(490, y, 'Credit', 7.5, true); right(R, y, 'Balance', 7.5, true); rule(y - 4); y -= 15; };
  const dec = s.decimals;
  head();
  const info: [string, string][] = [['Customer', s.customer.name], ['Email', s.customer.email], ['Account', `${s.asset} wallet  ${s.accountRef}`], ['Statement period', `${s.from} to ${s.to} (Africa/Lagos)`], ['Generated', lagosTime(s.generatedAt)]];
  for (const [k, v] of info) { text(M, y, k, 8, true); text(M + 100, y, v, 8); y -= 13; }
  y -= 8; text(M, y, `Opening balance: ${pretty(s.opening, dec)} ${s.asset}`, 9, true); y -= 20; tableHead();
  for (const r of s.rows) {
    if (y < 70) { pages.push([]); head(); tableHead(); }
    text(M, y, lagosTime(r.at), 7.5); text(114, y, clip(r.reference, 31), 7.5); text(236, y, clip(r.description, 34), 7.5);
    if (r.side === 'D') right(430, y, pretty(r.amount, dec), 7.5); else right(490, y, pretty(r.amount, dec), 7.5);
    right(R, y, pretty(r.balance, dec), 7.5); y -= 11;
  }
  if (!s.rows.length) { text(M, y, 'No transactions in this period.', 8); y -= 12; }
  if (y < 110) { pages.push([]); head(); }
  y -= 6; rule(y + 8); y -= 8;
  text(M, y, 'Total debits', 8, true); right(R, y, `${pretty(t.debit, dec)} ${s.asset}`, 8); y -= 13;
  text(M, y, 'Total credits', 8, true); right(R, y, `${pretty(t.credit, dec)} ${s.asset}`, 8); y -= 13;
  text(M, y, 'Closing balance', 9, true); right(R, y, `${pretty(s.closing, dec)} ${s.asset}`, 9, true); y -= 20;
  text(M, y, 'Debits are money leaving your available balance (including funds held for pending transfers); credits are money added or returned.', 6.5);

  const n = pages.length;
  pages.forEach((p, i) => { p.push(`BT /F1 7.5 Tf ${(W / 2 - 25).toFixed(1)} 24 Td (Page ${i + 1} of ${n}) Tj ET`); });
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ')}] /Count ${n} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  pages.forEach((p, i) => {
    const content = p.join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
