/** Fixed geometry of the lesson board ("world"). Everything Sabi draws is positioned relative to this. */
import { COLUMNS, type ColumnKey } from '../lib/ledger';
import { YAM_RECTS, SELL_TAG, PAID_TAG } from '../lib/lesson';
import type { Rect } from './types';

export const WORLD: Rect = { x: 0, y: 0, w: 1600, h: 1000 };

/** Market scene: the lesson's 400×290 scene units are drawn at this origin and scale, so the
 *  deterministic stroke checks in lesson.ts keep working on the infinite board. */
export const MARKET = { x: 40, y: 140, s: 1.25 };
export const TOMATO_SCENE = { x: 40, y: 560, s: 1.25 };

export const toBoard = (sc: { x: number; y: number; s: number }, r: Rect): Rect => ({ x: sc.x + r.x * sc.s, y: sc.y + r.y * sc.s, w: r.w * sc.s, h: r.h * sc.s });
export const toScene = (sc: { x: number; y: number; s: number }, [x, y]: [number, number]): [number, number] => [(x - sc.x) / sc.s, (y - sc.y) / sc.s];

export const yamRects = () => YAM_RECTS.map((r) => toBoard(MARKET, r));
export const sellTagRect = () => toBoard(TOMATO_SCENE, SELL_TAG);
export const paidTagRect = () => toBoard(TOMATO_SCENE, PAID_TAG);

/** Sales book table (a board object the learner types into). */
export const BOOK = { x: 620, y: 150, titleH: 48, headH: 56, rowH: 52, padX: 0 };
export const COL_W: Record<ColumnKey, number> = { item: 150, quantity: 84, unitCost: 112, unitPrice: 124, revenue: 112, totalCost: 112, profit: 124 };
export const BOOK_W = COLUMNS.reduce((a, c) => a + COL_W[c.key], 0);
export const bookHeight = (rows: number) => BOOK.titleH + BOOK.headH + BOOK.rowH * rows + 12;

export function cellRect(row: number, col: ColumnKey): Rect {
  let x = BOOK.x;
  for (const c of COLUMNS) { if (c.key === col) break; x += COL_W[c.key]; }
  return { x, y: BOOK.y + BOOK.titleH + BOOK.headH + row * BOOK.rowH, w: COL_W[col], h: BOOK.rowH };
}
export function headerRect(col: ColumnKey): Rect {
  const c = cellRect(0, col);
  return { ...c, y: BOOK.y + BOOK.titleH, h: BOOK.headH };
}
