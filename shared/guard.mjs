// Safety layer between the AI model and the learner. Plain JS so the server and tests share it.
// The model only ever produces short spoken sentences plus at most one whitelisted lesson action.

/** Answers for each input/board step, in lesson order. Used to block answer leakage. */
export const STEP_ANSWERS = [
  ['intro', []], ['story', []], ['circle-one', []], ['separate', []],
  ['item', []], ['qty', [5]], ['cost', [1200]], ['price', [2000]],
  ['revenue-explain', []], ['revenue', [10000]], ['total-cost', [6000]], ['profit', [4000]],
  ['transport', []], ['not-net', []], ['p-tag', []],
  ['p-revenue', [40000]], ['p-cost', [28000]], ['p-profit', [12000]], ['done', []],
];
/** Facts the learner has already been told on screen; safe to repeat. */
const GIVEN = { qty: [5], cost: [1200], price: [2000], 'p-revenue': [8, 3500, 5000] };

/** Numbers the model must not say at this step: answers for this step and every later step. */
export function forbiddenAt(stepId) {
  const i = STEP_ANSWERS.findIndex(([id]) => id === stepId);
  if (i < 0) return STEP_ANSWERS.flatMap(([, a]) => a).filter((n) => n >= 1000);
  const told = new Set(Object.entries(GIVEN).filter(([id]) => STEP_ANSWERS.findIndex(([s]) => s === id) <= i || id === 'qty' || id === 'cost' || id === 'price').flatMap(([, v]) => v));
  // 5, 1200 and 2000 are given in the story itself; only the derived results are secrets.
  return [...new Set(STEP_ANSWERS.slice(i).flatMap(([, a]) => a))].filter((n) => !told.has(n) && n >= 100);
}

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/** Extract numbers written as digits ("₦10,000", "10 000", "10k") or simple words ("ten thousand", "twenty-eight thousand", "three thousand five hundred"). */
export function numbersIn(text) {
  const out = [];
  const t = text.toLowerCase();
  for (const m of t.matchAll(/(\d[\d,\s]*\d|\d)(\.\d+)?\s*(k\b)?/g)) {
    const n = Number(m[1].replace(/[,\s]/g, '') + (m[2] || ''));
    if (Number.isFinite(n)) out.push(m[3] ? n * 1000 : n);
  }
  const toks = t.replace(/-/g, ' ').split(/[^a-z]+/);
  let cur = 0, total = 0, any = false;
  const flush = () => { if (any) out.push(total + cur); cur = 0; total = 0; any = false; };
  for (const w of toks) {
    if (w in WORDS) { cur += WORDS[w]; any = true; }
    else if (w === 'hundred' && any) cur *= 100;
    else if (w === 'thousand' && any) { total += cur * 1000; cur = 0; }
    else if (w === 'and' && any) continue;
    else flush();
  }
  flush();
  return out;
}

const JARGON = /\b(debit|credit|double[- ]entry|journal entr|accru|cogs|ebitda|amorti[sz]|liabilit|equity|balance sheet|general ledger)\w*/i;
const UNSAFE = /(https?:\/\/|<script|```|\bsudo\b|\brm -rf\b|\bclick (?:on )?the start menu\b)/i;

/** Validate one sentence. Returns { ok, reason }. */
export function checkSentence(sentence, stepId) {
  const forbidden = forbiddenAt(stepId);
  const leaked = numbersIn(sentence).find((n) => forbidden.includes(n));
  if (leaked != null) return { ok: false, reason: 'answer' };
  if (JARGON.test(sentence)) return { ok: false, reason: 'jargon' };
  if (UNSAFE.test(sentence)) return { ok: false, reason: 'unsafe' };
  if (sentence.length > 260) return { ok: false, reason: 'too-long' };
  return { ok: true };
}

/** The only lesson actions the model may request. Anything else is dropped. */
export const ACTIONS = ['none', 'show_me', 'highlight_target', 'repeat_step'];
export function parseAction(line) {
  const m = /^\s*ACTION:\s*([a-z_]+)\s*$/i.exec(line || '');
  if (!m) return null;
  const a = m[1].toLowerCase();
  return ACTIONS.includes(a) ? a : 'none';
}

/** Split streamed text into complete sentences; returns [sentences, remainder]. */
export function takeSentences(buf) {
  const out = [];
  const re = /[^.!?\n]+(?:[.!?]+["')\]]?|\n)/g;
  let m, last = 0;
  while ((m = re.exec(buf))) {
    // Do not split inside numbers like 2.5 or "₦1.2k".
    if (/\d$/.test(m[0].trim().slice(0, -1)) && /^\d/.test(buf.slice(re.lastIndex))) continue;
    const s = buf.slice(last, re.lastIndex).trim();
    last = re.lastIndex;
    if (s) out.push(s);
  }
  return [out, buf.slice(last)];
}

export const BLOCKED_REPLACEMENT = {
  answer: 'I will not give you that number. Try working it out, and I will check it for you.',
  jargon: '',
  unsafe: '',
  'too-long': '',
};

export function systemPrompt({ stepId, stepSay, recentLog }) {
  return [
    'You are Sabi, a warm, patient tutor for Nigerian adults who may read slowly and are new to computers.',
    'You help with ONE lesson: keeping a simple sales book (item, quantity, unit cost, unit selling price, revenue, total cost, gross profit).',
    'Rules you must follow:',
    '- Reply in at most 3 short, plain sentences, about 12 words each. Simple everyday English a market trader uses. Light Nigerian warmth is fine; do not mock or stereotype.',
    '- NEVER give the result of any calculation the learner is meant to do. Do not say any total, revenue, cost total or profit amount. Instead ask a guiding question or say what to multiply or subtract.',
    '- Never use accounting jargon: no debit, credit, ledger entries, journal, double-entry, COGS, liabilities, equity.',
    '- Do not mention apps, websites, links, or computer commands. Sabi never clicks or types for the learner.',
    '- If the question is not about this lesson, say kindly that you can only help with the sales book for now.',
    '- If you are unsure, say so. Do not invent prices.',
    '- After your sentences you MAY add one final line exactly like: ACTION: show_me  (or highlight_target, repeat_step, none). Use show_me to replay the picture, highlight_target to point at the box the learner should fill, repeat_step to repeat the current instruction.',
    '',
    'Lesson facts: Mama Ngozi sold 5 yams. She paid ₦1,200 for each yam and sold each for ₦2,000. Later, practice: Emeka sold 8 baskets of tomatoes, paid ₦3,500 per basket, sold each for ₦5,000.',
    `Current step (${stepId}): the learner was just told: "${stepSay}"`,
    recentLog ? `Recent conversation:\n${recentLog}` : '',
  ].join('\n');
}
