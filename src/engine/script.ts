/** The scripted lesson, expressed as board drawing: initial objects, and per-step / per-hint semantic ops.
 *  Arithmetic and answer checking stay in lesson.ts (deterministic). This file only decides what Sabi draws. */
import type { BoardObject, Rect } from '../board/types';
import { hashSeed } from '../board/types';
import type { Op } from '../board/layout';
import { BOOK, BOOK_W, bookHeight, cellRect, yamRects, sellTagRect, paidTagRect, MARKET, TOMATO_SCENE, toBoard } from '../board/world';
import { LESSON, type Step, type Feedback, TOMATO, YAM } from '../lib/lesson';
import { formatNaira } from '../lib/money';

const fixed = (id: string, kind: BoardObject['kind'], r: Rect, extra: Partial<BoardObject> = {}): BoardObject => ({
  id, kind, ...r, author: 'sabi', createdAt: 0, seed: hashSeed(id), drawMs: 0, locked: true, ...extra,
});

/** Objects present before Sabi starts talking. */
export function initialObjects(): BoardObject[] {
  return [
    fixed('title', 'title', { x: 40, y: 32, w: 520, h: 84 }, { text: 'Record your sales', lines: ['Money in, money gained: one sale at a time'] }),
    fixed('book', 'table', { x: BOOK.x, y: BOOK.y, w: BOOK_W, h: bookHeight(2) }, { group: 'book' }),
  ];
}

/** Fixed scene drawings (they must sit exactly where lesson.ts checks strokes). */
function yams(now: number): BoardObject[] {
  return yamRects().map((r, i) => fixed(`yam-${i + 1}`, 'ellipse', r, { tone: 'brown', fill: true, group: 'market', createdAt: now + i * 140, drawMs: 420, text: '' }));
}
function marketLabel(now: number): BoardObject[] {
  const strip = toBoard(MARKET, { x: 30, y: 20, w: 340, h: 40 });
  return [fixed('market-label', 'text', { x: strip.x, y: strip.y, w: strip.w, h: strip.h }, { text: "Mama Ngozi's yams", lines: ["Mama Ngozi's yams"], fontSize: 26, tone: 'ink', createdAt: now, drawMs: 500, group: 'market' })];
}
function yamTags(now: number): BoardObject[] {
  const y = yamRects()[0].y + yamRects()[0].h + 56;
  return [
    fixed('tag-sell', 'tag', { x: MARKET.x + 60, y, w: 190, h: 64 }, { text: `${formatNaira(YAM.unitPrice)} each`, lines: [`Sells: ${formatNaira(YAM.unitPrice)} each`], fontSize: 21, tone: 'amber', createdAt: now, drawMs: 520, group: 'market' }),
    fixed('tag-paid', 'tag', { x: MARKET.x + 290, y, w: 190, h: 64 }, { text: `${formatNaira(YAM.unitCost)} each`, lines: [`Paid: ${formatNaira(YAM.unitCost)} each`], fontSize: 21, tone: 'primary', createdAt: now, drawMs: 520, group: 'market' }),
  ];
}
function tomatoScene(now: number): BoardObject[] {
  const lab = toBoard(TOMATO_SCENE, { x: 30, y: 40, w: 340, h: 40 });
  const baskets = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => fixed(`basket-${i + 1}`, 'ellipse', toBoard(TOMATO_SCENE, { x: 34 + i * 42, y: 110, w: 36, h: 30 }), { tone: 'red', fill: true, group: 'tomatoes', createdAt: now + 200 + i * 80, drawMs: 300 }));
  return [
    fixed('tomato-label', 'text', lab, { text: "Emeka's tomatoes: 8 baskets", lines: ["Emeka's tomatoes: 8 baskets"], fontSize: 26, tone: 'ink', createdAt: now, drawMs: 500, group: 'tomatoes' }),
    ...baskets,
    fixed('tag-t-paid', 'tag', paidTagRect(), { lines: ['Paid', formatNaira(TOMATO.unitCost)], fontSize: 19, tone: 'primary', createdAt: now + 900, drawMs: 480, group: 'tomatoes' }),
    fixed('tag-t-sell', 'tag', sellTagRect(), { lines: ['Sells', formatNaira(TOMATO.unitPrice)], fontSize: 19, tone: 'amber', createdAt: now + 1100, drawMs: 480, group: 'tomatoes' }),
  ];
}

export interface StepDrawing { fixed?: (now: number) => BoardObject[]; ops?: Op[]; focus?: string }

/** What Sabi draws when a step starts. Ops are semantic; fixed scenery is placed by world.ts. */
export const STEP_DRAWING: Record<string, StepDrawing> = {
  intro: { focus: 'title', ops: [{ op: 'note', text: 'Today: write one sale in your book, then find the profit.', near: 'title' }] },
  story: { fixed: (n) => [...marketLabel(n), ...yams(n + 300)], focus: 'market', ops: [{ op: 'badge', n: 1, near: 'market-label' }] },
  'circle-one': { focus: 'market', ops: [{ op: 'text', text: 'Circle ONE yam', near: 'yam-5', tone: 'blue' }] },
  separate: { fixed: (n) => yamTags(n), focus: 'market', ops: [{ op: 'arrow', from: 'tag-sell', to: 'yam-2', label: 'one yam' }] },
  item: { focus: 'book', ops: [{ op: 'badge', n: 2, near: 'book' }, { op: 'circle', target: 'book.r0.item', tone: 'blue' }] },
  qty: { focus: 'book', ops: [{ op: 'circle', target: 'book.r0.quantity', tone: 'blue' }] },
  cost: { focus: 'book', ops: [{ op: 'arrow', from: 'tag-paid', to: 'book.r0.unitCost', tone: 'primary' }, { op: 'circle', target: 'book.r0.unitCost', tone: 'blue' }] },
  price: { focus: 'book', ops: [{ op: 'arrow', from: 'tag-sell', to: 'book.r0.unitPrice', tone: 'amber' }, { op: 'circle', target: 'book.r0.unitPrice', tone: 'blue' }] },
  'revenue-explain': { focus: 'book', ops: [{ op: 'badge', n: 3, near: 'book.r0.revenue' }, { op: 'note', text: 'Revenue = quantity × price of one', near: 'book.r0.revenue' }] },
  'quiz-revenue': { focus: 'book', ops: [] },
  revenue: { focus: 'book', ops: [{ op: 'circle', target: 'book.r0.revenue', tone: 'blue' }] },
  'total-cost': { focus: 'book', ops: [{ op: 'note', text: 'Total cost = quantity × cost of one', near: 'book.r0.totalCost' }, { op: 'circle', target: 'book.r0.totalCost', tone: 'blue' }] },
  profit: { focus: 'book', ops: [{ op: 'note', text: 'Gross profit = revenue − total cost', near: 'book.r0.profit' }, { op: 'circle', target: 'book.r0.profit', tone: 'blue' }] },
  transport: { focus: 'book', ops: [{ op: 'note', text: `Transport: ${formatNaira(YAM.transport)}`, near: 'book.r0.profit', tone: 'red' }] },
  'not-net': { focus: 'book', ops: [{ op: 'note', text: 'Rent, levies, your time: not counted yet', near: 'book.r0.profit', tone: 'muted' }] },
  'p-tag': { fixed: (n) => tomatoScene(n), focus: 'tomatoes', ops: [{ op: 'badge', n: 4, near: 'tomato-label' }] },
  'p-revenue': { focus: 'book', ops: [{ op: 'circle', target: 'book.r1.revenue', tone: 'blue' }] },
  'p-cost': { focus: 'book', ops: [{ op: 'circle', target: 'book.r1.totalCost', tone: 'blue' }] },
  'p-profit': { focus: 'book', ops: [{ op: 'circle', target: 'book.r1.profit', tone: 'blue' }] },
  done: { focus: 'book', ops: [{ op: 'check', target: 'book.r1.profit' }, { op: 'note', text: 'Well done! Your book is complete.', near: 'book', tone: 'primary' }] },
};

/** The quiz for a quiz step (drawn on the board). */
export function quizOps(step: Step): Op[] {
  if (step.kind !== 'quiz') return [];
  return [{ op: 'quiz', id: step.id, question: step.question, options: step.options, near: 'book.r0.revenue' }];
}

/** Correction drawing for a wrong answer. Never contains the answer. */
export function hintOps(step: Step, fb: Feedback): Op[] {
  const ops: Op[] = [{ op: 'clear', what: 'hints' }];
  const cell = step.kind === 'input' ? `book.r${step.row}.${step.col}` : null;
  if (cell) ops.push({ op: 'cross', target: cell });
  switch (fb.scene) {
    case 'hint-total-in-price': ops.push({ op: 'note', text: 'This box is for ONE only, not all of them.', near: cell ?? 'market', tone: 'red' }); break;
    case 'hint-forgot-multiply': ops.push({ op: 'note', text: step.id.startsWith('p-') ? 'Remember: 8 baskets. Multiply.' : 'Remember: 5 yams. Multiply.', near: cell ?? 'book', tone: 'red' }); break;
    case 'hint-revenue-not-profit': ops.push({ op: 'note', text: 'Take away the total cost.', near: cell ?? 'book', tone: 'red' }); break;
    default: if (cell) ops.push({ op: 'circle', target: cell, tone: 'red' });
  }
  if (step.id === 'circle-one' && fb.marks?.length) ops.push({ op: 'circle', target: fb.say.includes('more than one') ? 'yam-1' : 'yam-3', tone: 'red', label: 'like this one' });
  if (step.id === 'p-tag') ops.push({ op: 'box', around: 'tomatoes', tone: 'red' });
  return ops;
}

/** Board rect the learner should act on right now (for 'current', camera and cursor rest). */
export function targetRect(step: Step, objects: BoardObject[]): Rect | null {
  if (step.kind === 'input') return cellRect(step.row, step.col);
  if (step.kind === 'board') {
    const g = objects.filter((o) => o.group === (step.id === 'p-tag' ? 'tomatoes' : 'market'));
    if (!g.length) return null;
    const x0 = Math.min(...g.map((o) => o.x)), y0 = Math.min(...g.map((o) => o.y));
    return { x: x0, y: y0, w: Math.max(...g.map((o) => o.x + o.w)) - x0, h: Math.max(...g.map((o) => o.y + o.h)) - y0 };
  }
  if (step.kind === 'quiz') { const q = objects.find((o) => o.id === `quiz-${step.id}`); return q ? { x: q.x, y: q.y, w: q.w, h: q.h } : null; }
  return null;
}

export const stepNumber = (index: number) => `Step ${index + 1} of ${LESSON.length}`;
