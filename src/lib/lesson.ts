import type { ColumnKey } from './ledger';
import { parseAmount, sameAmount, formatNaira } from './money';

/** Scenes are predesigned illustrations; the lesson only picks which one to play. */
export type SceneId =
  | 'welcome' | 'yams-count' | 'price-tag' | 'revenue-multiply' | 'cost-multiply'
  | 'profit-subtract' | 'transport' | 'practice-tomatoes' | 'celebrate'
  | 'hint-total-in-price' | 'hint-forgot-multiply' | 'hint-revenue-not-profit' | 'hint-generic';

export interface Feedback { ok: boolean; say: string; scene?: SceneId }

export interface ExplainStep {
  kind: 'explain'; id: string; scene: SceneId; say: string; caption?: string;
}
export interface InputStep {
  kind: 'input'; id: string; scene: SceneId; say: string;
  row: number; col: ColumnKey;
  check: (raw: string) => Feedback;
  /** Practice steps must not reveal the answer in narration. */
  practice?: boolean;
}
export type Step = ExplainStep | InputStep;

const num = (raw: string) => parseAmount(raw);

function moneyCheck(expected: number, diagnoses: Array<[number, Feedback]>, generic: string): (raw: string) => Feedback {
  return (raw) => {
    const n = num(raw);
    if (n == null) return { ok: false, say: 'Type only the number. You can write it like 2,000 or ₦2,000.', scene: 'hint-generic' };
    if (sameAmount(n, expected)) return { ok: true, say: 'Correct! Well done.' };
    for (const [v, fb] of diagnoses) if (sameAmount(n, v)) return fb;
    return { ok: false, say: generic, scene: 'hint-generic' };
  };
}

export const YAM = { item: 'Yam', qty: 5, unitCost: 1200, unitPrice: 2000, transport: 500 };
export const TOMATO = { item: 'Tomatoes (basket)', qty: 8, unitCost: 3500, unitPrice: 5000 };

export const LESSON: Step[] = [
  { kind: 'explain', id: 'intro', scene: 'welcome',
    say: 'Welcome! Today we will learn how to record your sales, so you can see how much money came in and how much you really gained.' },
  { kind: 'explain', id: 'story', scene: 'yams-count',
    say: 'Mama Ngozi sold five tubers of yam today. She sold each one for two thousand naira.' },
  { kind: 'explain', id: 'separate', scene: 'price-tag',
    say: 'In the book, we write the quantity and the price of ONE yam in separate boxes. The price of one yam is two thousand naira, not ten thousand.' },
  { kind: 'input', id: 'item', scene: 'yams-count', row: 0, col: 'item',
    say: 'Let us start. In the Item box, type the name of what she sold: Yam.',
    check: (raw) => raw.trim().length > 0
      ? { ok: true, say: 'Good. That is the item.' }
      : { ok: false, say: 'Type the name of the thing she sold, for example: Yam.', scene: 'hint-generic' } },
  { kind: 'input', id: 'qty', scene: 'yams-count', row: 0, col: 'quantity',
    say: 'How many yams did she sell? Type it in the Quantity box.',
    check: (raw) => {
      const n = num(raw);
      if (n === 5) return { ok: true, say: 'Yes, five yams.' };
      return { ok: false, say: 'Count the yams in the picture. She sold five tubers.', scene: 'yams-count' };
    } },
  { kind: 'input', id: 'cost', scene: 'price-tag', row: 0, col: 'unitCost',
    say: 'She bought each yam from the farmer for one thousand two hundred naira. Type that in Unit cost.',
    check: moneyCheck(1200, [
      [6000, { ok: false, say: 'Six thousand is what ALL five cost her. Unit cost means the cost of ONE yam: one thousand two hundred.', scene: 'hint-total-in-price' }],
      [2000, { ok: false, say: 'Two thousand is her selling price. Unit cost is what she PAID for one yam: one thousand two hundred.', scene: 'price-tag' }],
    ], 'Unit cost is what she paid for one yam. Look at the green tag.') },
  { kind: 'input', id: 'price', scene: 'price-tag', row: 0, col: 'unitPrice',
    say: 'Now the Unit selling price: how much did she sell ONE yam for?',
    check: moneyCheck(2000, [
      [10000, { ok: false, say: 'Ten thousand is the money for all five yams together. In this box we write the price of only ONE yam. Try again.', scene: 'hint-total-in-price' }],
      [1200, { ok: false, say: 'One thousand two hundred is what she paid. The selling price is what the customer paid her for one yam.', scene: 'price-tag' }],
    ], 'Look at the orange tag. That is the price of one yam.') },
  { kind: 'explain', id: 'revenue-explain', scene: 'revenue-multiply',
    say: 'Revenue is all the money that came in from sales. Five yams times two thousand naira gives ten thousand naira.' },
  { kind: 'input', id: 'revenue', scene: 'revenue-multiply', row: 0, col: 'revenue',
    say: 'Type the revenue.',
    check: moneyCheck(10000, [
      [2000, { ok: false, say: 'That is the price of only one yam. Revenue counts ALL five: five times two thousand.', scene: 'hint-forgot-multiply' }],
      [2005, { ok: false, say: 'We do not add the quantity. We multiply: five times two thousand.', scene: 'hint-forgot-multiply' }],
    ], 'Multiply: quantity times unit selling price.') },
  { kind: 'input', id: 'total-cost', scene: 'cost-multiply', row: 0, col: 'totalCost',
    say: 'Now Total cost: what did she pay for all five yams? Multiply quantity by unit cost.',
    check: moneyCheck(6000, [
      [1200, { ok: false, say: 'That is the cost of one yam. Total cost is for all five: five times one thousand two hundred.', scene: 'hint-forgot-multiply' }],
      [1205, { ok: false, say: 'We multiply, not add: five times one thousand two hundred.', scene: 'hint-forgot-multiply' }],
    ], 'Multiply: quantity times unit cost.') },
  { kind: 'input', id: 'profit', scene: 'profit-subtract', row: 0, col: 'profit',
    say: 'Gross profit is revenue minus total cost. What is left?',
    check: moneyCheck(4000, [
      [10000, { ok: false, say: 'Ten thousand is the revenue, all the money that came in. But she spent some to buy the yams. Subtract total cost.', scene: 'hint-revenue-not-profit' }],
      [16000, { ok: false, say: 'We do not add the cost. We take it away: ten thousand minus six thousand.', scene: 'hint-revenue-not-profit' }],
      [3500, { ok: false, say: 'Close! But this box is GROSS profit, before transport. Only subtract the cost of the yams: ten thousand minus six thousand.', scene: 'transport' }],
    ], 'Take revenue and subtract total cost.') },
  { kind: 'explain', id: 'transport', scene: 'transport',
    say: 'Four thousand naira is her gross profit, before other expenses. If she also paid five hundred naira for transport, three thousand five hundred remains.' },
  { kind: 'explain', id: 'not-net', scene: 'transport',
    say: 'Rent, levies and her own time are not counted yet. So three thousand five hundred is not her full net profit.' },
  { kind: 'explain', id: 'practice-intro', scene: 'practice-tomatoes',
    say: 'Your turn! Now try one on your own. I will not tell you the answers.' },
  { kind: 'input', id: 'p-revenue', scene: 'practice-tomatoes', row: 1, col: 'revenue', practice: true,
    say: 'Emeka sold eight baskets of tomatoes. He bought each basket for three thousand five hundred naira and sold each for five thousand naira. The first three boxes are filled. What is his revenue?',
    check: practiceCheck(TOMATO.qty * TOMATO.unitPrice, TOMATO.unitPrice, 'revenue') },
  { kind: 'input', id: 'p-cost', scene: 'practice-tomatoes', row: 1, col: 'totalCost', practice: true,
    say: 'What is his total cost?',
    check: practiceCheck(TOMATO.qty * TOMATO.unitCost, TOMATO.unitCost, 'cost') },
  { kind: 'input', id: 'p-profit', scene: 'practice-tomatoes', row: 1, col: 'profit', practice: true,
    say: 'And his gross profit?',
    check: (raw) => {
      const rev = TOMATO.qty * TOMATO.unitPrice, cost = TOMATO.qty * TOMATO.unitCost;
      const n = num(raw);
      if (n == null) return { ok: false, say: 'Type only the number.', scene: 'hint-generic' };
      if (sameAmount(n, rev - cost)) return { ok: true, say: 'Excellent! You did it yourself.' };
      if (sameAmount(n, rev)) return { ok: false, say: 'That is revenue. Profit is what remains after you take away the total cost.', scene: 'hint-revenue-not-profit' };
      if (sameAmount(n, rev + cost)) return { ok: false, say: 'Subtract the cost, do not add it.', scene: 'hint-revenue-not-profit' };
      return { ok: false, say: 'Use your Revenue box and your Total cost box: revenue minus total cost.', scene: 'hint-generic' };
    } },
  { kind: 'explain', id: 'done', scene: 'celebrate',
    say: 'You recorded a sale and worked out revenue, total cost and gross profit by yourself. You can save your book as a CSV file to open in a spreadsheet.' },
];

function practiceCheck(expected: number, unit: number, what: 'revenue' | 'cost'): (raw: string) => Feedback {
  return (raw) => {
    const n = num(raw);
    if (n == null) return { ok: false, say: 'Type only the number.', scene: 'hint-generic' };
    if (sameAmount(n, expected)) return { ok: true, say: 'Correct!' };
    if (sameAmount(n, unit)) return { ok: false, say: `That is for only one basket. Remember to multiply by the quantity.`, scene: 'hint-forgot-multiply' };
    return { ok: false, say: what === 'revenue'
      ? 'Multiply quantity by unit selling price.'
      : 'Multiply quantity by unit cost.', scene: 'hint-generic' };
  };
}

/* ---------- state machine ---------- */
export interface LessonState {
  index: number;
  attempts: Record<string, number>;
  feedback: Feedback | null;
  finished: boolean;
}
export type LessonEvent =
  | { type: 'NEXT' } | { type: 'BACK' } | { type: 'RESTART' }
  | { type: 'SUBMIT'; raw: string };

export const initialLesson: LessonState = { index: 0, attempts: {}, feedback: null, finished: false };

export function lessonReducer(s: LessonState, e: LessonEvent): LessonState {
  const step = LESSON[s.index];
  switch (e.type) {
    case 'RESTART': return initialLesson;
    case 'BACK': return { ...s, index: Math.max(0, s.index - 1), feedback: null };
    case 'NEXT':
      if (step.kind === 'input') return s; // must answer to advance
      if (s.index >= LESSON.length - 1) return { ...s, finished: true };
      return { ...s, index: s.index + 1, feedback: null };
    case 'SUBMIT': {
      if (step.kind !== 'input') return s;
      const fb = step.check(e.raw);
      const attempts = { ...s.attempts, [step.id]: (s.attempts[step.id] ?? 0) + 1 };
      if (!fb.ok) return { ...s, attempts, feedback: fb };
      const last = s.index >= LESSON.length - 1;
      return { ...s, attempts, feedback: fb, index: last ? s.index : s.index + 1, finished: last };
    }
  }
}

export const fmt = formatNaira;
