/** The sales book as a board object: interactive (foreignObject inputs) live, pure SVG in replay/export. */
import { Download, Plus } from 'lucide-react';
import { COLUMNS, expectedForRow, type ColumnKey, type Row } from '../lib/ledger';
import { formatNaira, parseAmount, sameAmount } from '../lib/money';
import type { BoardObject } from './types';
import { BOOK, COL_W } from './world';
import { roughPaths } from './rough';

const SHORT: Record<ColumnKey, string> = { item: 'Item', quantity: 'Quantity', unitCost: 'Unit cost (₦)', unitPrice: 'Unit selling price (₦)', revenue: 'Revenue (₦)', totalCost: 'Total cost (₦)', profit: 'Gross profit (₦)' };

interface LiveProps {
  o: BoardObject;
  rows: Row[];
  target: { row: number; col: ColumnKey } | null;
  finished: boolean;
  onChange: (row: number, col: ColumnKey, v: string) => void;
  onSubmit: (row: number, col: ColumnKey, v: string) => void;
  onTyping: () => void;
  onExport: () => void;
  onAddRow: () => void;
  marks: Record<string, 'ok' | 'bad'>;
}

export function SalesBookLive({ o, rows, target, finished, onChange, onSubmit, onTyping, onExport, onAddRow, marks }: LiveProps) {
  const outline = roughPaths(o);
  return (
    <>
      {outline.map((r, i) => <path key={i} d={r.d} stroke={r.stroke} strokeWidth={r.width} fill={r.fill ?? 'none'} className="book-outline" />)}
      <foreignObject x={o.x} y={o.y} width={o.w} height={o.h + 60}>
        <div className="book" onPointerDown={(e) => { e.stopPropagation(); onTyping(); }}>
          <div className="book-title" style={{ height: BOOK.titleH }}>
            <span className="book-name">My sales book</span>
            <span className="book-actions">
              <button onClick={onAddRow} title="Add a row"><Plus size={15} aria-hidden /> Row</button>
              <button onClick={onExport} title="Save as a CSV file for a spreadsheet"><Download size={15} aria-hidden /> Save CSV</button>
            </span>
          </div>
          <table>
            <colgroup>{COLUMNS.map((c) => <col key={c.key} style={{ width: COL_W[c.key] }} />)}</colgroup>
            <thead><tr style={{ height: BOOK.headH }}>{COLUMNS.map((c) => <th key={c.key} scope="col" className={c.kind}>{SHORT[c.key]}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={r.id} style={{ height: BOOK.rowH }}>
                  {COLUMNS.map((c) => {
                    const isT = !finished && target?.row === ri && target.col === c.key;
                    const mark = marks[`${ri}.${c.key}`];
                    return (
                      <td key={c.key} className={`${c.kind} ${isT ? 'target' : ''} ${mark ?? ''}`}>
                        <input data-cell={`${ri}-${c.key}`} aria-label={`${SHORT[c.key]}, row ${ri + 1}`}
                          inputMode={c.kind === 'text' ? 'text' : 'decimal'} value={r[c.key]} autoComplete="off"
                          placeholder={isT ? 'Type here' : ''}
                          onChange={(e) => { onTyping(); onChange(ri, c.key, e.target.value); }}
                          onKeyDown={(e) => { onTyping(); if (e.key === 'Enter') onSubmit(ri, c.key, (e.target as HTMLInputElement).value); }} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {finished && <BookTotals rows={rows} />}
        </div>
      </foreignObject>
    </>
  );
}

function BookTotals({ rows }: { rows: Row[] }) {
  const t = rows.reduce((a, r) => { const e = expectedForRow(r); return e ? { revenue: a.revenue + e.revenue, totalCost: a.totalCost + e.totalCost, profit: a.profit + e.profit } : a; }, { revenue: 0, totalCost: 0, profit: 0 });
  return <div className="book-totals"><span>Totals</span><span className="num">Revenue {formatNaira(t.revenue)}</span><span className="num">Total cost {formatNaira(t.totalCost)}</span><span className="num strong">Gross profit {formatNaira(t.profit)}</span></div>;
}

/** Cell checks shown after the lesson (never during, so answers are not given away). */
export function bookMarks(rows: Row[], reveal: boolean): Record<string, 'ok' | 'bad'> {
  const out: Record<string, 'ok' | 'bad'> = {};
  if (!reveal) return out;
  rows.forEach((r, ri) => {
    const e = expectedForRow(r); if (!e) return;
    for (const k of ['revenue', 'totalCost', 'profit'] as const) if (r[k].trim()) out[`${ri}.${k}`] = sameAmount(parseAmount(r[k]), e[k]) ? 'ok' : 'bad';
  });
  return out;
}

/** Pure-SVG version for replay and video export. */
export function SalesBookStatic({ o }: { o: BoardObject }) {
  const rows = (o.rows ?? []) as Array<Record<string, string>>;
  const outline = roughPaths(o);
  let x = o.x;
  const xs = COLUMNS.map((c) => { const v = x; x += COL_W[c.key]; return v; });
  const top = o.y + BOOK.titleH, rowTop = top + BOOK.headH;
  return (
    <g className="book-static">
      {outline.map((r, i) => <path key={i} d={r.d} stroke={r.stroke} strokeWidth={r.width} fill={r.fill ?? 'none'} />)}
      <text x={o.x + 18} y={o.y + 32} className="hand" fontSize={24} fontWeight={700} fill="var(--ink)">My sales book</text>
      <line x1={o.x + 8} x2={o.x + o.w - 8} y1={top} y2={top} stroke="var(--line)" />
      {COLUMNS.map((c, i) => (
        <g key={c.key}>
          <text x={xs[i] + 10} y={top + 24} fontSize={12} fontWeight={600} fill="var(--muted)" fontFamily="Inter, sans-serif">{SHORT[c.key].split(' (')[0]}</text>
          {SHORT[c.key].includes('(') && <text x={xs[i] + 10} y={top + 40} fontSize={11} fill="var(--muted)" fontFamily="Inter, sans-serif">(₦)</text>}
        </g>
      ))}
      {rows.map((r, ri) => (
        <g key={ri}>
          <line x1={o.x + 8} x2={o.x + o.w - 8} y1={rowTop + ri * BOOK.rowH} y2={rowTop + ri * BOOK.rowH} stroke="var(--line)" />
          {COLUMNS.map((c, i) => <text key={c.key} x={c.kind === 'text' ? xs[i] + 10 : xs[i] + COL_W[c.key] - 12} y={rowTop + ri * BOOK.rowH + 32} textAnchor={c.kind === 'text' ? 'start' : 'end'} fontSize={16} fill="var(--ink)" fontFamily="Inter, sans-serif" style={{ fontVariantNumeric: 'tabular-nums' }}>{r[c.key] ?? ''}</text>)}
        </g>
      ))}
    </g>
  );
}
