import { COLUMNS, Row, expectedForRow } from './ledger';
import { parseAmount } from './money';

/** Guard against spreadsheet formula injection for user-supplied text cells. */
export function guardText(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function quote(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Plain CSV (UTF-8 with BOM so spreadsheet apps read ₦ in headers). Money columns are plain numbers. */
export function toCSV(rows: Row[]): string {
  const header = ['Item', 'Quantity', 'Unit cost (NGN)', 'Unit selling price (NGN)', 'Revenue (NGN)', 'Total cost (NGN)', 'Gross profit (NGN)'];
  const lines = [header.join(',')];
  for (const r of rows) {
    if (!r.item.trim() && !r.quantity.trim()) continue;
    const exp = expectedForRow(r);
    const num = (k: 'quantity' | 'unitCost' | 'unitPrice') => { const n = parseAmount(r[k]); return n == null ? '' : String(n); };
    const cells = [
      quote(guardText(r.item.trim())),
      num('quantity'), num('unitCost'), num('unitPrice'),
      exp ? String(exp.revenue) : '', exp ? String(exp.totalCost) : '', exp ? String(exp.profit) : '',
    ];
    lines.push(cells.join(','));
  }
  void COLUMNS;
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Minimal RFC4180 parser used for round-trip tests. */
export function parseCSV(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const out: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); out.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out;
}
