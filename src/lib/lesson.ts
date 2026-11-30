import type { ColumnKey } from './ledger';
import { parseAmount, sameAmount, formatNaira } from './money';
import { Stroke, Rect, bbox, center, inside } from './board';
import { answerQuestion } from './tutor';

/** Scenes are predesigned illustrations; the lesson only picks which one to show. */
export type SceneId =
  | 'welcome' | 'yams-count' | 'price-tag' | 'revenue-multiply' | 'cost-multiply'
  | 'profit-subtract' | 'transport' | 'practice-tomatoes' | 'celebrate'
  | 'hint-total-in-price' | 'hint-forgot-multiply' | 'hint-revenue-not-profit' | 'hint-generic';

/** Tutor annotation drawn on the board (dashed, orange), separate from learner ink. */
export interface Mark { shape: 'circle' | 'box'; rect: Rect; label?: string }
export interface Feedback { ok: boolean; say: string; scene?: SceneId; marks?: Mark[] }
export interface Choice { id: string; label: string }

interface Base { id: string; scene: SceneId; say: string; marks?: Mark[] }
/** The tutor explains, then WAITS for the learner to pick a reply. Nothing advances by itself. */
export interface ExplainStep extends Base { kind: 'explain'; choices: Choice[] }
/** The learner types in a ledger cell; numbers are checked deterministically. */
export interface InputStep extends Base { kind: 'input'; row: number; col: ColumnKey; check: (raw: string) => Feedback; practice?: boolean }
/** The learner draws on the board; the stroke's position is checked against target regions. */
export interface BoardStep extends Base { kind: 'board'; checkStroke: (s: Stroke) => Feedback; practice?: boolean }
/** A multiple-choice question drawn on the board; the learner taps an option. Checked deterministically. */
export interface QuizStep extends Base { kind: 'quiz'; practice?: boolean; question: string; options: Choice[]; answer: string; wrong: Record<string, string> }
export type Step = ExplainStep | InputStep | BoardStep | QuizStep;

const num = (raw: string) => parseAmount(raw);
const OK: Choice = { id: 'next', label: 'Okay, I understand' };

function moneyCheck(expected: number, diagnoses: Array<[number, Feedback]>, generic: string): (raw: string) => Feedback {
  return (raw) => {
    const n = num(raw);
    if (n == null) return { ok: false, say: 'Type only the number. You can write it like 2,000 or ₦2,000.', scene: 'hint-generic' };
    if (sameAmount(n, expected)) return { ok: true, say: 'Correct!' };
    for (const [v, fb] of diagnoses) if (sameAmount(n, v)) return fb;
    return { ok: false, say: generic, scene: 'hint-generic' };
  };
}

export const YAM = { item: 'Yam', qty: 5, unitCost: 1200, unitPrice: 2000, transport: 500 };
export const TOMATO = { item: 'Tomatoes (basket)', qty: 8, unitCost: 3500, unitPrice: 5000 };

/** Yam positions in the 'yams-count' scene (viewBox units). */
export const YAM_RECTS: Rect[] = [70, 135, 200, 265, 330].map((x) => ({ x: x - 34, y: 88, w: 68, h: 44 }));
export const SELL_TAG: Rect = { x: 196, y: 205, w: 114, h: 50 };
export const PAID_TAG: Rect = { x: 26, y: 205, w: 114, h: 50 };

export const LESSON: Step[] = [
  { kind: 'explain', id: 'intro', scene: 'welcome',
    say: 'Hello, I am Sabi. I can help you keep a simple sales book, so you know how much money came in and how much you gained. Shall we start?',
    choices: [{ id: 'next', label: "Yes, let's start" }, { id: 'ask:what will I learn', label: 'What will I learn?' }] },
  { kind: 'explain', id: 'story', scene: 'yams-count',
    say: 'Here is Mama Ngozi. Today she sold five tubers of yam, at two thousand naira each.',
    choices: [OK, { id: 'ask:what is a tuber', label: 'What is a tuber?' }] },
  { kind: 'board', id: 'circle-one', scene: 'yams-count',
    say: 'Take the pen and draw a circle around ONE yam on the board. I will wait.',
    checkStroke: (s) => {
      const b = bbox(s.points);
      const hits = YAM_RECTS.filter((r) => inside(center(r), b)).length;
      if (hits === 1) return { ok: true, say: 'Yes, that is one yam. Its price is two thousand naira.' };
      if (hits > 1) return { ok: false, say: 'That covers more than one yam. Circle just one of them. You can press Undo first.', marks: [{ shape: 'circle', rect: YAM_RECTS[0], label: 'like this one' }] };
      return { ok: false, say: 'I could not see a circle on a yam. Draw around one of the brown yams.', marks: [{ shape: 'circle', rect: YAM_RECTS[2] }] };
    } },
  { kind: 'explain', id: 'separate', scene: 'price-tag',
    marks: [{ shape: 'box', rect: { x: 214, y: 66, w: 112, h: 40 }, label: 'one yam' }],
    say: 'In the sales book, the quantity and the price of ONE yam go in separate boxes. Two thousand naira is the price of one yam, not of all five.',
    choices: [OK, { id: 'ask:why separate boxes', label: 'Why separate boxes?' }] },
  { kind: 'input', id: 'item', scene: 'yams-count', row: 0, col: 'item',
    say: 'Now find the sales book on the board. Tap the highlighted Item box and type what she sold, then press Enter.',
    check: (raw) => raw.trim().length > 0
      ? { ok: true, say: 'Good. That is the item.' }
      : { ok: false, say: 'Type the name of the thing she sold, for example: Yam.', scene: 'hint-generic' } },
  { kind: 'input', id: 'qty', scene: 'yams-count', row: 0, col: 'quantity',
    say: 'How many yams did she sell? Type it in Quantity.',
    check: (raw) => num(raw) === 5 ? { ok: true, say: 'Yes, five yams.' } : { ok: false, say: 'Count the yams on the board. You can mark them with the pen.', scene: 'yams-count' } },
  { kind: 'input', id: 'cost', scene: 'price-tag', row: 0, col: 'unitCost',
    marks: [{ shape: 'box', rect: { x: 214, y: 156, w: 112, h: 40 }, label: 'she paid' }],
    say: 'She bought each yam from the farmer for one thousand two hundred naira. Put that in Unit cost.',
    check: moneyCheck(1200, [
      [6000, { ok: false, say: 'Six thousand is what ALL five cost her. Unit cost is for ONE yam.', scene: 'hint-total-in-price' }],
      [2000, { ok: false, say: 'Two thousand is her selling price. Unit cost is what she PAID for one yam. Look at the green tag.', scene: 'price-tag', marks: [{ shape: 'box', rect: { x: 214, y: 156, w: 112, h: 40 } }] }],
    ], 'Unit cost is what she paid for one yam. Look at the green tag.') },
  { kind: 'input', id: 'price', scene: 'price-tag', row: 0, col: 'unitPrice',
    say: 'Now Unit selling price: what did ONE yam sell for?',
    check: moneyCheck(2000, [
      [10000, { ok: false, say: 'Ten thousand is the money for all five yams together. This box is for ONE yam only. Look at the board, then try again.', scene: 'hint-total-in-price' }],
      [1200, { ok: false, say: 'One thousand two hundred is what she paid. Selling price is what the customer paid her for one yam.', scene: 'price-tag', marks: [{ shape: 'box', rect: { x: 214, y: 66, w: 112, h: 40 } }] }],
    ], 'Look at the orange tag. That is the price of one yam.') },
  { kind: 'explain', id: 'revenue-explain', scene: 'revenue-multiply',
    say: 'Revenue means all the money that came in from selling. Five yams, two thousand naira each. Can you work out the total?',
    choices: [{ id: 'next', label: 'Let me try' }, { id: 'ask:what is revenue', label: 'What is revenue?' }, { id: 'ask:why multiply', label: 'Why multiply?' }] },
  { kind: 'quiz', id: 'quiz-revenue', scene: 'revenue-multiply',
    say: 'Quick check before you type. Which sum gives her revenue? Tap your answer on the board.',
    question: 'Which sum gives her revenue?',
    options: [{ id: 'add', label: '5 + ₦2,000' }, { id: 'times', label: '5 × ₦2,000' }, { id: 'minus', label: '₦2,000 − 5' }],
    answer: 'times',
    wrong: { add: 'Not quite. Adding mixes yams with money. Each of the five yams brings two thousand, so we multiply.', minus: 'Not quite. Taking away makes the money smaller, but she sold five yams. Each one brings two thousand, so we multiply.' } },
  { kind: 'input', id: 'revenue', scene: 'revenue-multiply', row: 0, col: 'revenue',
    say: 'Type the revenue in the Revenue box.',
    check: moneyCheck(10000, [
      [2000, { ok: false, say: 'That is the price of only one yam. Revenue counts ALL five.', scene: 'hint-forgot-multiply' }],
      [2005, { ok: false, say: 'We do not add the quantity. We multiply: five times two thousand.', scene: 'hint-forgot-multiply' }],
    ], 'Multiply: quantity times unit selling price.') },
  { kind: 'input', id: 'total-cost', scene: 'cost-multiply', row: 0, col: 'totalCost',
    say: 'Now Total cost: what did she pay for all five yams?',
    check: moneyCheck(6000, [
      [1200, { ok: false, say: 'That is the cost of one yam. Total cost is for all five.', scene: 'hint-forgot-multiply' }],
      [1205, { ok: false, say: 'We multiply, not add.', scene: 'hint-forgot-multiply' }],
    ], 'Multiply: quantity times unit cost.') },
  { kind: 'input', id: 'profit', scene: 'profit-subtract', row: 0, col: 'profit',
    say: 'Gross profit is what is left from the revenue after paying for the yams. What is it?',
    check: moneyCheck(4000, [
      [10000, { ok: false, say: 'Ten thousand is the revenue, all the money that came in. But she spent some to buy the yams. Take away the total cost.', scene: 'hint-revenue-not-profit' }],
      [16000, { ok: false, say: 'We do not add the cost. We take it away.', scene: 'hint-revenue-not-profit' }],
      [3500, { ok: false, say: 'Close! But this box is GROSS profit, before transport. Only take away the cost of the yams.', scene: 'transport' }],
    ], 'Take revenue and subtract total cost.') },
  { kind: 'explain', id: 'transport', scene: 'transport',
    say: 'Four thousand naira is her gross profit, before other expenses. If she also paid five hundred naira for transport, three thousand five hundred remains.',
    choices: [OK, { id: 'ask:what is net profit', label: 'So what is net profit?' }] },
  { kind: 'explain', id: 'not-net', scene: 'transport',
    say: 'Rent, levies and her own time are not counted yet, so three thousand five hundred is not her full net profit. Ready to try one on your own?',
    choices: [{ id: 'next', label: "Yes, I'm ready" }, { id: 'back', label: 'Go back one step' }] },
  { kind: 'board', id: 'p-tag', scene: 'practice-tomatoes', practice: true,
    say: 'Emeka sells tomatoes. On the board, circle the price he SELLS one basket for.',
    checkStroke: (s) => {
      const c = center(bbox(s.points));
      if (inside(c, SELL_TAG)) return { ok: true, say: 'Right. That is his selling price for one basket.' };
      if (inside(c, PAID_TAG)) return { ok: false, say: 'That tag is what he PAID for one basket. Which one is the price he sells at?' };
      return { ok: false, say: 'Circle one of the two price tags at the bottom of the board.' };
    } },
  { kind: 'input', id: 'p-revenue', scene: 'practice-tomatoes', row: 1, col: 'revenue', practice: true,
    say: 'He sold eight baskets. His row in the book is filled in. What is his revenue?',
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
    say: 'You recorded a sale and worked out revenue, total cost and gross profit by yourself. You can save your book as a CSV file and open it in a spreadsheet.',
    choices: [{ id: 'next', label: 'Finish' }] },
];

function practiceCheck(expected: number, unit: number, what: 'revenue' | 'cost'): (raw: string) => Feedback {
  return (raw) => {
    const n = num(raw);
    if (n == null) return { ok: false, say: 'Type only the number.', scene: 'hint-generic' };
    if (sameAmount(n, expected)) return { ok: true, say: 'Correct!' };
    if (sameAmount(n, unit)) return { ok: false, say: 'That is for only one basket. Remember the quantity.', scene: 'hint-forgot-multiply' };
    return { ok: false, say: what === 'revenue' ? 'Multiply quantity by unit selling price.' : 'Multiply quantity by unit cost.', scene: 'hint-generic' };
  };
}

/* ---------- conversation state machine ---------- */
export interface Msg { from: 'tutor' | 'learner'; text: string; kind?: 'hint' | 'ok' | 'answer' | 'ai'; via?: string; pending?: boolean }
export interface LessonState {
  index: number;
  attempts: Record<string, number>;
  feedback: Feedback | null;
  finished: boolean;
  log: Msg[];
  /** Increments whenever the tutor says something new (drives narration). */
  turn: number;
}
export type LessonEvent =
  | { type: 'CHOOSE'; id: string; label?: string }
  | { type: 'BACK' } | { type: 'RESTART' }
  | { type: 'SUBMIT'; raw: string }
  | { type: 'DRAW'; stroke: Stroke }
  | { type: 'QUIZ'; option: string; label?: string }
  | { type: 'ASK'; text: string; note?: string }
  | { type: 'AI_START'; text: string }
  | { type: 'AI_SENTENCE'; text: string }
  | { type: 'AI_END'; via: string }
  | { type: 'AI_FAIL'; text: string; reason: string };

export const initialLesson: LessonState = { index: 0, attempts: {}, feedback: null, finished: false, log: [{ from: 'tutor', text: LESSON[0].say }], turn: 0 };

const tutor = (s: LessonState, text: string, kind?: Msg['kind']): LessonState => ({ ...s, log: [...s.log, { from: 'tutor', text, kind }], turn: s.turn + 1 });
const learner = (s: LessonState, text: string): LessonState => ({ ...s, log: [...s.log, { from: 'learner', text }] });
function lastPendingAi(s: LessonState) {
  for (let i = s.log.length - 1; i >= 0; i--) if (s.log[i].kind === 'ai' && s.log[i].pending) return i;
  return -1;
}
function enter(s: LessonState, index: number): LessonState {
  return tutor({ ...s, index, feedback: null }, LESSON[index].say);
}
function graded(s: LessonState, step: Step, fb: Feedback): LessonState {
  const attempts = { ...s.attempts, [step.id]: (s.attempts[step.id] ?? 0) + 1 };
  let n = tutor({ ...s, attempts, feedback: fb }, fb.say, fb.ok ? 'ok' : 'hint');
  if (!fb.ok) return n;
  if (s.index >= LESSON.length - 1) return { ...n, finished: true };
  n = enter(n, s.index + 1);
  return { ...n, feedback: fb };
}

export function lessonReducer(s: LessonState, e: LessonEvent): LessonState {
  const step = LESSON[s.index];
  switch (e.type) {
    case 'RESTART': return initialLesson;
    case 'BACK': return s.index === 0 ? s : enter(s, s.index - 1);
    case 'ASK': {
      const q = e.text.trim(); if (!q) return s;
      return tutor(learner(s, q), answerQuestion(q, step.id), 'answer');
    }
    case 'AI_START': {
      const q = e.text.trim(); if (!q) return s;
      return { ...learner(s, q), log: [...learner(s, q).log, { from: 'tutor', text: '', kind: 'ai', pending: true }] };
    }
    case 'AI_SENTENCE': {
      const i = lastPendingAi(s); if (i < 0) return s;
      const log = s.log.slice(); log[i] = { ...log[i], text: (log[i].text ? log[i].text + ' ' : '') + e.text };
      return { ...s, log };
    }
    case 'AI_END': {
      const i = lastPendingAi(s); if (i < 0) return s;
      const log = s.log.slice(); log[i] = { ...log[i], pending: false, via: e.via };
      if (!log[i].text) log.splice(i, 1);
      return { ...s, log };
    }
    case 'AI_FAIL': {
      // Drop the unfinished AI bubble only if it is empty; then give the scripted answer, clearly labelled.
      const i = lastPendingAi(s);
      let log = s.log.slice();
      if (i >= 0) { if (log[i].text) log[i] = { ...log[i], pending: false, via: 'AI (stopped)' }; else log.splice(i, 1); }
      const base = { ...s, log };
      if (i >= 0 && s.log[i].text) return base;
      return tutor(base, answerQuestion(e.text, step.id), 'answer');
    }
    case 'CHOOSE': {
      if (e.id === 'back') return lessonReducer(learner(s, e.label ?? 'Go back'), { type: 'BACK' });
      if (e.id.startsWith('ask:')) return tutor(learner(s, e.label ?? e.id.slice(4)), answerQuestion(e.id.slice(4), step.id), 'answer');
      if (e.id !== 'next' || step.kind !== 'explain') return s;
      const said = learner(s, e.label ?? 'Okay');
      if (s.index >= LESSON.length - 1) return { ...said, finished: true };
      return enter(said, s.index + 1);
    }
    case 'SUBMIT': {
      if (step.kind !== 'input') return s;
      return graded(learner(s, e.raw.trim() || '(empty)'), step, step.check(e.raw));
    }
    case 'QUIZ': {
      if (step.kind !== 'quiz') return s;
      const opt = step.options.find((o) => o.id === e.option);
      if (!opt) return s;
      const fb: Feedback = e.option === step.answer ? { ok: true, say: 'Yes! Five yams, two thousand naira each: we multiply.' } : { ok: false, say: step.wrong[e.option] ?? 'Not quite. Try another one.', scene: 'hint-forgot-multiply' };
      return graded(learner(s, e.label ?? opt.label), step, fb);
    }
    case 'DRAW': {
      if (step.kind !== 'board' || e.stroke.by !== 'learner' || e.stroke.tool === 'eraser' || e.stroke.points.length < 3) return s;
      return graded(s, step, step.checkStroke(e.stroke));
    }
  }
}

export const fmt = formatNaira;
