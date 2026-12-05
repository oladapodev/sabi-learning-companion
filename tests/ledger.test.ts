import { describe, it, expect } from 'vitest';
import { parseAmount, formatNaira } from '../src/lib/money';
import { computeRow, afterExpenses, emptyRow, totals } from '../src/lib/ledger';
import { toCSV, parseCSV, guardText } from '../src/lib/csv';

describe('parseAmount', () => {
  it.each([['₦10,000', 10000], [' 2 000 ', 2000], ['N1,200', 1200], ['NGN 500', 500], ['2000.50', 2000.5], ['5', 5]])('%s', (s, n) => expect(parseAmount(s)).toBe(n));
  it.each(['', 'abc', '1,2x', '₦'])('rejects %s', (s) => expect(parseAmount(s)).toBeNull());
  it('formats', () => expect(formatNaira(10000)).toBe('₦10,000'));
});

describe('ledger arithmetic', () => {
  it('yam example', () => {
    expect(computeRow(5, 1200, 2000)).toEqual({ revenue: 10000, totalCost: 6000, profit: 4000 });
    expect(afterExpenses(4000, [500])).toBe(3500);
  });
  it('tomato practice', () => expect(computeRow(8, 3500, 5000)).toEqual({ revenue: 40000, totalCost: 28000, profit: 12000 }));
  it('loss is negative', () => expect(computeRow(2, 300, 250).profit).toBe(-100));
  it('totals', () => {
    const a = { ...emptyRow('a'), item: 'Yam', quantity: '5', unitCost: '1,200', unitPrice: '₦2,000' };
    const b = { ...emptyRow('b'), item: 'T', quantity: '8', unitCost: '3500', unitPrice: '5000' };
    expect(totals([a, b])).toEqual({ revenue: 50000, totalCost: 34000, profit: 16000 });
  });
});

describe('CSV', () => {
  it('round-trips columns and values, guards formulas', () => {
    const rows = [
      { ...emptyRow('a'), item: 'Yam', quantity: '5', unitCost: '₦1,200', unitPrice: '2,000' },
      { ...emptyRow('b'), item: '=HYPERLINK("x")', quantity: '1', unitCost: '1', unitPrice: '2' },
      { ...emptyRow('c'), item: 'Rice, "Mama Put"', quantity: '2', unitCost: '100', unitPrice: '150' },
    ];
    const csv = toCSV(rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const p = parseCSV(csv);
    expect(p[0]).toEqual(['Item', 'Quantity', 'Unit cost (NGN)', 'Unit selling price (NGN)', 'Revenue (NGN)', 'Total cost (NGN)', 'Gross profit (NGN)']);
    expect(p[1]).toEqual(['Yam', '5', '1200', '2000', '10000', '6000', '4000']);
    expect(p[2][0]).toBe(`'=HYPERLINK("x")`);
    expect(p[3][0]).toBe('Rice, "Mama Put"');
    expect(p.length).toBe(4);
  });
  it('guardText', () => { for (const c of ['=', '+', '-', '@']) expect(guardText(c + '1').startsWith("'")).toBe(true); });
});
