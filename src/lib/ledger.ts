import { parseAmount } from './money';

export const COLUMNS = [
  { key: 'item', label: 'Item', kind: 'text' },
  { key: 'quantity', label: 'Quantity', kind: 'number' },
  { key: 'unitCost', label: 'Unit cost (₦)', kind: 'money' },
  { key: 'unitPrice', label: 'Unit selling price (₦)', kind: 'money' },
  { key: 'revenue', label: 'Revenue (₦)', kind: 'money' },
  { key: 'totalCost', label: 'Total cost (₦)', kind: 'money' },
  { key: 'profit', label: 'Gross profit (₦)', kind: 'money' },
] as const;

export type ColumnKey = (typeof COLUMNS)[number]['key'];
export type Row = Record<ColumnKey, string> & { id: string };

export function emptyRow(id: string): Row {
  return { id, item: '', quantity: '', unitCost: '', unitPrice: '', revenue: '', totalCost: '', profit: '' };
}

export interface Expected { revenue: number; totalCost: number; profit: number }

/** Deterministic arithmetic: revenue = qty × price, total cost = qty × unit cost, gross profit = revenue − total cost. */
export function computeRow(qty: number, unitCost: number, unitPrice: number): Expected {
  const revenue = round2(qty * unitPrice);
  const totalCost = round2(qty * unitCost);
  return { revenue, totalCost, profit: round2(revenue - totalCost) };
}

export function expectedForRow(row: Row): Expected | null {
  const q = parseAmount(row.quantity), c = parseAmount(row.unitCost), p = parseAmount(row.unitPrice);
  if (q == null || c == null || p == null) return null;
  return computeRow(q, c, p);
}

/** Remainder after other expenses. This is NOT a full net profit (rent, levies, own time etc. are not included). */
export function afterExpenses(grossProfit: number, expenses: number[]): number {
  return round2(expenses.reduce((acc, e) => acc - e, grossProfit));
}

export function totals(rows: Row[]): Expected {
  return rows.reduce<Expected>((acc, r) => {
    const e = expectedForRow(r);
    if (!e) return acc;
    return { revenue: acc.revenue + e.revenue, totalCost: acc.totalCost + e.totalCost, profit: acc.profit + e.profit };
  }, { revenue: 0, totalCost: 0, profit: 0 });
}

function round2(n: number) { return Math.round(n * 100) / 100; }
