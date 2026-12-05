// Semantic board ops: the model (or the lesson script) describes WHAT to draw, never pixels.
// The layout helper (src/board/layout.ts) turns these into positioned objects.
// Shared by server and client so both validate the same way.
import { checkSentence } from './guard.mjs';

export const MAX_OPS_PER_BEAT = 6;
const TONES = ['ink', 'primary', 'red', 'amber', 'blue', 'brown', 'muted'];
const TARGET = /^(current|title|[a-z][a-z0-9-]{0,30}|book\.r[0-9]\.(item|quantity|unitCost|unitPrice|revenue|totalCost|profit))$/;

/** op name → allowed fields and their validators */
const SPEC = {
  note: { text: 'text', near: 'target', tone: 'tone' },
  text: { text: 'text', near: 'target', tone: 'tone' },
  box: { around: 'target', label: 'text', tone: 'tone' },
  ellipse: { around: 'target', label: 'text', tone: 'tone' },
  circle: { target: 'target', label: 'text', tone: 'tone' },
  underline: { target: 'target', tone: 'tone' },
  arrow: { from: 'target', to: 'target', label: 'text', tone: 'tone' },
  check: { target: 'target' },
  cross: { target: 'target' },
  badge: { n: 'n', near: 'target' },
  quiz: { id: 'id', question: 'text', options: 'options', near: 'target' },
  focus: { target: 'target' },
  clear: { what: 'clear' },
};
const REQUIRED = { note: ['text'], text: ['text'], box: ['around'], ellipse: ['around'], circle: ['target'], underline: ['target'], arrow: ['from', 'to'], check: ['target'], cross: ['target'], badge: ['n'], quiz: ['question', 'options'], focus: ['target'], clear: ['what'] };

function cleanText(v, stepId, why) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!t) return null;
  if (stepId !== undefined) {
    const r = checkSentence(t, stepId);
    if (!r.ok) { why.push(`blocked text (${r.reason})`); return null; }
  }
  return t;
}

/**
 * Validate a list of semantic ops. Unknown ops and unknown fields are dropped, text is checked by the
 * answer guard (when `stepId` is given: model output), and at most `max` ops survive.
 * Returns { ops, dropped: string[] }.
 */
export function validateOps(input, { stepId, max = MAX_OPS_PER_BEAT } = {}) {
  const dropped = [];
  const out = [];
  if (!Array.isArray(input)) return { ops: out, dropped: input == null ? [] : ['not a list'] };
  for (const raw of input) {
    if (out.length >= max) { dropped.push('over the op limit'); continue; }
    if (!raw || typeof raw !== 'object' || !Object.hasOwn(SPEC, raw.op)) { dropped.push(`unknown op ${raw && raw.op}`); continue; }
    const spec = SPEC[raw.op];
    const op = { op: raw.op };
    let bad = false;
    for (const [k, kind] of Object.entries(spec)) {
      if (raw[k] === undefined) continue;
      const v = raw[k];
      if (kind === 'text') { const t = cleanText(v, stepId, dropped); if (t == null) { bad = true; break; } op[k] = t; }
      else if (kind === 'target') { if (typeof v === 'string' && TARGET.test(v)) op[k] = v; else { dropped.push(`bad target ${String(v).slice(0, 20)}`); bad = true; break; } }
      else if (kind === 'tone') { if (TONES.includes(v)) op[k] = v; }
      else if (kind === 'n') { const n = Number(v); if (Number.isInteger(n) && n >= 1 && n <= 20) op[k] = n; else { bad = true; break; } }
      else if (kind === 'id') { if (typeof v === 'string' && /^[a-z0-9-]{1,30}$/.test(v)) op[k] = v; }
      else if (kind === 'clear') { if (v === 'hints' || v === 'sabi-marks') op[k] = v; else { bad = true; break; } }
      else if (kind === 'options') {
        if (!Array.isArray(v) || v.length < 2 || v.length > 4) { bad = true; break; }
        const opts = [];
        for (const o of v) {
          const label = cleanText(typeof o === 'string' ? o : o && o.label, stepId, dropped);
          if (label == null) { bad = true; break; }
          const id = typeof o === 'object' && o && typeof o.id === 'string' && /^[a-z0-9-]{1,20}$/.test(o.id) ? o.id : `o${opts.length + 1}`;
          opts.push({ id, label: label.slice(0, 60) });
        }
        if (bad) break;
        op[k] = opts;
      }
    }
    const extra = Object.keys(raw).filter((k) => k !== 'op' && !(k in spec));
    if (extra.length) dropped.push(`dropped fields ${extra.join(',')}`);
    if (bad) { dropped.push(`invalid ${raw.op}`); continue; }
    if (REQUIRED[raw.op].some((k) => op[k] === undefined)) { dropped.push(`incomplete ${raw.op}`); continue; }
    out.push(op);
  }
  return { ops: out, dropped };
}

/** Map the model's whitelisted ACTION to semantic ops (the model never sends geometry). */
export function actionToOps(action) {
  if (action === 'highlight_target') return [{ op: 'circle', target: 'current', tone: 'blue' }, { op: 'focus', target: 'current' }];
  if (action === 'show_me') return [{ op: 'focus', target: 'current' }];
  return [];
}
