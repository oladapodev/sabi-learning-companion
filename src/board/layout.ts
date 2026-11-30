/** Layout helper: semantic ops → positioned board objects. The AI never sends pixels. */
import type { BoardObject, Rect, Tone, Kind, QuizOption } from './types';
import { overlaps, union, hashSeed } from './types';
import { WORLD, cellRect } from './world';
import type { ColumnKey } from '../lib/ledger';

export type Op =
  | { op: 'note' | 'text'; text: string; near?: string; tone?: Tone }
  | { op: 'box' | 'ellipse'; around: string; label?: string; tone?: Tone }
  | { op: 'circle'; target: string; label?: string; tone?: Tone }
  | { op: 'underline'; target: string; tone?: Tone }
  | { op: 'arrow'; from: string; to: string; label?: string; tone?: Tone }
  | { op: 'check' | 'cross'; target: string }
  | { op: 'badge'; n: number; near?: string }
  | { op: 'quiz'; id?: string; question: string; options: QuizOption[]; near?: string; correct?: string }
  | { op: 'focus'; target: string }
  | { op: 'clear'; what: 'hints' | 'sabi-marks' };

export interface LayoutCtx {
  objects: BoardObject[];
  /** Resolves 'current' (the learner's target right now). */
  current?: Rect | null;
  /** Visible world rect; new objects prefer to land inside it. */
  view?: Rect | null;
  now?: number;
  /** Marks the new objects as hints (removed on the next step). */
  transient?: boolean;
  idPrefix?: string;
}
export interface LayoutResult { add: BoardObject[]; remove: string[]; focus: Rect | null; anchors: Rect[] }

export const HAND_FONT = 22;
const CHAR_W = 0.5; // Kalam average advance, in em
const LINE_H = 1.3;

/** Greedy word wrap for the handwriting font. Never breaks inside a word unless the word alone is too long. */
export function wrapText(text: string, maxWidth: number, fontSize = HAND_FONT): string[] {
  const maxChars = Math.max(6, Math.floor(maxWidth / (fontSize * CHAR_W)));
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (let w of words) {
    while (w.length > maxChars) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, maxChars - 1) + '-'); w = w.slice(maxChars - 1); }
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}
export const textWidth = (s: string, fontSize = HAND_FONT) => Math.ceil(s.length * fontSize * CHAR_W);

export function resolveTarget(t: string | undefined, ctx: LayoutCtx): Rect | null {
  if (!t) return null;
  if (t === 'current') return ctx.current ?? null;
  const m = /^book\.r(\d)\.(\w+)$/.exec(t);
  if (m) return cellRect(Number(m[1]), m[2] as ColumnKey);
  const o = ctx.objects.find((x) => x.id === t);
  if (o) return { x: o.x, y: o.y, w: o.w, h: o.h };
  // group name (e.g. 'market'): union of its members
  const g = ctx.objects.filter((x) => x.group === t);
  return g.length ? union(g) : null;
}

const inflate = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const inside = (r: Rect, b: Rect) => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;
const clampInto = (r: Rect, b: Rect): Rect => ({ ...r, x: Math.min(Math.max(r.x, b.x), b.x + b.w - r.w), y: Math.min(Math.max(r.y, b.y), b.y + b.h - r.h) });

/** Find free space for a w×h box near `anchor`; prefers the visible view, never leaves the world. */
export function placeNear(w: number, h: number, anchor: Rect | null, taken: Rect[], ctx: LayoutCtx, gap = 24): Rect {
  const bounds = ctx.view && ctx.view.w >= w + 2 * gap && ctx.view.h >= h + 2 * gap ? inflate(ctx.view, -gap) : WORLD;
  const a = anchor ?? (ctx.view ? { x: ctx.view.x + ctx.view.w / 2 - w / 2, y: ctx.view.y + ctx.view.h / 2 - h / 2, w, h } : { x: WORLD.x + 40, y: WORLD.y + 40, w, h });
  const cands: Rect[] = anchor ? [
    { x: a.x + a.w + gap, y: a.y + a.h / 2 - h / 2, w, h },          // right
    { x: a.x + a.w / 2 - w / 2, y: a.y + a.h + gap, w, h },          // below
    { x: a.x - gap - w, y: a.y + a.h / 2 - h / 2, w, h },            // left
    { x: a.x + a.w / 2 - w / 2, y: a.y - gap - h, w, h },            // above
    { x: a.x + a.w + gap, y: a.y + a.h + gap, w, h },
    { x: a.x - gap - w, y: a.y + a.h + gap, w, h },
    { x: a.x + a.w + gap, y: a.y - gap - h, w, h },
    { x: a.x - gap - w, y: a.y - gap - h, w, h },
  ] : [a];
  // widen the search in rings if every neighbour is busy
  for (let ring = 1; ring <= 6; ring++) {
    const d = ring * (Math.max(w, h) / 2 + gap);
    for (const ang of [0, 90, 180, 270, 45, 135, 225, 315]) {
      const rad = (ang * Math.PI) / 180;
      cands.push({ x: a.x + a.w / 2 - w / 2 + Math.cos(rad) * (a.w / 2 + w / 2 + d), y: a.y + a.h / 2 - h / 2 + Math.sin(rad) * (a.h / 2 + h / 2 + d), w, h });
    }
  }
  const free = (r: Rect) => !taken.some((t) => overlaps(r, t, gap / 2));
  for (const pass of [bounds, WORLD]) {
    for (const c of cands) if (inside(c, pass) && free(c)) return c;
  }
  for (const c of cands) { const k = clampInto(c, bounds); if (free(k)) return k; }
  return clampInto(cands[0], bounds);
}

let SEQ = 0;
const DRAW_MS: Partial<Record<Kind, number>> = { note: 650, text: 450, box: 550, ellipse: 600, circle: 520, underline: 380, arrow: 520, check: 360, cross: 360, badge: 380, quiz: 700, tag: 500 };

/** Turn validated semantic ops into objects. Pure apart from the id counter. */
export function layoutOps(ops: Op[], ctx: LayoutCtx): LayoutResult {
  const now = ctx.now ?? Date.now();
  const add: BoardObject[] = [];
  const remove: string[] = [];
  const anchors: Rect[] = [];
  let focus: Rect | null = null;
  const taken = () => [...ctx.objects.filter((o) => !remove.includes(o.id) && o.kind !== 'freehand'), ...add].map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }));
  const mk = (kind: Kind, r: Rect, extra: Partial<BoardObject> = {}): BoardObject => {
    const id = `${ctx.idPrefix ?? 's'}-${kind}-${++SEQ}`;
    return { id, kind, ...r, author: 'sabi', createdAt: now, seed: hashSeed(id), drawMs: DRAW_MS[kind] ?? 500, locked: true, transient: ctx.transient, ...extra };
  };
  for (const op of ops) {
    switch (op.op) {
      case 'clear': {
        for (const o of ctx.objects) if (o.author === 'sabi' && (op.what === 'sabi-marks' ? ['circle', 'underline', 'check', 'cross', 'arrow'].includes(o.kind) || o.transient : o.transient)) remove.push(o.id);
        break;
      }
      case 'focus': { const r = resolveTarget(op.target, ctx); if (r) focus = r; break; }
      case 'note': case 'text': {
        const fs = op.op === 'note' ? HAND_FONT : HAND_FONT + 2;
        const lines = wrapText(op.text, 250, fs);
        const w = Math.max(120, Math.min(290, Math.max(...lines.map((l) => textWidth(l, fs))) + (op.op === 'note' ? 40 : 8)));
        const h = Math.ceil(lines.length * fs * LINE_H) + (op.op === 'note' ? 32 : 8);
        const anchor = resolveTarget(op.near, ctx);
        const r = placeNear(w, h, anchor, taken(), ctx);
        add.push(mk(op.op, r, { text: op.text, lines, fontSize: fs, tone: op.tone ?? (op.op === 'note' ? 'amber' : 'ink') }));
        if (anchor) anchors.push(anchor);
        break;
      }
      case 'box': case 'ellipse': case 'circle': {
        const t = resolveTarget(op.op === 'circle' ? op.target : op.around, ctx);
        if (!t) break;
        const r = inflate(t, op.op === 'box' ? 8 : 12);
        const kind: Kind = op.op === 'box' ? 'box' : op.op === 'ellipse' ? 'ellipse' : 'circle';
        const o = mk(kind, r, { tone: op.tone ?? (op.op === 'circle' ? 'red' : 'ink') });
        add.push(o); anchors.push(t);
        if (op.label) {
          const lines = wrapText(op.label, 200, 20);
          const lw = Math.max(...lines.map((l) => textWidth(l, 20))) + 8, lh = Math.ceil(lines.length * 20 * LINE_H) + 4;
          add.push(mk('text', placeNear(lw, lh, r, taken(), ctx, 8), { text: op.label, lines, fontSize: 20, tone: op.tone ?? 'red' }));
        }
        break;
      }
      case 'underline': {
        const t = resolveTarget(op.target, ctx); if (!t) break;
        add.push(mk('underline', { x: t.x + 4, y: t.y + t.h - 4, w: t.w - 8, h: 10 }, { tone: op.tone ?? 'red' })); anchors.push(t);
        break;
      }
      case 'check': case 'cross': {
        const t = resolveTarget(op.target, ctx); if (!t) break;
        add.push(mk(op.op, { x: t.x + t.w - 22, y: t.y - 16, w: 34, h: 34 }, { tone: op.op === 'check' ? 'primary' : 'red' })); anchors.push(t);
        break;
      }
      case 'badge': {
        const t = resolveTarget(op.near, ctx);
        const r = t ? { x: t.x - 18, y: t.y - 18, w: 36, h: 36 } : placeNear(36, 36, null, taken(), ctx);
        add.push(mk('badge', r, { n: op.n, tone: 'primary' }));
        break;
      }
      case 'arrow': {
        const a = resolveTarget(op.from, ctx), b = resolveTarget(op.to, ctx);
        if (!a || !b) break;
        const [p, q] = edgePoints(a, b);
        const r = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]) || 1, h: Math.abs(q[1] - p[1]) || 1 };
        add.push(mk('arrow', r, { points: [p, q], tone: op.tone ?? 'ink', text: op.label }));
        anchors.push(a, b);
        break;
      }
      case 'quiz': {
        const qLines = wrapText(op.question, 300, 22);
        const w = 360, h = 28 + Math.ceil(qLines.length * 22 * LINE_H) + 16 + op.options.length * 52;
        const r = placeNear(w, h, resolveTarget(op.near, ctx), taken(), ctx);
        focus = r;
        add.push(mk('quiz', r, { text: op.question, lines: qLines, options: op.options, correct: op.correct, tone: 'blue', locked: true, transient: false, id: op.id ? `quiz-${op.id}` : undefined } as Partial<BoardObject>));
        // keep the generated id when op.id is missing
        if (!op.id) { const last = add[add.length - 1]; last.id = `${ctx.idPrefix ?? 's'}-quiz-${SEQ}`; }
        break;
      }
    }
  }
  return { add, remove, focus, anchors };
}

/** Points on the facing edges of two rects (arrow from a to b). */
export function edgePoints(a: Rect, b: Rect): [[number, number], [number, number]] {
  const ca: [number, number] = [a.x + a.w / 2, a.y + a.h / 2], cb: [number, number] = [b.x + b.w / 2, b.y + b.h / 2];
  const clip = (r: Rect, from: [number, number], to: [number, number]): [number, number] => {
    const dx = to[0] - from[0], dy = to[1] - from[1];
    const tx = dx ? (r.w / 2 + 6) / Math.abs(dx) : Infinity, ty = dy ? (r.h / 2 + 6) / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty, 1);
    return [from[0] + dx * t, from[1] + dy * t];
  };
  return [clip(a, ca, cb), clip(b, cb, ca)];
}
