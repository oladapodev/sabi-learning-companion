/** Parse a learner-typed naira amount. Accepts "₦10,000", " 10 000 ", "N2,000", "2000.50". */
export function parseAmount(raw: string): number | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/^(₦|NGN|N)\s*/i, '').replace(/[\s,\u00a0]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function formatNaira(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '';
  const neg = n < 0;
  const abs = Math.abs(n);
  const str = abs.toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${neg ? '−' : ''}₦${str}`;
}

export function sameAmount(a: number | null, b: number): boolean {
  return a != null && Math.abs(a - b) < 0.005;
}
