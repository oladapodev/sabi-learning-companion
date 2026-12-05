// Checks the learner's REAL spreadsheet file (saved by LibreOffice/Excel as CSV).
// Pure function, deterministic arithmetic; no screen reading.
const HEADER = ['Item', 'Quantity', 'Unit cost', 'Unit selling price', 'Revenue', 'Total cost', 'Gross profit'];

function parseCSV(text) {
  const t = text.replace(/^\uFEFF/, '');
  const out = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); out.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out;
}
function num(s) {
  if (s == null) return null;
  const v = String(s).trim().replace(/^(₦|NGN|N)\s*/i, '').replace(/[\s,\u00a0]/g, '');
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null;
}

/** Returns { ok, messages: [{cell, ok, say}] } for the yam row (row 2). */
function checkYamSheet(text) {
  const rows = parseCSV(text);
  const r = rows[1] || [];
  const m = [];
  const cell = (i) => r[i] ?? '';
  const add = (c, ok, say) => m.push({ cell: c, ok, say });
  if (!cell(0).trim()) add('A2', false, 'A2 is empty. Type the item: Yam.'); else add('A2', true, `Item: ${cell(0).trim()}`);
  const q = num(cell(1)), uc = num(cell(2)), up = num(cell(3)), rev = num(cell(4)), tc = num(cell(5)), gp = num(cell(6));
  add('B2', q === 5, q === 5 ? 'Quantity 5' : 'B2 should be the number of yams sold: 5.');
  if (uc === 1200) add('C2', true, 'Unit cost ₦1,200');
  else add('C2', false, uc === 6000 ? 'C2 has ₦6,000, the cost of all five. Unit cost is for ONE yam.' : 'C2 should be what she paid for one yam: 1200.');
  if (up === 2000) add('D2', true, 'Unit selling price ₦2,000');
  else add('D2', false, up === 10000 ? 'D2 has ₦10,000, the money for all five yams. This box is the price of ONE yam.' : 'D2 should be the price of one yam: 2000.');
  if (q != null && up != null) add('E2', rev === q * up, rev === q * up ? `Revenue ₦${(q * up).toLocaleString('en-NG')}` : 'E2 should be quantity × unit selling price. Try the formula =B2*D2');
  if (q != null && uc != null) add('F2', tc === q * uc, tc === q * uc ? `Total cost ₦${(q * uc).toLocaleString('en-NG')}` : 'F2 should be quantity × unit cost. Try =B2*C2');
  if (rev != null && tc != null) add('G2', gp === rev - tc, gp === rev - tc ? `Gross profit ₦${(rev - tc).toLocaleString('en-NG')}` : 'G2 should be revenue minus total cost. Try =E2-F2');
  return { ok: m.length === 7 && m.every((x) => x.ok), messages: m };
}

function templateCSV() { return HEADER.join(',') + '\r\n'; }

module.exports = { parseCSV, checkYamSheet, templateCSV, HEADER };
