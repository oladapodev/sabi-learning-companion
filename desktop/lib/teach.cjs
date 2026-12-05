// Teach me (APP_CONTRACT.md Version 4). Pure and Electron-free, tested in desktop/tests/teach.test.cjs.
//
// The owner, 3 Dec 2026: "I said teach, not just go off and do stuff." They typed "teach me how ot use librea office
// calc to do some calcuation" in Do it for me, and Sabi typed formulas into the sheet itself. Now the WORDS decide:
// a task that asks to be taught is a lesson, whatever mode is selected, and in a lesson Sabi never clicks or types
// in the app (the engine refuses it in code, whatever the planner says).
const { norm, distance } = require('./apps.cjs');

// words that ask for a lesson, and the slips people make typing them
const CUES = ['teach', 'teaching', 'learn', 'learning', 'explain', 'show', 'how', 'lecture', 'tutor', 'tutorial', 'guide', 'walk'];
const sameLetters = (a, b) => a.length === b.length && [...a].sort().join('') === [...b].sort().join('');
/** "teahc" -> "teach", "lern" -> "learn", "hwo" -> "how". Only words that start with the same letter. */
function fixCue(w) {
  if (CUES.includes(w)) return w;
  for (const c of CUES) {
    if (w[0] !== c[0] || Math.abs(w.length - c.length) > 1 || c.length < 3) continue;
    if (sameLetters(w, c) || (c.length >= 5 && distance(w, c) <= 1)) return c;
  }
  return w;
}

const NOT_A_LESSON = /\b(do it for me|just do it|you do it|do it yourself|dont teach|don t teach|do not teach|no need to teach|without teaching|no lesson)\b/;
const LESSON = [
  /\bteach(ing)?\b/,                                            // "teach me how to use Calc"
  /\b(learn|learning)\b/,                                       // "I want to learn Excel"
  /\bexplain\b/,                                                // "explain the parts of Calc"
  /\bshow (me|us) how\b/,                                       // "show me how to make a folder" (not "show me my files")
  /\bhow (do|can|should|would|will|did) (i|we|you|one)\b/,      // "how do I add two numbers"
  /\bhow (to|i can|we can)\b/,                                  // "how to use Word"
  /\b(lecture|tutor|tutorial)\b/,
  /\b(walk|guide) (me|us) through\b/, /\bguide me\b/,
  /\bwhat (is|are) (this|that|these|those|it|they) for\b/,     // "what is this for"
  /\bwhat (does|do) (this|that|these|it|they) do\b/,
];

/** Does the person ask to be taught? (decided in code, not by the planner) */
function wantsLesson(text) {
  const t = norm(text).trim();
  if (!t) return false;
  const words = t.split(' ');
  // a slip is only read as a cue where the cue makes sense: "tech me" is "teach me", "tech news" is not
  const fixed = words.map((w, i) => {
    const f = fixCue(w);
    if (f === w || f !== 'teach') return f;
    return /^(me|us|him|her|them|my|how|you)$/.test(words[i + 1] || '') ? f : w;
  }).join(' ');
  if (NOT_A_LESSON.test(fixed)) return false;
  return LESSON.some((re) => re.test(fixed));
}

/** The action kinds that touch the app. In a lesson every one of them is refused, in code. */
const HANDS = new Set(['click', 'type', 'key', 'scroll', 'drag', 'double', 'press', 'set_text', 'focus']);
const refusedInLesson = (kind) => HANDS.has(String(kind || ''));

const union = (rects) => {
  const rs = (rects || []).filter((r) => r && r.w > 0 && r.h > 0);
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};

/**
 * The tour in the order a teacher walks the screen: top to bottom, and left to right on the same row. Parts Sabi
 * could not place keep their place in the planner's order (between the others).
 */
function orderParts(parts, { band = 14 } = {}) {
  const placed = parts.map((p, i) => ({ p, i })).filter((x) => x.p.rect);
  const sorted = [...placed].sort((a, b) => {
    const ay = a.p.rect.y, by = b.p.rect.y;
    if (Math.abs(ay - by) > band) return ay - by;
    return a.p.rect.x - b.p.rect.x || a.i - b.i;
  });
  const out = parts.slice();
  placed.forEach((slot, k) => { out[slot.i] = sorted[k].p; });
  return out;
}

const CELL_RE = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/;
/** "b3" -> "B3"; null when it is not one cell's address. */
const cellAddress = (s) => { const m = CELL_RE.exec(String(s || '').trim().toUpperCase()); return m ? `${m[1]}${m[2]}` : null; };

/** The cell with the cursor in a spreadsheet list: the Name Box's value, else the selected cell. */
function activeCell(snap) {
  const els = snap?.elements || [];
  const box = els.find((e) => e.name === 'Name Box' && e.role === 'textbox') || els.find((e) => e.role === 'textbox' && e.in === 'toolbar' && cellAddress(e.value));
  if (box && cellAddress(box.value)) return cellAddress(box.value);
  const sel = els.find((e) => e.role === 'cell' && e.selected && cellAddress(e.name));
  return sel ? cellAddress(sel.name) : null;
}

const numberish = (v) => { const n = Number(String(v ?? '').replace(/[\s,]/g, '').replace(/^−/, '-')); return Number.isFinite(n) ? n : null; };
/** Does a cell's text show what the step expects? Numbers compare as numbers ("12" = "12.0"). */
function sameValue(shown, want) {
  const a = String(shown ?? '').trim(), b = String(want ?? '').trim();
  if (!a) return false;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const x = numberish(a), y = numberish(b);
  return x != null && y != null && Math.abs(x - y) < 1e-9;
}

/**
 * Practice: what the person did, against what the step expects. `now` = { active, cell: { address, value } | null,
 * changed: boolean, how }. Returns { done: true } | { wrong: 'one kind sentence' } | null (nothing yet).
 */
function judgePractice(step, before, now) {
  const e = step?.expect;
  if (!e || !now) return null;
  if (e.active) {
    if (now.active === e.active) return { done: true, how: `the cursor is in ${e.active}` };
    if (now.active && now.active !== before?.active) return { wrong: `You clicked ${now.active}. That is a different cell. Click ${e.active}${step.whereWords ? `: ${step.whereWords}` : ''}.` };
    return null;
  }
  if (e.cell) {
    const shown = now.cell?.address === e.cell.address ? now.cell.value : null;
    if (sameValue(shown, e.cell.value)) return { done: true, how: `${e.cell.address} shows ${shown}` };
    const was = before?.cell?.address === e.cell.address ? before.cell.value : null;
    if (shown && shown !== was) return { wrong: `${e.cell.address} shows ${shown}, not ${e.cell.value}. Click ${e.cell.address}, type it again, and press Enter.` };
    if (now.active && before?.active && now.active !== before.active && now.active !== e.cell.address && !shown) return { wrong: `The cursor moved to ${now.active}, but ${e.cell.address} is still empty. Click ${e.cell.address}, type, then press Enter.` };
    return null;
  }
  if (now.expected) return { done: true, how: now.expected };
  return null;
}

/** Task.lesson as the interface sees it (APP_CONTRACT.md v4). */
function lessonPublic(l) {
  if (!l) return null;
  return {
    title: l.title, phase: l.phase, at: l.at, say: l.say || '', picking: !!l.picking,
    parts: l.parts.map((p, i) => ({ n: i + 1, kind: p.kind, name: p.name, status: p.status })),
  };
}
/** What history keeps of a lesson: the title and the parts it covered (no rectangles, no typed text). */
const lessonForHistory = (l) => (l ? { title: String(l.title || '').slice(0, 80), parts: l.parts.map((p) => ({ kind: p.kind, name: String(p.name || '').slice(0, 60), status: p.status })) } : null);

/** Words for a place inside a window, when Sabi cannot draw a ring ("at the top left"). */
function placeWords(rect, win) {
  if (!rect || !win || !(win.w > 0) || !(win.h > 0)) return '';
  const cx = (rect.x + rect.w / 2 - win.x) / win.w, cy = (rect.y + rect.h / 2 - win.y) / win.h;
  const row = cy < 0.25 ? 'top' : cy > 0.75 ? 'bottom' : 'middle';
  const col = cx < 0.33 ? 'left' : cx > 0.67 ? 'right' : 'middle';
  if (row === 'middle' && col === 'middle') return 'in the middle of the window';
  if (row === 'middle') return `on the ${col} of the window`;
  return `at the ${row}${col === 'middle' ? '' : ` ${col}`} of the window`;
}

module.exports = { wantsLesson, fixCue, refusedInLesson, union, orderParts, cellAddress, activeCell, sameValue, judgePractice, lessonPublic, lessonForHistory, placeWords, HANDS };
