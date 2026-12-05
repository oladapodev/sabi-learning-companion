/** Open board layout for a class. Pure: scene model in, positioned board objects out.
 *
 * No frames, no surfaces, no notes column. A class is scenes flowing down the open board with wide
 * gaps. A scene is a heading written straight on the canvas (one *key word* in the field colour) and a
 * few large flat blocks arranged by the scene's layout:
 *   flow     – side by side, wrapping into rows (model arrows are drawn between neighbours)
 *   steps    – the numbered points in one column with arrows between them, other things beside it
 *   compare  – two columns
 *   timeline – along one line with a dot under each thing
 * Narrow mode (phones) is always one column 460 units wide so a scene fills a 390 px screen.
 * Nothing overlaps; tests/class-layout.test.ts checks this on many random scenes. */
import type { ClassEdge, ClassNode, SceneLayout } from '../../shared/diagram.mjs';
import { VISUAL_KINDS, MAIN_KINDS } from '../../shared/diagram.mjs';
import { MOTION_ASSETS } from '../../shared/assets.mjs';
import { hashSeed, type Block, type BlockTone, type BoardObject, type FlatFill, type Rect, type TextRun } from './types';

export type LayoutMode = 'wide' | 'narrow';
export interface NoteModel { id: string; n: number; text: string; ref: string | null }
/** `after`: how many of the scene's nodes come before the check (later nodes, like the recap, are drawn under it). */
export interface CheckModel { id: string; question: string; options: string[]; answer: number; explain: string; picked: number | null; state: 'waiting' | 'answered' | 'skipped'; after?: number }
/** One scene. `heading` keeps the *key word* markup; `title` is plain text. `notes` are derived (written points). */
/** `shown`: for each diagram node, the ids of its tiles drawn so far (missing = all, as in a saved class). */
export interface ChapterModel { index: number; title: string; heading: string; layout: SceneLayout; origin: { x: number; y: number }; nodes: ClassNode[]; edges: ClassEdge[]; checks: CheckModel[]; notes: NoteModel[]; shown?: Record<string, string[]> }
export interface LaidBox { id: string; rect: Rect; parent: string | null; kind: string }
export interface ChapterLayout { rect: Rect; objects: BoardObject[]; boxes: LaidBox[] }

/* ---------------- geometry (world units) ---------------- */
export const FRAME_GAP = 200;
const M = { wide: { w: 1240, gx: 64, gxe: 128, gy: 72, head: 56, headLh: 64, gap: 44 }, narrow: { w: 460, gx: 40, gxe: 40, gy: 56, head: 34, headLh: 41, gap: 30 } };
export const frameWidth = (mode: LayoutMode) => M[mode].w;
export const pictureWidth = frameWidth;
const R = 24; // block radius

/* ---------------- text measuring (no DOM, so layout is testable) ---------------- */
function charW(c: string): number {
  if (c === ' ') return 0.28;
  if ('ilj.,:;\'!|`'.includes(c)) return 0.27;
  if ('ftrI1()[]{}"-/'.includes(c)) return 0.38;
  if ('mwMW@%'.includes(c)) return 0.88;
  if (/[A-Z]/.test(c)) return 0.69;
  if (/[0-9]/.test(c)) return 0.6;
  if (c.charCodeAt(0) > 0x2000) return 0.85;
  return 0.56;
}
/** Estimated rendered width. Errs wide. With `marks`, `*` is markup and has no width. */
export function textW(s: string, size: number, bold = false, marks = false): number {
  let w = 0; for (const c of s) if (!marks || c !== '*') w += charW(c);
  return w * size * (bold ? 1.06 : 1);
}
/** Word wrap; long words are split; the last allowed line gets an ellipsis if cut. With `marks`, *marked* words stay balanced per line. */
export function wrap(s: string, maxW: number, size: number, bold = false, maxLines = 6, marks = false): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = []; let cur = '';
  const fits = (t: string) => textW(t, size, bold, marks) <= maxW;
  for (let w of words) {
    while (w.length > 1 && !fits(w)) {
      let k = w.length - 1; while (k > 1 && !fits(w.slice(0, k) + '-')) k--;
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(w.slice(0, k) + '-'); w = w.slice(k);
    }
    const next = cur ? `${cur} ${w}` : w;
    if (fits(next)) cur = next; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  let out = lines.length ? lines : [''];
  if (out.length > maxLines) {
    out = out.slice(0, maxLines);
    let last = out[maxLines - 1];
    while (last && !fits(last + '…')) last = last.slice(0, -1);
    out[maxLines - 1] = last.trimEnd() + '…';
  }
  if (!marks) return out;
  // a marked phrase split over two lines is closed and reopened
  let open = false;
  return out.map((l) => { const t = (open ? '*' : '') + l; const odd = ((t.match(/\*/g) ?? []).length % 2) === 1; open = odd; return odd ? t + '*' : t; });
}
const fit1 = (s: string, maxW: number, size: number, bold = false) => wrap(s, maxW, size, bold, 1)[0];
const run = (lines: string[], x: number, y: number, size: number, lh: number, extra: Partial<TextRun> = {}): TextRun => ({ lines, x, y, size, lh, ...extra });
const runH = (r: TextRun) => r.lines.length * r.lh;
const widest = (r: TextRun, bold = false) => Math.max(0, ...r.lines.map((l) => textW(l, r.size, bold, r.marks)));

/* ---------------- blocks ---------------- */
interface Sized { id: string; w: number; h: number; block: Extract<Block, { type: 'node' }> }
interface Placed extends Sized { x: number; y: number; row: number; col: number }

/** Measure one node. `fixedW` forces the width (narrow layout and columns). */
function measureNode(n: ClassNode, mode: LayoutMode, fixedW: number | null, fieldTone: BlockTone): Sized {
  const wide = mode === 'wide';
  // the recap is the field colour, except yellow, which is kept for "Your turn"
  const tone = (n.kind === 'recap' ? (fieldTone === 'yellow' ? 'green' : fieldTone) : n.tone) as BlockTone;
  const block: Sized['block'] = { type: 'node', kind: n.kind, tone, step: n.step, texts: [] };
  const fills: FlatFill[] = [];
  const P = wide ? 28 : 22;
  const big = wide ? 28 : 24, bigLh = wide ? 35 : 30, small = wide ? 20 : 18;
  const width = (natural: number) => fixedW ?? natural;
  const motion = n.motion ? MOTION_ASSETS[n.motion] : null;

  if (n.kind === 'image' && (n.media || motion)) {
    const w = width(400);
    const aspect = n.media ? n.media.height / n.media.width : 163 / 300;
    const ph = Math.round((w - 28) * Math.min(0.9, Math.max(0.55, aspect)));
    let y = 14 + ph + 18;
    const texts: TextRun[] = [];
    if (n.label) { const t = run(wrap(n.label, w - 2 * P, small, true, 2), P, y + small * 0.9, small, small * 1.3, { weight: 700, font: 'display', color: 'dark' }); texts.push(t); y += runH(t); }
    if (n.detail) { const t = run(wrap(n.detail, w - 2 * P, 17, false, 3), P, y + 6 + 17 * 0.9, 17, 23, { color: 'dark2' }); texts.push(t); y += 6 + runH(t); }
    fills.push({ x: 0, y: 0, w, h: y + 20, r: R, fill: 'tile' });
    block.texts = texts; block.fills = fills;
    block.picture = n.media ? { x: 14, y: 14, w: w - 28, h: ph, url: n.media.url, credit: n.media.credit, title: n.media.title, animated: Boolean(n.media.animated), curated: false }
      : { x: 14, y: 14, w: w - 28, h: ph, url: motion!.src, poster: motion!.poster, credit: motion!.credit, title: motion!.label, animated: true, curated: true };
    return { id: n.id, w, h: Math.ceil(y + 20), block };
  }
  if (n.kind === 'diagram' && n.graph) {
    const maxW = fixedW ?? (wide ? 1240 : 460);
    let y = 0;
    if (n.label) { const t = run(wrap(n.label, maxW, small, true, 2), 0, small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 18; }
    const gl = composeGraph(n.graph, maxW, mode, tone);
    block.graph = { ...shiftGraph(gl, 0, y), shown: n.graph.nodes.map((g) => g.id) };
    y += gl.h;
    if (n.detail) { const t = run(wrap(n.detail, Math.min(maxW, 900), 18, false, 3), 0, y + 16 + 18 * 0.86, 18, 25, { color: 'text2' }); block.texts.push(t); y += 16 + runH(t); }
    return { id: n.id, w: Math.ceil(Math.max(gl.w, ...block.texts.map((t) => widest(t, true)))), h: Math.ceil(y), block };
  }
  if (n.kind === 'draw' && n.draw) {
    const P2 = wide ? 26 : 20;
    if (n.count && n.count > 1) {
      // a neat grid of small copies, for counting and sharing
      const cols = Math.min(n.count, n.count <= 4 ? n.count : n.count <= 9 ? 3 : n.count <= 16 ? 4 : 5);
      // the tile hugs its drawings (a few things make a small tile), never wider than its column
      const naturalW = Math.max(wide ? 280 : 240, cols * (wide ? 92 : 76) + 2 * P2, n.label ? textW(n.label, wide ? 24 : 21, true) + 2 * P2 : 0);
      const w = Math.min(fixedW ?? (wide ? 480 : 460), naturalW);
      const rows = Math.ceil(n.count / cols);
      const cell = Math.min(wide ? 92 : 76, (w - 2 * P2) / cols);
      const gx0 = (w - cols * cell) / 2;
      block.drawings = Array.from({ length: n.count }, (_, i) => ({ id: n.draw!, x: gx0 + (i % cols) * cell + cell * 0.12, y: P2 + Math.floor(i / cols) * cell + cell * 0.12, size: cell * 0.76 }));
      let y = P2 + rows * cell + 8;
      if (n.label) { const t = run(wrap(n.label, w - 2 * P2, wide ? 24 : 21, true, 2), P2, y + (wide ? 24 : 21) * 0.86, wide ? 24 : 21, wide ? 30 : 27, { weight: 800, font: 'display', color: 'dark' }); block.texts.push(t); y += runH(t); }
      if (n.detail) { const t = run(wrap(n.detail, w - 2 * P2, 17, false, 3), P2, y + 6 + 17 * 0.86, 17, 23, { color: 'dark2', weight: 500 }); block.texts.push(t); y += 6 + runH(t); }
      block.fills = [{ x: 0, y: 0, w, h: y + P2, r: R, fill: 'solid' }];
      return { id: n.id, w, h: Math.ceil(y + P2), block };
    }
    // one big drawing on a solid tile; named parts sit beside it with short leader lines
    const parts = n.parts ?? [];
    const partsW = parts.length ? Math.min(220, Math.max(...parts.map((t) => textW(t, 20, true))) + 8) : 0;
    const total = fixedW ?? (wide ? 400 + (parts.length ? partsW + 56 : 0) : 460);
    const S = Math.max(180, Math.min(wide ? 380 : 300, total - (parts.length ? partsW + 56 : 0)));
    const icon = S * 0.5;
    block.drawings = [{ id: n.draw, x: (S - icon) / 2, y: P2 + 6, size: icon }];
    let y = P2 + 6 + icon + 18;
    if (n.label) { const t = run(wrap(n.label, S - 2 * P2, wide ? 24 : 21, true, 2), P2, y + (wide ? 24 : 21) * 0.86, wide ? 24 : 21, wide ? 30 : 27, { weight: 800, font: 'display', color: 'dark' }); block.texts.push(t); y += runH(t); }
    if (n.detail) { const t = run(wrap(n.detail, S - 2 * P2, 17, false, 4), P2, y + 6 + 17 * 0.86, 17, 23, { color: 'dark2', weight: 500 }); block.texts.push(t); y += 6 + runH(t); }
    const h = Math.ceil(Math.max(y + P2, S * 0.78));
    block.fills = [{ x: 0, y: 0, w: S, h, r: R, fill: 'solid' }];
    if (parts.length) {
      const lx = S + 56;
      const gap = Math.max(52, (icon + 20) / parts.length);
      const top = P2 + 6 + icon / 2 - ((parts.length - 1) * gap) / 2;
      block.parts = parts.map((t, i) => {
        const py = top + i * gap;
        const tx = run(wrap(t, partsW, 20, true, 2), lx, py + 7, 20, 25, { weight: 750, font: 'display' });
        // the leader starts on the drawing, at the same height, and ends at the label
        return { text: tx, from: [S / 2 + icon * 0.28, Math.max(P2 + 12, Math.min(P2 + icon, py))] as [number, number], to: [lx - 12, py] as [number, number] };
      });
    }
    return { id: n.id, w: Math.ceil(parts.length ? S + 56 + partsW : S), h, block };
  }
  if (n.kind === 'chart' && n.bars?.length) {
    const w = width(wide ? 560 : 460);
    const unit = n.unit ?? '';
    const pre = /^[₦$€£]$/.test(unit);
    const fmt = (v: number) => `${pre ? unit : ''}${v.toLocaleString('en-GB', { maximumFractionDigits: 2 })}${!pre && unit ? ` ${unit}` : ''}`;
    let y = 0;
    if (n.label) { const t = run(wrap(n.label, w, small, true, 2), 0, small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 18; }
    const areaH = wide ? 240 : 190, gap = n.bars.length > 4 ? 14 : 22;
    const bw = (w - gap * (n.bars.length - 1)) / n.bars.length;
    const max = Math.max(...n.bars.map((b) => b.value), 1);
    const hiIndex = n.bars.reduce((best, b, i) => (b.value > n.bars![best].value ? i : best), 0);
    const valueSize = Math.min(22, Math.max(14, bw / 5));
    const top = y + valueSize + 12;
    const labels = n.bars.map((b) => wrap(b.label, bw, 16, false, 2));
    const labelH = Math.max(...labels.map((l) => l.length)) * 21;
    block.bars = n.bars.map((b, i) => {
      const h = Math.max(6, (b.value / max) * areaH);
      const x = i * (bw + gap), by = top + areaH - h;
      return { x, y: by, w: bw, h, hi: i === hiIndex,
        value: run([fmt(b.value)], x + bw / 2, by - 10, valueSize, valueSize, { weight: 800, font: 'display', anchor: 'middle', tabular: true }),
        label: run(labels[i], x + bw / 2, top + areaH + 12 + 16 * 0.86, 16, 21, { weight: 600, anchor: 'middle', color: 'text2' }) };
    });
    y = top + areaH + 12 + labelH;
    if (n.detail) { const t = run(wrap(n.detail, w, 17, false, 3), 0, y + 10 + 17 * 0.86, 17, 23, { color: 'text2' }); block.texts.push(t); y += 10 + runH(t); }
    return { id: n.id, w, h: Math.ceil(y), block };
  }
  if (n.kind === 'pie' && n.slices?.length) {
    const w = width(wide ? 560 : 460);
    let y = 0;
    if (n.label) { const t = run(wrap(n.label, w, small, true, 2), 0, small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 16; }
    const r = Math.min(wide ? 130 : 105, (w - 180) / 2.4);
    const total = n.slices.reduce((a, b) => a + b.value, 0);
    const others = (['blue', 'yellow', 'green', 'pink', 'violet', 'cyan', 'orange', 'red'] as BlockTone[]).filter((t) => t !== tone);
    const tones = [tone, ...others];
    const cx = r, cy = y + r;
    let a0 = -Math.PI / 2;
    const slices = n.slices.map((s2, i) => {
      const a1 = a0 + (s2.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const d = n.slices!.length === 1 || s2.value === total ? `M${cx - r} ${cy} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`
        : `M${cx} ${cy} L${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} A${r} ${r} 0 ${large} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)} Z`;
      a0 = a1;
      return { d, tone: tones[i % tones.length] };
    });
    const lx = 2 * r + 36, lw = w - lx;
    let ly = y + Math.max(0, r - (n.slices.length * 34) / 2);
    const legend = n.slices.map((s2, i) => {
      const pct = Math.round((s2.value / total) * 100);
      const t = run(wrap(`${s2.label} · ${pct}%`, lw - 30, 19, true, 2), lx + 28, ly + 19 * 0.86, 19, 24, { weight: 700, font: 'display' });
      const item = { x: lx, y: ly + 9, tone: tones[i % tones.length], text: t };
      ly += runH(t) + 10;
      return item;
    });
    block.pie = { slices, legend };
    y = Math.max(y + 2 * r, ly);
    if (n.detail) { const t = run(wrap(n.detail, w, 17, false, 3), 0, y + 14 + 17 * 0.86, 17, 23, { color: 'text2' }); block.texts.push(t); y += 14 + runH(t); }
    return { id: n.id, w, h: Math.ceil(y), block };
  }
  if (n.kind === 'line' && n.max !== undefined && n.min !== undefined) {
    const w = width(wide ? 1000 : 460);
    let y = 0;
    if (n.label) { const t = run(wrap(n.label, w, small, true, 2), 0, small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 18; }
    const x1 = 20, x2 = w - 20, ly = y + 52;
    const at = (v: number) => x1 + ((v - n.min!) / (n.max! - n.min!)) * (x2 - x1);
    const fmt = (v: number) => v.toLocaleString('en-GB', { maximumFractionDigits: 2 });
    const marks = (n.marks ?? []).slice().sort((a, b) => a.at - b.at);
    const ticks: NonNullable<Sized['block']['numberLine']>['ticks'] = [];
    const ends = [n.min, n.max].filter((v) => !marks.some((m) => m.at === v));
    for (const v of ends) ticks.push({ x: at(v), mark: false, label: null, value: run([fmt(v)], at(v), ly + 36, 16, 20, { weight: 600, anchor: 'middle', color: 'text2', tabular: true }) });
    // labels alternate above the line so neighbours do not collide
    marks.forEach((m, i) => {
      const lift = i % 2 === 1 && marks.length > 3 ? 26 : 0;
      ticks.push({ x: at(m.at), mark: true, label: m.label ? run([m.label], at(m.at), ly - 22 - lift, 18, 22, { weight: 750, font: 'display', anchor: 'middle', color: 'tone' }) : null, value: run([fmt(m.at)], at(m.at), ly + 36, 16, 20, { weight: 650, anchor: 'middle', tabular: true }) });
    });
    block.numberLine = { x1, x2, y: ly, ticks };
    y = ly + 48;
    if (n.detail) { const t = run(wrap(n.detail, w, 17, false, 2), 0, y + 10 + 17 * 0.86, 17, 23, { color: 'text2' }); block.texts.push(t); y += 10 + runH(t); }
    return { id: n.id, w, h: Math.ceil(y), block };
  }
  if (n.kind === 'person') {
    const w = width(wide ? 440 : 460);
    const av = wide ? 108 : 92;
    const tx = 22 + av + 22, tw = w - tx - 24;
    const name = run(wrap(n.label, tw, wide ? 30 : 26, true, 2), tx, 0, wide ? 30 : 26, wide ? 36 : 31, { weight: 800, font: 'display', color: 'dark' });
    const det = n.detail ? run(wrap(n.detail, tw, 18, false, 4), tx, 0, 18, 24, { color: 'dark2', weight: 500 }) : null;
    const th = runH(name) + (det ? 6 + runH(det) : 0);
    const h = Math.max(av + 44, th + 48);
    let y = (h - th) / 2;
    name.y = y + name.size * 0.86; y += runH(name);
    if (det) { det.y = y + 6 + 18 * 0.86; }
    block.texts = det ? [name, det] : [name];
    block.person = { x: 22, y: (h - av) / 2, size: av, look: n.look ?? 'woman' };
    block.fills = [{ x: 0, y: 0, w, h, r: R, fill: 'solid' }];
    return { id: n.id, w, h: Math.ceil(h), block };
  }
  if (n.kind === 'sum' && n.lines?.length) {
    const size = wide ? 34 : 28, lh = wide ? 48 : 40;
    const maxW = (fixedW ?? (wide ? 640 : 460)) - 40;
    const label = n.label ? run([fit1(n.label, maxW, small, true)], 0, small * 0.9, small, small * 1.3, { weight: 650, color: 'tone' }) : null;
    let y = label ? runH(label) + 10 : 0;
    const body = n.lines.slice(0, -1), last = n.lines[n.lines.length - 1];
    const lines = run(body.map((l) => fit1(l, maxW, size, true)), 0, y + size * 0.86, size, lh, { weight: 750, font: 'display', tabular: true });
    y += body.length * lh + 8;
    const ans = fit1(last, maxW - 8, size, true);
    const pw = textW(ans, size, true) + 40, ph = lh + 14;
    const pill = { x: 0, y, w: pw, h: ph };
    const answer = run([ans], 20, y + ph / 2 + size * 0.34, size, lh, { weight: 800, font: 'display', color: 'dark', tabular: true });
    const w = fixedW ?? Math.ceil(Math.max(pw, widest(lines, true), label ? widest(label, true) : 0) + 8);
    block.texts = [...(label ? [label] : []), ...(body.length ? [lines] : []), answer];
    block.pill = pill;
    return { id: n.id, w, h: Math.ceil(y + ph), block };
  }
  if (n.kind === 'stat' && n.value) {
    const maxW = fixedW ?? (wide ? 520 : 460);
    const size = Math.min(wide ? 88 : 64, Math.max(36, maxW / Math.max(1, textW(n.value, 1, true))));
    const value = run([n.value], 0, size * 0.84, size, size, { weight: 800, font: 'display', color: 'tone', tabular: true });
    let y = size + 8;
    const label = run(wrap(n.label, maxW, small + 2, true, 2), 0, y + (small + 2) * 0.86, small + 2, (small + 2) * 1.3, { weight: 650, font: 'display' });
    y += runH(label);
    block.texts = [value, label];
    if (n.detail) { const d = run(wrap(n.detail, maxW, 17, false, 3), 0, y + 6 + 17 * 0.86, 17, 23, { color: 'text2' }); block.texts.push(d); y += 6 + runH(d); }
    const w = fixedW ?? Math.ceil(Math.max(textW(n.value, size, true), widest(label, true), 200));
    return { id: n.id, w, h: Math.ceil(y), block };
  }
  if (n.kind === 'recap' && n.items?.length) {
    const w = width(wide ? 640 : 460), pw = w - 2 * P;
    const title = run([n.label && n.label !== 'Remember' ? fit1(n.label, pw, 22, true) : 'Remember'], P, P + 22 * 0.86, 22, 28, { weight: 800, font: 'display', color: 'dark' });
    let y = P + 28 + 14;
    const dots: Array<{ x: number; y: number }> = [];
    for (const it of n.items) {
      const t = run(wrap(it, pw - 28, wide ? 24 : 21, true, 3), P + 28, y + (wide ? 24 : 21) * 0.86, wide ? 24 : 21, wide ? 31 : 27, { weight: 750, font: 'display', color: 'dark' });
      dots.push({ x: P + 7, y: y + (wide ? 24 : 21) * 0.5 });
      block.texts.push(t); y += runH(t) + 12;
    }
    block.texts.unshift(title); block.dots = dots;
    block.fills = [{ x: 0, y: 0, w, h: y - 12 + P, r: R, fill: 'solid' }];
    return { id: n.id, w, h: Math.ceil(y - 12 + P), block };
  }
  if (n.kind === 'table' && n.rows?.length) {
    const cols = n.rows[0].length;
    const header = n.columns?.length ? n.columns : null;
    const numeric = Array.from({ length: cols }, (_, c) => n.rows!.every((r) => !r[c] || /^[-+≈~]?\s?[₦$€£]?\s?[\d.,]+\s?%?[a-zA-Z°]{0,3}$/.test(r[c].trim())));
    let colW = Array.from({ length: cols }, (_, c) => Math.min(220, Math.max(80, ...[...(header ? [header[c]] : []), ...n.rows!.map((r) => r[c])].map((t) => textW(t ?? '', 18, false) + 32))));
    let w = Math.max(colW.reduce((a, b) => a + b, 0) + 2 * P, n.label ? textW(n.label, small, true) + 2 * P : 0, 300);
    const limit = fixedW ?? 720;
    if (w > limit || fixedW) { const inner = limit - 2 * P, sum = colW.reduce((a, b) => a + b, 0); colW = colW.map((c) => c * inner / sum); w = limit; }
    let y = P;
    if (n.label) { const t = run(wrap(n.label, w - 2 * P, small, true, 2), P, y + small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 10; }
    const rowH = 40;
    block.table = { x: P, y, colW, rowH, header: header ? header.map((t, c) => fit1(t, colW[c] - 20, 16, true)) : null, rows: n.rows.map((r) => r.map((t, c) => fit1(t, colW[c] - 20, 18))), numeric };
    y += (n.rows.length + (header ? 1 : 0)) * rowH;
    if (n.detail) { const d = run(wrap(n.detail, w - 2 * P, 17, false, 2), P, y + 12 + 17 * 0.86, 17, 23, { color: 'text2' }); block.texts.push(d); y += 12 + runH(d); }
    block.fills = [{ x: 0, y: 0, w, h: y + P, r: R, fill: 'tint' }];
    return { id: n.id, w: Math.ceil(w), h: Math.ceil(y + P), block };
  }
  if (n.kind === 'list' && n.items?.length) {
    const w = width(wide ? 440 : 460);
    let y = 0;
    if (n.label) { const t = run(wrap(n.label, w, small, true, 2), 0, small * 0.86, small, small * 1.3, { weight: 650, color: 'tone' }); block.texts.push(t); y += runH(t) + 12; }
    const size = wide ? 22 : 20, lh = wide ? 29 : 26;
    const items = n.items.map((raw, i) => {
      const indent = Math.floor((raw.length - raw.trimStart().length) / 2);
      const t = raw.trim(); const folder = n.style === 'files' && t.endsWith('/');
      const x = indent * 22 + 28;
      const text = run(wrap(t, w - x, size, false, 2), x, y + size * 0.86, size, lh, { weight: 500 });
      const item = { y, x: indent * 22, indent, folder, text };
      y += runH(text) + (i < n.items!.length - 1 ? 10 : 0);
      return item;
    });
    block.list = { style: n.style ?? 'bullets', items };
    return { id: n.id, w, h: Math.ceil(y), block };
  }
  if (n.kind === 'code' && n.code) {
    const lines = n.code.split('\n');
    const w = width(Math.min(560, Math.max(320, Math.max(...lines.map((l) => l.length)) * 16 * 0.61 + 2 * P)));
    const maxChars = Math.floor((w - 2 * P) / (16 * 0.61));
    const label = run([fit1(n.label || 'Example', w - 2 * P, 16, true)], P, 30, 16, 20, { weight: 700, color: 'light' });
    const shown = lines.map((l) => (l.length > maxChars ? l.slice(0, maxChars - 1) + '…' : l));
    const ch = shown.length * 24 + 12;
    block.texts = [label];
    block.code = { x: 0, y: 50, w, h: ch, lines: shown, size: 16, lh: 24 };
    block.fills = [{ x: 0, y: 0, w, h: 50 + ch + 22, r: R, fill: 'dark' }];
    return { id: n.id, w, h: 50 + ch + 22, block };
  }
  // point (also what any node falls back to). Step points get a big number dot on the left edge.
  const dotR = n.step ? (wide ? 26 : 22) : 0;
  const lead = dotR; // the panel starts at the middle of the dot
  const tileWant = n.visual ? (wide ? 120 : 92) : n.icon || n.brand ? (wide ? 64 : 56) : 0;
  // a picture tile only when the block is wide enough to keep a readable text column beside it
  const tile = fixedW !== null && fixedW - 2 * P - (n.step ? 80 : 0) - tileWant - 20 < 200 ? 0 : tileWant;
  const textNatural = Math.min(wide ? 460 : 400, Math.max(260, n.detail ? textW(n.detail, big, true) / (n.detail.length > 46 ? 2 : 1) + 20 : textW(n.label, small + 4, true) + 10));
  const inner = (fixedW ? fixedW - lead - 2 * P - (dotR ? dotR + 16 : 0) - (tile ? tile + 20 : 0) : textNatural);
  const tx = lead + P + (dotR ? dotR + 16 : 0) + (tile ? tile + 20 : 0);
  const texts: TextRun[] = [];
  let th = 0;
  const label = n.label ? run(wrap(n.label, inner, small, true, 2), tx, 0, small, small * 1.3, { weight: 650, color: 'tone' }) : null;
  const detail = n.detail ? run(wrap(n.detail, inner, big, true, 5), tx, 0, big, bigLh, { weight: 750, font: 'display' }) : null;
  if (label) th += runH(label);
  if (detail) th += (label ? 6 : 0) + runH(detail);
  const h = Math.ceil(Math.max(th + 2 * P, tile ? tile + 2 * P : 0, dotR ? dotR * 2 + 32 : 0));
  let y = (h - th) / 2;
  if (label) { label.y = y + small * 0.86; y += runH(label) + 6; texts.push(label); }
  if (detail) { detail.y = y + big * 0.84; texts.push(detail); }
  const w = Math.ceil(fixedW ?? tx + inner + P);
  block.texts = texts;
  block.fills = [{ x: lead, y: 0, w: w - lead, h, r: R, fill: 'tint' }];
  if (dotR) block.dot = { x: dotR, y: h / 2, r: dotR, n: n.step! };
  if (tile) {
    const tX = lead + P + (dotR ? dotR + 16 : 0);
    block.tile = { x: tX, y: (h - tile) / 2, w: tile, h: tile };
    if (n.visual) block.drawings = [{ id: n.visual, x: tX + tile * 0.16, y: (h - tile) / 2 + tile * 0.16, size: tile * 0.68 }];
    else block.icon = { x: tX + tile * 0.2, y: (h - tile) / 2 + tile * 0.2, size: tile * 0.6, icon: n.icon ?? undefined, brand: n.brand ?? undefined };
  }
  return { id: n.id, w, h, block };
}

/** Move a composed diagram by (dx, dy). */
function shiftGraph(gl: import('./types').GraphLayout, dx: number, dy: number): import('./types').GraphLayout {
  return { ...gl, tiles: gl.tiles.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy, draw: t.draw ? { ...t.draw, x: t.draw.x + dx, y: t.draw.y + dy } : null, label: { ...t.label, x: t.label.x + dx, y: t.label.y + dy } })),
    arrows: gl.arrows.map((a) => ({ ...a, points: a.points.map(([x, y]) => [x + dx, y + dy] as [number, number]), label: a.label ? { ...a.label, x: a.label.x + dx, y: a.label.y + dy, box: { ...a.label.box, x: a.label.box.x + dx, y: a.label.box.y + dy } } : null })) };
}
/** A written point under a diagram: a marker (dot, step number or mini drawing) and the sentence, no card. */
function measureDesc(n: ClassNode, mode: LayoutMode, w: number, num: number | null): Sized {
  const size = mode === 'wide' ? 22 : 19, lh = Math.round(size * 1.38);
  const text = n.detail || n.label;
  const lines = wrap(text, w - 44, size, false, 4);
  const t = run(lines, 44, size * 0.86, size, lh, { weight: 500 });
  const marker = num ? { x: 14, y: size * 0.55, kind: 'num' as const, n: num } : n.visual ? { x: 0, y: size * 0.55 - 14, kind: 'draw' as const, draw: n.visual } : { x: 12, y: size * 0.55, kind: 'dot' as const };
  return { id: n.id, w: Math.ceil(Math.min(w, 44 + widest(t) + 4)), h: Math.ceil(Math.max(runH(t), 28)), block: { type: 'node', kind: 'desc', tone: n.tone as BlockTone, step: num, texts: [t], marker } };
}

/* ---------------- arranging ---------------- */
function shelf<T extends { w: number; h: number }>(items: T[], maxW: number, gx: number, gy: number) {
  const placed: Array<T & { x: number; y: number; row: number; col: number }> = [];
  const rows: Array<{ y: number; h: number }> = [];
  let x = 0, y = 0, row = 0, col = 0, rowH = 0, width = 0;
  for (const it of items) {
    if (col > 0 && x + it.w > maxW) { rows.push({ y, h: rowH }); y += rowH + gy; x = 0; row++; col = 0; rowH = 0; }
    placed.push({ ...it, x, y, row, col });
    x += it.w + gx; rowH = Math.max(rowH, it.h); width = Math.max(width, x - gx); col++;
  }
  if (items.length) rows.push({ y, h: rowH });
  for (const p of placed) p.y += Math.round((rows[p.row].h - p.h) / 2);
  return { placed, rows, width, height: items.length ? y + rowH : 0 };
}
const stack = (items: Sized[], x: number, y0: number, gap: number): Placed[] => {
  let y = y0; return items.map((it, i) => { const p = { ...it, x, y, row: i, col: 0 }; y += it.h + gap; return p; });
};
const bottomOf = (ps: Array<{ y: number; h: number }>) => Math.max(0, ...ps.map((p) => p.y + p.h));

/* ---------------- connectors ---------------- */
const inter = (a: Rect, b: Rect, pad = 0) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const SZ_EDGE = 15, LH_EDGE = 19;
function placeLabel(text: string, maxW: number, centers: Array<[number, number]>, obstacles: Rect[], bounds: Rect): (TextRun & { box: Rect }) | null {
  if (!text) return null;
  const lines = wrap(text, maxW - 8, SZ_EDGE, true, 2);
  const w = Math.ceil(Math.max(...lines.map((l) => textW(l, SZ_EDGE, true))) + 8), h = lines.length * LH_EDGE + 6;
  for (const [cx, cy] of centers) {
    const box = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
    if (!within(box, bounds) || obstacles.some((o) => inter(box, o, 6))) continue;
    return { ...run(lines, box.x + w / 2, box.y + 3 + SZ_EDGE * 0.9, SZ_EDGE, LH_EDGE, { anchor: 'middle', color: 'text2', weight: 650 }), box };
  }
  return null;
}
interface EdgeLaid { id: string; edge: ClassEdge; points: Array<[number, number]>; label: (TextRun & { box: Rect }) | null }
/** Flow connectors: neighbours in a row get a straight arrow through the gap; others run through the gap under the upper row. */
function routeEdges(edges: Array<{ id: string; edge: ClassEdge; a: Placed; b: Placed }>, rows: Array<{ y: number; h: number }>, gx: number, gy: number, obstacles: Rect[], bounds: Rect) {
  const laid: EdgeLaid[] = []; let bottomBand = false;
  const band = new Map<number, number>();
  for (const { id, edge, a, b } of edges) {
    let points: Array<[number, number]>; let centers: Array<[number, number]>; let maxW = 220;
    if (a.row === b.row && Math.abs(a.col - b.col) === 1) {
      const [l, r] = a.x < b.x ? [a, b] : [b, a];
      const y = Math.round(Math.max(l.y, r.y) + Math.min(l.h, r.h) / 2);
      points = a === l ? [[l.x + l.w + 10, y], [r.x - 10, y]] : [[r.x - 10, y], [l.x + l.w + 10, y]];
      const mid = (l.x + l.w + r.x) / 2; maxW = gx - 8;
      centers = [[mid, y - 30], [mid, y + 30], [mid, y - 56], [mid, y + 56], [mid, y - 82], [mid, y + 82]];
    } else {
      const sameRow = a.row === b.row;
      const [up, lo] = a.row <= b.row ? [a, b] : [b, a];
      const row = rows[up.row];
      const k = band.get(up.row) ?? 0; band.set(up.row, k + 1);
      const bandY = Math.round(row.y + row.h + gy / 2 + (k % 3 === 1 ? 14 : k % 3 === 2 ? -14 : 0));
      if (sameRow && up.row === rows.length - 1) bottomBand = true;
      const ux = Math.round(up.x + up.w / 2 + (k % 2 ? 24 : 0)), lx = Math.round(lo.x + lo.w / 2 - (k % 2 ? 24 : 0));
      const end: [number, number] = sameRow ? [lx, lo.y + lo.h + 10] : [lx, lo.y - 10];
      const pts: Array<[number, number]> = Math.abs(ux - lx) < 6 && !sameRow ? [[ux, up.y + up.h + 10], [ux, lo.y - 10]] : [[ux, up.y + up.h + 10], [ux, bandY], [lx, bandY], end];
      points = up === a ? pts : [...pts].reverse();
      const midX = (ux + lx) / 2;
      centers = [[midX, bandY]];
      for (let d = 40; d < bounds.w; d += 40) centers.push([midX + d, bandY], [midX - d, bandY]);
    }
    const label = placeLabel(edge.label, maxW, centers, [...obstacles, ...laid.map((l) => l.label?.box).filter((b): b is Rect => !!b)], bounds);
    laid.push({ id, edge, points, label });
  }
  return { laid, bottomBand };
}

/* ---------------- the scene ---------------- */
const nodeId = (ch: number, id: string) => `c${ch}-n-${id}`;
const mk = (id: string, chapter: number, r: Rect, block: Block, layer: number, extra: Partial<BoardObject> = {}): BoardObject =>
  ({ id, kind: 'block', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h), author: 'sabi', locked: true, createdAt: 0, seed: hashSeed(id), drawMs: 900, block, layer, chapter, ...extra });

export function layoutChapter(full: ChapterModel, mode: LayoutMode, fieldTone: BlockTone = 'blue'): ChapterLayout {
  const m = M[mode], W = m.w;
  // things added after the check (the recap) are drawn under it, in the order they were taught
  const cut = full.checks.length ? Math.min(full.nodes.length, full.checks[0].after ?? full.nodes.length) : full.nodes.length;
  const ch: ChapterModel = { ...full, nodes: full.nodes.slice(0, cut), edges: full.edges.filter((e) => full.nodes.slice(0, cut).some((n) => n.id === e.from) && full.nodes.slice(0, cut).some((n) => n.id === e.to)) };
  const later = full.nodes.slice(cut);
  const { x: fx, y: fy } = ch.origin;
  const objects: BoardObject[] = []; const boxes: LaidBox[] = [];
  // heading, written on the canvas
  const lines = wrap(ch.heading || ch.title, W, m.head, true, 3, true);
  const title = run(lines, 0, m.head * 0.84, m.head, m.headLh, { weight: 800, font: 'display', marks: true });
  const headW = Math.min(W, Math.ceil(widest(title, true)) + 4), headH = runH(title) + 8;
  objects.push(mk(`c${ch.index}-head`, ch.index, { x: fx, y: fy, w: headW, h: headH }, { type: 'heading', chapter: ch.index, tone: fieldTone, title }, 1, { text: ch.title, drawMs: Math.min(1600, Math.max(700, ch.title.length * 38)) }));
  boxes.push({ id: `c${ch.index}-head`, rect: { x: fx, y: fy, w: headW, h: headH }, parent: null, kind: 'heading' });
  const top = fy + headH + m.gap;
  // something to look at goes first and large; the side alternates from scene to scene
  const isVis = (n: ClassNode) => (VISUAL_KINDS as string[]).includes(n.kind);
  const mainVis = ch.nodes.find(isVis) ?? null;
  const layout: SceneLayout = mode === 'narrow' && !['steps', 'timeline', 'cycle'].includes(ch.layout) ? 'flow' : ch.layout;
  const left = ch.index % 2 === 0;
  let placed: Placed[] = [];
  const extraEdges: Array<{ id: string; points: Array<[number, number]>; dots?: Array<[number, number]>; arrow: boolean; from?: string; to?: string; bold?: boolean }> = [];
  let routed: EdgeLaid[] = []; let contentH = 0;
  const natural = (n: ClassNode) => mode === 'wide' && (n.kind === 'stat' || n.kind === 'sum');
  const measure = (n: ClassNode, fixed: number | null) => { const s2 = measureNode(n, mode, natural(n) ? null : fixed, fieldTone); return { ...s2, w: Math.min(W, s2.w) }; };
  const visualFirst = (ns: ClassNode[]) => [...ns.filter(isVis), ...ns.filter((n) => !isVis(n))];
  const stepArrows = (ps: Placed[], pad: number) => { for (let i = 1; i < ps.length; i++) {
    const a = ps[i - 1], b = ps[i];
    if (a.block.dot && b.block.dot) extraEdges.push({ id: `c${ch.index}-step-${i}`, points: [[a.x + a.block.dot.x, a.y + a.block.dot.y + a.block.dot.r + pad], [b.x + b.block.dot.x, b.y + b.block.dot.y - b.block.dot.r - pad]], arrow: true, from: a.id, to: b.id });
  } };
  const routeStack = (ps: Placed[], gy: number, bounds: Rect) => {
    if (!ch.edges.length) return;
    const rows = ps.map((p) => ({ y: p.y, h: p.h }));
    const ix = new Map(ps.map((p, k) => [p.id, { ...p, row: k, col: 0 }]));
    routed = routeEdges(ch.edges.map((e) => ({ id: `c${ch.index}-e-${e.from}-${e.to}`, edge: e, a: ix.get(e.from)!, b: ix.get(e.to)! })).filter((e) => e.a && e.b), rows, m.gx, gy, placed, bounds).laid;
  };

  const stepPts = layout === 'steps' ? ch.nodes.filter((n) => n.kind === 'point') : [];
  const mains = ch.nodes.filter((n) => (MAIN_KINDS as string[]).includes(n.kind));
  const composed = mains.length > 0 || stepPts.length >= 2;
  if (composed) {
    // the diagram (or chart, pie, number line, or the steps drawn as a flow) on top, full width, the written points under it
    let y = 0;
    const top: Sized[] = [];
    if (stepPts.length >= 2) {
      // steps that all share one colour get a colour each, and the number under the drawing matches its tile
      const oneTone = new Set(stepPts.map((p) => p.tone)).size === 1;
      const graph = { shape: 'flow', nodes: stepPts.map((p) => ({ id: p.id, label: p.label || `Step ${p.step ?? ''}`.trim(), draw: p.visual, tone: oneTone ? null : p.tone })), links: stepPts.slice(1).map((p, i) => ({ from: stepPts[i].id, to: p.id, label: '' })) };
      const gl = composeGraph(graph, W, mode, fieldTone, true);
      top.push({ id: '_steps', w: gl.w, h: gl.h, block: { type: 'node', kind: 'diagram', tone: fieldTone, step: null, texts: [], graph: { ...gl, shown: graph.nodes.map((g) => g.id) } } });
    }
    for (const mn of mains) top.push(measure(mn, mn.kind === 'line' ? W : mn.kind === 'chart' || mn.kind === 'pie' ? Math.min(W, 760) : W));
    for (const t of top) {
      if (t.block.graph) t.block.graph.shown = t.id === '_steps' ? t.block.graph.shown : ch.shown?.[t.id] ?? t.block.graph.shown;
      placed.push({ ...t, x: 0, y, row: placed.length, col: 0 }); y += t.h + m.gy;
    }
    const points = ch.nodes.filter((n) => n.kind === 'point');
    if (points.length) {
      y -= m.gy - 36;
      const stepTile = (p: ClassNode) => top.find((t) => t.id === '_steps')?.block.graph?.tiles.find((t) => t.id === p.id);
      points.forEach((p) => { const d = measureDesc(p, mode, mode === 'wide' ? 920 : W, stepPts.length >= 2 ? stepPts.indexOf(p) + 1 || null : null); const st = stepTile(p); if (st) d.block = { ...d.block, tone: st.tone }; placed.push({ ...d, x: 0, y, row: placed.length, col: 0 }); y += d.h + 16; });
      y += m.gy - 16;
    }
    const others = ch.nodes.filter((n) => !mains.includes(n) && n.kind !== 'point');
    if (others.length) {
      const items = others.map((n) => measure(n, mode === 'wide' ? null : W));
      const sh = mode === 'wide' ? shelf(items, W, m.gx, m.gy) : { placed: stack(items, 0, 0, m.gy) };
      sh.placed.forEach((p) => placed.push({ ...p, y: p.y + y }));
    }
  } else if (mode === 'narrow') {
    if (layout === 'timeline') {
      // a line down the left with a dot beside each thing
      placed = stack(ch.nodes.map((n) => measure(n, W - 44)).map((s2) => ({ ...s2, w: Math.min(s2.w, W - 44) })), 44, 0, m.gy - 16);
      const ys = placed.map((p) => p.y + Math.min(p.h / 2, 40));
      if (placed.length) extraEdges.push({ id: `c${ch.index}-line`, points: [[12, ys[0]], [12, ys[ys.length - 1] + (placed.length > 1 ? 0 : 1)]], dots: ys.map((y) => [12, y] as [number, number]), arrow: false });
    } else if (layout === 'cycle') {
      // one column with arrows down the left, and one arrow back to the start: it goes round
      placed = stack(visualFirst(ch.nodes).map((n) => measure(n, W - 44)).map((s2) => ({ ...s2, w: Math.min(s2.w, W - 44) })), 44, 0, m.gy);
      for (let i = 1; i < placed.length; i++) extraEdges.push({ id: `c${ch.index}-cyc-${i}`, points: [[22, placed[i - 1].y + placed[i - 1].h / 2 + 18], [22, placed[i].y + placed[i].h / 2 - 18]], arrow: true, from: placed[i - 1].id, to: placed[i].id, bold: true });
      if (placed.length > 2) { const a = placed[placed.length - 1], b = placed[0]; extraEdges.push({ id: `c${ch.index}-cyc-0`, points: [[34, a.y + a.h / 2], [6, a.y + a.h / 2], [6, b.y + b.h / 2], [32, b.y + b.h / 2]], arrow: true, bold: true }); }
    } else {
      const order = layout === 'steps' ? [...(mainVis ? [mainVis] : []), ...ch.nodes.filter((n) => n !== mainVis)] : visualFirst(ch.nodes);
      placed = stack(order.map((n) => measure(n, W)), 0, 0, m.gy);
      if (layout === 'steps') stepArrows(placed, 8);
      else routeStack(placed, m.gy, { x: -10, y: -10, w: W + 20, h: bottomOf(placed) + m.gy });
    }
  } else if (layout === 'cycle') {
    // the stages sit around a circle with arrows going round; a picture of the whole can sit in the middle
    const center = mainVis && ch.nodes.length >= 4 && (mainVis.kind === 'draw' || mainVis.kind === 'image') ? mainVis : null;
    const stages = ch.nodes.filter((n) => n !== center).map((n) => measure(n, n.kind === 'draw' ? 240 : 300));
    const mid = center ? measure(center, 300) : null;
    const k = stages.length;
    let pos: Array<{ x: number; y: number }> = [];
    let geo = { rx: 0, ry: 0, cy: 0 };
    const maxW = Math.max(0, ...stages.map((s2) => s2.w));
    found: for (let ry = 170; ry <= 1400; ry += 30) for (let rx = 260; rx <= Math.max(260, (W - maxW) / 2); rx += 30) {
      const cs = stages.map((_, i) => { const t = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, k); return { x: W / 2 + rx * Math.cos(t), y: ry * Math.sin(t) }; });
      const bx = stages.map((s2, i) => ({ x: cs[i].x - s2.w / 2, y: cs[i].y - s2.h / 2, w: s2.w, h: s2.h }));
      const midBox = mid ? { x: W / 2 - mid.w / 2, y: -mid.h / 2, w: mid.w, h: mid.h } : null;
      if (bx.some((b) => b.x < 0 || b.x + b.w > W)) continue;
      let ok = true;
      for (let a = 0; a < bx.length && ok; a++) { for (let b = a + 1; b < bx.length; b++) if (inter(bx[a], bx[b], 60)) { ok = false; break; } if (midBox && inter(bx[a], midBox, 50)) ok = false; }
      if (!ok) continue;
      pos = bx.map((b) => ({ x: b.x, y: b.y })); geo = { rx, ry, cy: 0 };
      break found;
    }
    if (!pos.length && k) { placed = stack(stages, 0, 0, m.gy); } // (cannot happen with the limits above; a safe fallback)
    else {
      const minY = Math.min(...pos.map((p, i) => p.y + 0 * i), mid ? -mid.h / 2 : Infinity);
      const dy = -minY;
      placed = [...(mid ? [{ ...mid, x: W / 2 - mid.w / 2, y: -mid.h / 2 + dy, row: 0, col: 0 }] : []), ...stages.map((s2, i) => ({ ...s2, x: pos[i].x, y: pos[i].y + dy, row: 0, col: i }))];
      geo.cy = dy;
      if (k >= 2) for (let i = 0; i < k; i++) {
        const a = placed[(mid ? 1 : 0) + i], b = placed[(mid ? 1 : 0) + (i + 1) % k];
        const t0 = -Math.PI / 2 + (i * 2 * Math.PI) / k, t1 = t0 + (2 * Math.PI) / k;
        const pts: Array<[number, number]> = [];
        for (let q = 0; q <= 48; q++) {
          const t = t0 + ((t1 - t0) * q) / 48;
          const p: [number, number] = [W / 2 + geo.rx * Math.cos(t), geo.cy + geo.ry * Math.sin(t)];
          const inA = inter({ x: p[0], y: p[1], w: 0, h: 0 }, a, 14), inB = inter({ x: p[0], y: p[1], w: 0, h: 0 }, b, 14);
          if (!inA && !inB) pts.push([Math.round(p[0]), Math.round(p[1])]);
        }
        if (pts.length >= 2) extraEdges.push({ id: `c${ch.index}-cyc-${i}`, points: pts, arrow: true, from: a.id, to: b.id, bold: true });
      }
    }
  } else if (layout === 'timeline') {
    const items = ch.nodes.map((n) => measure(n, n.kind === 'point' || n.kind === 'person' ? Math.min(360, (W - 3 * 56) / Math.max(1, Math.min(4, ch.nodes.length))) : n.kind === 'draw' ? 240 : Math.min(W, 520)));
    const sh = shelf(items, W, 56, 120);
    // items sit on top of their line: align each row to its top, then draw the line under it
    placed = sh.placed.map((p) => ({ ...p, y: sh.rows[p.row].y }));
    sh.rows.forEach((r, ri) => {
      const inRow = placed.filter((p) => p.row === ri);
      const ly = r.y + r.h + 40;
      extraEdges.push({ id: `c${ch.index}-line-${ri}`, points: [[inRow[0].x, ly], [inRow[inRow.length - 1].x + inRow[inRow.length - 1].w, ly]], dots: inRow.map((p) => [p.x + Math.min(p.w / 2, 40), ly] as [number, number]), arrow: ri === sh.rows.length - 1 });
    });
    contentH = sh.height + 56;
  } else if (layout === 'compare') {
    const colW = (W - 80) / 2;
    const cols: ClassNode[][] = [[], []];
    ch.nodes.forEach((n, i) => cols[i % 2].push(n));
    placed = [...stack(visualFirst(cols[0]).map((n) => measure(n, colW)).map((s2) => ({ ...s2, w: Math.min(s2.w, colW) })), 0, 0, 44), ...stack(visualFirst(cols[1]).map((n) => measure(n, colW)).map((s2) => ({ ...s2, w: Math.min(s2.w, colW) })), colW + 80, 0, 44)];
  } else if (layout === 'steps') {
    const steps = ch.nodes.filter((n) => n.kind === 'point'), others = ch.nodes.filter((n) => n.kind !== 'point');
    const vis = others.find(isVis);
    const sideW = vis ? 500 : 480, colW = others.length ? W - sideW - 80 : 760;
    const sideX = left ? 0 : colW + 80, colX = others.length && left ? sideW + 80 : 0;
    const side = stack(visualFirst(others).map((n) => measure(n, sideW)).map((s2) => ({ ...s2, w: Math.min(s2.w, sideW) })), sideX, 0, 48);
    const col = stack(steps.map((n) => measure(n, colW)), colX, 0, 48);
    placed = [...side, ...col];
    stepArrows(col, 6);
  } else if (mainVis && (mainVis.kind === 'line' || ((mainVis.kind === 'chart' || mainVis.kind === 'pie') && ch.nodes.length <= 2) || ch.nodes.length === 1)) {
    // the picture is the main thing: full width on top, the rest under it
    const big = measure(mainVis, mainVis.kind === 'line' ? W : mainVis.kind === 'chart' || mainVis.kind === 'pie' ? Math.min(W, 760) : null);
    const rest = ch.nodes.filter((n) => n !== mainVis).map((n) => measure(n, null));
    const sh = shelf(rest, W, m.gx, m.gy);
    placed = [{ ...big, x: left ? 0 : Math.max(0, W - big.w), y: 0, row: 0, col: 0 }, ...sh.placed.map((p) => ({ ...p, y: p.y + big.h + m.gy }))];
  } else if (mainVis) {
    // two columns: the picture (about 40%) and the written points beside it
    const VW = mainVis.kind === 'chart' || mainVis.kind === 'pie' ? 560 : 500, TW = W - VW - 80;
    const vis = measure(mainVis, VW);
    const gap = ch.edges.length ? m.gy + 24 : 40;
    const text = stack(ch.nodes.filter((n) => n !== mainVis).map((n) => measure(n, TW)).map((s2) => ({ ...s2, w: Math.min(s2.w, TW) })), left ? VW + 80 : 0, 0, gap);
    placed = [{ ...vis, x: left ? 0 : TW + 80 + Math.max(0, VW - vis.w), y: 0, row: 0, col: 0 }, ...text];
    routeStack(text, gap, { x: left ? VW + 40 : -20, y: -20, w: TW + 60, h: bottomOf(text) + gap + 40 });
  } else {
    const edgesIn = ch.edges.length > 0;
    const items = ch.nodes.map((n) => measure(n, null));
    const gx = edgesIn ? m.gxe : m.gx;
    const sh = shelf(items, W, gx, edgesIn ? m.gy + 24 : m.gy);
    placed = sh.placed;
    if (edgesIn) {
      const pick = (id: string) => placed.find((p) => p.id === id);
      const r = routeEdges(ch.edges.map((e) => ({ id: `c${ch.index}-e-${e.from}-${e.to}`, edge: e, a: pick(e.from)!, b: pick(e.to)! })).filter((e) => e.a && e.b), sh.rows, gx, m.gy + 24, placed, { x: -20, y: -20, w: W + 40, h: sh.height + m.gy + 60 });
      routed = r.laid;
      if (r.bottomBand) contentH = sh.height + m.gy + 24;
    }
  }
  contentH = Math.max(contentH, bottomOf(placed), ...routed.map((e) => e.label ? e.label.box.y + e.label.box.h + 8 : 0), ...extraEdges.map((e) => Math.max(...e.points.map((p) => p[1])) + 14));

  // node objects
  placed.forEach((p, order) => {
    const r = { x: fx + p.x, y: top + p.y, w: p.w, h: p.h };
    objects.push(mk(nodeId(ch.index, p.id), ch.index, r, p.block, 3, { n: order, drawMs: p.block.kind === 'image' ? 1100 : 900 }));
    boxes.push({ id: nodeId(ch.index, p.id), rect: r, parent: null, kind: p.block.kind });
  });
  const pushLine = (id: string, pts: Array<[number, number]>, label: EdgeLaid['label'], tone: BlockTone, arrow: boolean, dots?: Array<[number, number]>, extra: Partial<BoardObject> = {}, bold = false) => {
    const abs = pts.map(([x, y]) => [x + fx, y + top] as [number, number]);
    const lb = label ? { ...label, x: label.x + fx, y: label.y + top, box: { ...label.box, x: label.box.x + fx, y: label.box.y + top } } : null;
    const all = [...abs.map(([x, y]) => ({ x, y, w: 0, h: 0 })), ...(lb ? [lb.box] : []), ...(dots ?? []).map(([x, y]) => ({ x: x + fx - 10, y: y + top - 10, w: 20, h: 20 }))];
    const x0 = Math.min(...all.map((r) => r.x)) - 8, y0 = Math.min(...all.map((r) => r.y)) - 8;
    const x1 = Math.max(...all.map((r) => r.x + r.w)) + 8, y1 = Math.max(...all.map((r) => r.y + r.h)) + 8;
    const block: Block = { type: 'edge', tone, arrow, ...(bold ? { bold } : {}), points: abs.map(([x, y]) => [x - x0, y - y0]), dots: dots?.map(([x, y]) => [x + fx - x0, y + top - y0]), label: lb ? { ...lb, x: lb.x - x0, y: lb.y - y0, box: { ...lb.box, x: lb.box.x - x0, y: lb.box.y - y0 } } : null };
    objects.push(mk(id, ch.index, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, block, 2, { drawMs: 600, ...extra }));
    if (lb) boxes.push({ id: `${id}-label`, rect: lb.box, parent: null, kind: 'label' });
  };
  for (const e of routed) pushLine(e.id, e.points, e.label, e.edge.tone as BlockTone, true, undefined, { from: nodeId(ch.index, e.edge.from), to: nodeId(ch.index, e.edge.to), text: e.edge.label });
  for (const e of extraEdges) pushLine(e.id, e.points, null, e.bold ? fieldTone : 'gray', e.arrow, e.dots, e.from && e.to ? { from: nodeId(ch.index, e.from), to: nodeId(ch.index, e.to) } : {}, e.bold);

  // the check ("your turn") under the scene
  let y = top + contentH;
  for (const c of ch.checks) {
    y += placed.length || routed.length ? m.gy : 0;
    const w = mode === 'wide' ? 620 : W, P = mode === 'wide' ? 28 : 22, inner = w - 2 * P;
    const head = run(['Your turn'], P, P + 20 * 0.86, 20, 26, { weight: 800, font: 'display', color: 'dark' });
    const qs = mode === 'wide' ? 28 : 23;
    const question = run(wrap(c.question, inner, qs, true, 4), P, P + 26 + 10 + qs * 0.86, qs, qs * 1.25, { weight: 750, font: 'display', color: 'dark' });
    let cy = P + 26 + 10 + runH(question) + 18;
    const options = c.options.map((o) => {
      const t = run(wrap(o, inner - 72, 20, false, 2), 60, 0, 20, 26, { weight: 600, color: 'light' });
      const h = Math.max(56, runH(t) + 26);
      const opt = { y: cy, h, text: { ...t, y: cy + h / 2 - runH(t) / 2 + 20 * 0.82 } };
      cy += h + 10;
      return opt;
    });
    cy -= 10;
    let verdict: TextRun | null = null, explain: TextRun | null = null;
    if (c.state !== 'waiting') {
      const right = c.picked === c.answer;
      const v = c.state === 'skipped' ? `The answer is ${String.fromCharCode(65 + c.answer)}.` : right ? 'Right!' : `Not quite. The answer is ${String.fromCharCode(65 + c.answer)}.`;
      verdict = run([fit1(v, inner, 22, true)], P, cy + 24 + 22 * 0.86, 22, 28, { weight: 800, font: 'display', color: 'dark' });
      cy += 24 + 28;
      if (c.explain) { explain = run(wrap(c.explain, inner, 19, false, 6), P, cy + 8 + 19 * 0.86, 19, 26, { color: 'dark2', weight: 500 }); cy += 8 + runH(explain); }
    }
    const r = { x: fx, y, w, h: cy + P };
    objects.push(mk(`c${ch.index}-check-${c.id}`, ch.index, r, { type: 'check', head, question, options, answer: c.answer, picked: c.picked, state: c.state, verdict, explain }, 4, { text: c.question, drawMs: 800 }));
    boxes.push({ id: `c${ch.index}-check-${c.id}`, rect: r, parent: null, kind: 'check' });
    y += r.h;
  }
  if (later.length) {
    y += m.gy;
    const items = later.map((n) => measureNode(n, mode, mode === 'narrow' && n.kind !== 'stat' && n.kind !== 'sum' ? W : null, fieldTone)).map((s2) => ({ ...s2, w: Math.min(W, s2.w) }));
    const sh = mode === 'narrow' ? { placed: stack(items, 0, 0, m.gy) } : shelf(items, W, m.gx, m.gy);
    sh.placed.forEach((p, k) => {
      const r = { x: fx + p.x, y: y + p.y, w: p.w, h: p.h };
      objects.push(mk(nodeId(ch.index, p.id), ch.index, r, p.block, 3, { n: placed.length + k, drawMs: 900 }));
      boxes.push({ id: nodeId(ch.index, p.id), rect: r, parent: null, kind: p.block.kind });
    });
    y += bottomOf(sh.placed);
  }
  const rect = { x: fx, y: fy, w: W, h: Math.ceil(Math.max(y, top) - fy) };
  return { rect, objects, boxes };
}

/** Where the next scene starts: scenes flow down the open board with a wide gap. */
export function nextFrameOrigin(prev: Rect | null, mode: LayoutMode = 'wide'): { x: number; y: number } {
  return prev ? { x: prev.x, y: prev.y + prev.h + (mode === 'narrow' ? 140 : FRAME_GAP) } : { x: 0, y: 0 };
}

/** The part of a scene the camera should show: the whole scene when it fits a screen-shaped window,
 * otherwise a window around `around` (the newest thing). Width always covers the scene. */
export function frameWindow(frame: Rect, around: Rect | null, mode: LayoutMode, aspect?: number | null): Rect {
  const pad = mode === 'narrow' ? 0 : 40;
  const f = { x: frame.x - pad, y: frame.y - pad, w: frame.w + 2 * pad, h: frame.h + 2 * pad };
  const maxH = f.w * (aspect && Number.isFinite(aspect) ? Math.min(2, Math.max(mode === 'wide' ? 0.42 : 0.3, aspect)) : mode === 'narrow' ? 1.3 : 0.5);
  if (f.h <= maxH || !around) return f.h <= maxH ? f : { ...f, h: maxH };
  const bottom = Math.min(f.y + f.h, Math.max(around.y + around.h + 40, f.y + maxH));
  const topY = Math.max(f.y, Math.min(around.y - 60, bottom - maxH));
  return { x: f.x, y: topY, w: f.w, h: Math.min(maxH, bottom - topY) };
}

/* ---------------- diagrams: one composed drawing per shape ---------------- */
const PALETTE: BlockTone[] = ['blue', 'green', 'yellow', 'pink', 'violet', 'cyan', 'orange', 'red'];
const center = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
/** Where the line from a box's centre toward (tx, ty) leaves the box, plus a small gap. */
function edgePoint(b: Rect, tx: number, ty: number, gap = 10): [number, number] {
  const [cx, cy] = center(b); const dx = tx - cx, dy = ty - cy;
  const k = Math.min(Math.abs(dx) > 0.01 ? (b.w / 2 + gap) / Math.abs(dx) : Infinity, Math.abs(dy) > 0.01 ? (b.h / 2 + gap) / Math.abs(dy) : Infinity);
  return [Math.round(cx + dx * k), Math.round(cy + dy * k)];
}
const pathLen = (pts: Array<[number, number]>) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
function pointAt(pts: Array<[number, number]>, f: number): [number, number] {
  let left = pathLen(pts) * f;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (left <= d) { const k = d ? left / d : 0; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]; } left -= d; }
  return pts[pts.length - 1];
}

/** Compose a diagram: equal tiles on a grid (or a ring), arrows between them ending at the tile edges, a label chip
 * on each arrow, never over a tile. Coordinates start at (0, 0). */
export function composeGraph(g: { shape: string; nodes: Array<{ id: string; label: string; draw: string | null; tone: string | null }>; links: Array<{ from: string; to: string; label: string }> }, maxW: number, mode: LayoutMode, tone: BlockTone, numbered = false): import('./types').GraphLayout {
  const wide = mode === 'wide';
  const n = g.nodes.length;
  const tones = [tone, ...PALETTE.filter((t) => t !== tone)];
  const toneOf = (i: number) => (g.nodes[i].tone as BlockTone | null) ?? tones[i % tones.length];
  const labelled = g.links.some((l) => l.label);
  type T = import('./types').GraphTile;
  // a box tile: drawing on top, label under it inside the tile
  const boxTile = (i: number, x: number, y: number, w: number, h: number): T => {
    const nd = g.nodes[i];
    const icon = nd.draw ? Math.round(Math.min(w, h) * 0.44) : 0;
    const size = wide ? 19 : 16;
    const lines = wrap(nd.label, w - 20, size, true, 2);
    const th = lines.length * size * 1.22;
    const top = nd.draw ? 16 + icon + 10 : (h - th) / 2;
    return { id: nd.id, x, y, w, h, tone: toneOf(i), num: numbered ? i + 1 : null, draw: nd.draw ? { id: nd.draw, x: x + (w - icon) / 2, y: y + 16, size: icon } : null,
      label: run(lines, x + w / 2, y + top + size * 0.86, size, Math.round(size * 1.22), { weight: 800, font: 'display', color: 'dark', anchor: 'middle' }) };
  };
  // a row tile (phones): drawing at the left, label beside it
  const rowTile = (i: number, x: number, y: number, w: number, h: number): T => {
    const nd = g.nodes[i];
    const icon = nd.draw ? h - 36 : 0;
    const lx = x + (nd.draw ? 18 + icon + 16 : 22) + (numbered ? 0 : 0);
    const lines = wrap(nd.label, x + w - lx - 14, 19, true, 2);
    return { id: nd.id, x, y, w, h, tone: toneOf(i), num: numbered ? i + 1 : null, draw: nd.draw ? { id: nd.draw, x: x + 18, y: y + 18, size: icon } : null,
      label: run(lines, lx, y + h / 2 - (lines.length * 23) / 2 + 19 * 0.86, 19, 23, { weight: 800, font: 'display', color: 'dark' }) };
  };
  const tiles: T[] = []; const arrows: import('./types').GraphArrow[] = [];
  const idx = new Map(g.nodes.map((nd, i) => [nd.id, i]));
  const tileOf = (id: string) => tiles.find((t) => t.id === id)!;
  const straight = (a: T, b: T): Array<[number, number]> => { const [bx, by] = center(b), [ax, ay] = center(a); return [edgePoint(a, bx, by), edgePoint(b, ax, ay, 12)]; };
  let W = 0, H = 0;
  const shape = g.shape;
  const TW = wide ? 176 : 132, TH = wide ? 164 : 126;

  if (shape === 'layers') {
    // flat bands, the first thing at the bottom
    const bh = wide ? 84 : 76, gap = 12, w = Math.min(maxW, wide ? 760 : maxW);
    g.nodes.forEach((nd, i) => {
      const y = (n - 1 - i) * (bh + gap);
      const icon = nd.draw ? bh - 30 : 0;
      const lx = nd.draw ? 22 + icon + 18 : 26;
      const lines = wrap(nd.label, w - lx - 20, wide ? 22 : 19, true, 2);
      tiles.push({ id: nd.id, x: 0, y, w, h: bh, tone: toneOf(i), num: null, band: true, draw: nd.draw ? { id: nd.draw, x: 22, y: y + 15, size: icon } : null,
        label: run(lines, lx, y + bh / 2 - (lines.length * 26) / 2 + (wide ? 22 : 19) * 0.86, wide ? 22 : 19, 26, { weight: 800, font: 'display', color: 'dark' }) });
    });
    W = w; H = n * (bh + gap) - gap;
  } else if ((shape === 'flow' || shape === 'chain') && !wide) {
    // phones: one column of row tiles, arrows straight down between them
    const w = Math.min(maxW, 340), h = 96, gap = labelled ? 78 : 58;
    g.nodes.forEach((_, i) => tiles.push(rowTile(i, 0, i * (h + gap), w, h)));
    W = w; H = n * (h + gap) - gap;
    for (const l of g.links) { const a = tileOf(l.from), b = tileOf(l.to); arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null }); }
  } else if (shape === 'flow' || shape === 'chain') {
    // left to right in rows; a row that is full turns down into the next row
    const GX = labelled ? 128 : 96, GY = labelled ? 120 : 96;
    const per = Math.max(2, Math.min(5, Math.floor((maxW + GX) / (TW + GX))));
    g.nodes.forEach((_, i) => { const r = Math.floor(i / per), c = i % per; tiles.push(boxTile(i, c * (TW + GX), r * (TH + GY), TW, TH)); });
    W = Math.min(n, per) * (TW + GX) - GX; H = Math.ceil(n / per) * (TH + GY) - GY;
    for (const l of g.links) {
      const a = tileOf(l.from), b = tileOf(l.to);
      if (Math.abs(a.y - b.y) < 1 || Math.abs(a.x - b.x) < 1) arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null });
      else { // elbow through the gap between the rows
        const midY = Math.round(Math.max(a.y, b.y) - GY / 2 + (a.y > b.y ? 0 : 0));
        const [ax] = center(a), [bx] = center(b);
        const down = b.y > a.y;
        const y0 = down ? a.y + a.h + 10 : a.y - 10, y1 = down ? b.y - 12 : b.y + b.h + 12;
        const my = down ? a.y + a.h + GY / 2 : b.y + b.h + GY / 2;
        arrows.push({ from: l.from, to: l.to, points: [[ax, y0], [ax, Math.round(my)], [bx, Math.round(my)], [bx, y1]], label: null });
        void midY;
      }
    }
  } else if (shape === 'tree' && !wide) {
    // phones: the root on top, the rest down a rail with a short arrow into each
    const w = Math.min(maxW, 320), h = 90, gap = 22, indent = 56;
    const root = idx.get(g.links[0]?.from ?? g.nodes[0].id) ?? 0;
    tiles.push(rowTile(root, 0, 0, w, h));
    let y = h + 34;
    g.nodes.forEach((_, i) => { if (i === root) return; tiles.push(rowTile(i, indent, y, Math.min(w, maxW - indent), h)); y += h + gap; });
    W = Math.max(w, Math.min(w, maxW - indent) + indent); H = y - gap;
    const rx = 26;
    for (const l of g.links) {
      const a = tileOf(l.from), b = tileOf(l.to);
      if (a === tiles[0]) arrows.push({ from: l.from, to: l.to, points: [[rx, a.y + a.h + 8], [rx, Math.round(b.y + b.h / 2)], [b.x - 12, Math.round(b.y + b.h / 2)]], label: null });
      else arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null });
    }
  } else if (shape === 'tree') {
    // levels from the root down; each parent's arrows drop to a bus and down into each child
    const indeg = new Map(g.nodes.map((nd) => [nd.id, 0]));
    g.links.forEach((l) => indeg.set(l.to, (indeg.get(l.to) ?? 0) + 1));
    const roots = g.nodes.filter((nd) => !indeg.get(nd.id)).map((nd) => nd.id);
    const level = new Map<string, number>();
    const queue = (roots.length ? roots : [g.nodes[0].id]).map((id) => { level.set(id, 0); return id; });
    while (queue.length) { const id = queue.shift()!; for (const l of g.links) if (l.from === id && !level.has(l.to)) { level.set(l.to, level.get(id)! + 1); queue.push(l.to); } }
    g.nodes.forEach((nd) => { if (!level.has(nd.id)) level.set(nd.id, 1); });
    const levels: string[][] = [];
    g.nodes.forEach((nd) => { const lv = level.get(nd.id)!; (levels[lv] ??= []).push(nd.id); });
    const rowsOut = levels.filter(Boolean);
    const maxCount = Math.max(...rowsOut.map((r) => r.length));
    const GX = Math.max(28, Math.min(72, (maxW - maxCount * TW) / Math.max(1, maxCount - 1)));
    const tw = maxCount * TW + (maxCount - 1) * GX > maxW ? Math.floor((maxW - (maxCount - 1) * 28) / maxCount) : TW;
    const GY = labelled ? 132 : 108;
    const fullW = Math.min(maxW, maxCount * tw + (maxCount - 1) * GX);
    rowsOut.forEach((row, r) => { const rw = row.length * tw + (row.length - 1) * GX; row.forEach((id, c) => tiles.push(boxTile(idx.get(id)!, (fullW - rw) / 2 + c * (tw + GX), r * (TH + GY), tw, TH))); });
    W = fullW; H = rowsOut.length * (TH + GY) - GY;
    for (const l of g.links) {
      const a = tileOf(l.from), b = tileOf(l.to);
      const [ax] = center(a), [bx] = center(b);
      if (b.y > a.y) { const by = Math.round(a.y + a.h + (GY / 2)); arrows.push({ from: l.from, to: l.to, points: Math.abs(ax - bx) < 2 ? [[ax, a.y + a.h + 10], [bx, b.y - 12]] : [[ax, a.y + a.h + 10], [ax, by], [bx, by], [bx, b.y - 12]], label: null }); }
      else arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null });
    }
  } else {
    // cycle and hub: a ring of equal tiles (the hub's centre tile in the middle)
    const hubId = shape === 'hub' ? (() => { const cnt = new Map<string, number>(); g.links.forEach((l) => { cnt.set(l.from, (cnt.get(l.from) ?? 0) + 1); cnt.set(l.to, (cnt.get(l.to) ?? 0) + 1); }); return [...g.nodes].sort((a, b) => (cnt.get(b.id) ?? 0) - (cnt.get(a.id) ?? 0))[0].id; })() : null;
    const ring = g.nodes.filter((nd) => nd.id !== hubId);
    const k = ring.length;
    const step = (2 * Math.PI) / Math.max(1, k);
    // room between neighbours for an arrow and its label: wider rings on wide boards
    const spread = wide ? 2.0 : 1.6;
    let r = k <= 1 ? 0 : k === 2 ? TW * (wide ? 1.25 : 0.95) : (Math.max(TW, TH) * spread) / (2 * Math.sin(step / 2));
    if (hubId) r = Math.max(r, Math.max(TW, TH) * (wide ? 1.9 : 1.45));
    const fits = 2 * r + TW <= maxW;
    if (!fits) {
      // too wide for this screen: a column with arrows down, and one arrow back up the left for a cycle
      const w = Math.min(maxW - 48, 320), h = 92, gap = 54;
      const order = hubId ? [hubId, ...ring.map((nd) => nd.id)] : g.nodes.map((nd) => nd.id);
      order.forEach((id, i) => tiles.push(rowTile(idx.get(id)!, 48, i * (h + gap), w, h)));
      W = maxW; H = order.length * (h + gap) - gap;
      for (const l of g.links) {
        const a = tileOf(l.from), b = tileOf(l.to);
        const ia = order.indexOf(l.from), ib = order.indexOf(l.to);
        if (ib === ia + 1) arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null });
        else if (hubId && ia === 0) arrows.push({ from: l.from, to: l.to, points: [[24, a.y + a.h / 2], [24, Math.round(b.y + b.h / 2)], [b.x - 12, Math.round(b.y + b.h / 2)]], label: null });
        else arrows.push({ from: l.from, to: l.to, points: [[a.x - 8, Math.round(a.y + a.h / 2)], [12, Math.round(a.y + a.h / 2)], [12, Math.round(b.y + b.h / 2)], [b.x - 12, Math.round(b.y + b.h / 2)]], label: null });
      }
    } else {
      const cx = r + TW / 2, cy = r + TH / 2;
      if (hubId) tiles.push(boxTile(idx.get(hubId)!, cx - TW / 2, cy - TH / 2, TW, TH));
      ring.forEach((nd, i) => { const t = -Math.PI / 2 + i * step; tiles.push(boxTile(idx.get(nd.id)!, cx + r * Math.cos(t) - TW / 2, cy + r * Math.sin(t) - TH / 2, TW, TH)); });
      W = 2 * r + TW; H = 2 * r + TH;
      for (const l of g.links) {
        const a = tileOf(l.from), b = tileOf(l.to);
        if (shape === 'hub' || a.id === hubId || b.id === hubId) { arrows.push({ from: l.from, to: l.to, points: straight(a, b), label: null }); continue; }
        // a clean arc along the ring from one tile to the next, cut back to the tile edges
        const [ax, ay] = center(a), [bx, by] = center(b);
        let t0 = Math.atan2(ay - cy, ax - cx), t1 = Math.atan2(by - cy, bx - cx);
        while (t1 <= t0) t1 += 2 * Math.PI;
        if (t1 - t0 > Math.PI * 1.5 && k > 2) { [t0, t1] = [t1 - 2 * Math.PI, t0]; }
        const pts: Array<[number, number]> = [];
        const inA = (p: [number, number]) => inter({ x: p[0], y: p[1], w: 0, h: 0 }, a, 12), inB = (p: [number, number]) => inter({ x: p[0], y: p[1], w: 0, h: 0 }, b, 14);
        for (let q = 0; q <= 160; q++) { const t = t0 + ((t1 - t0) * q) / 160; const p: [number, number] = [Math.round(cx + r * Math.cos(t)), Math.round(cy + r * Math.sin(t))]; if (!inA(p) && !inB(p)) pts.push(p); }
        if (pts.length >= 2) arrows.push({ from: l.from, to: l.to, points: pts, label: null });
      }
    }
  }
  // a label chip on each arrow, at its middle, never over a tile or another chip
  const chips: Rect[] = [];
  for (const a of arrows) {
    const l = g.links.find((x) => x.from === a.from && x.to === a.to);
    if (!l?.label || a.points.length < 2) continue;
    // in a flow the chip must fit the gap between two tiles, so it wraps to two short lines
    const size = 15, lines = wrap(l.label, wide && (shape === 'flow' || shape === 'chain') ? 104 : wide ? 150 : 130, size, true, 2);
    const cw = Math.ceil(Math.max(...lines.map((t) => textW(t, size, true)))) + 16, ch = lines.length * 18 + 8;
    // beside the arrow first (above a level arrow, right of an upright one) so the line stays visible; on it only as a last try
    const spots: Array<[number, number]> = [];
    for (const f of [0.5, 0.42, 0.58, 0.34, 0.66]) {
      const [px, py] = pointAt(a.points, f), [qx, qy] = pointAt(a.points, Math.min(1, f + 0.02));
      const level = Math.abs(qy - py) <= Math.abs(qx - px);
      if (level) spots.push([px, py - ch / 2 - 8], [px, py + ch / 2 + 8]); else spots.push([px + cw / 2 + 10, py], [px - cw / 2 - 10, py]);
    }
    for (const f of [0.5, 0.42, 0.58]) spots.push(pointAt(a.points, f));
    for (const [px, py] of spots) {
      const box = { x: Math.round(px - cw / 2), y: Math.round(py - ch / 2), w: cw, h: ch };
      if (tiles.some((t) => inter(box, t, 4)) || chips.some((c) => inter(box, c, 4)) || box.x < -4 || box.x + box.w > Math.max(W, maxW) + 4) continue;
      a.label = { ...run(lines, px, box.y + 4 + size * 0.86, size, 18, { weight: 700, anchor: 'middle', color: 'text' }), box };
      chips.push(box); break;
    }
  }
  // the composition may poke out by an arrow or a chip: shift everything to start at (0, 0)
  const all: Rect[] = [...tiles, ...arrows.flatMap((a) => a.points.map(([x, y]) => ({ x, y, w: 0, h: 0 }))), ...chips];
  const minX = Math.min(0, ...all.map((b) => b.x)), minY = Math.min(0, ...all.map((b) => b.y));
  const maxX = Math.max(W, ...all.map((b) => b.x + b.w)), maxY = Math.max(H, ...all.map((b) => b.y + b.h));
  if (minX < 0 || minY < 0) {
    const dx = -minX, dy = -minY;
    for (const t of tiles) { t.x += dx; t.y += dy; if (t.draw) { t.draw.x += dx; t.draw.y += dy; } t.label = { ...t.label, x: t.label.x + dx, y: t.label.y + dy }; }
    for (const a of arrows) { a.points = a.points.map(([x, y]) => [x + dx, y + dy]); if (a.label) a.label = { ...a.label, x: a.label.x + dx, y: a.label.y + dy, box: { ...a.label.box, x: a.label.box.x + dx, y: a.label.box.y + dy } }; }
  }
  return { w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY), shape, tiles, arrows };
}
