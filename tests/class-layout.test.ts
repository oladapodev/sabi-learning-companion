import { describe, expect, it } from 'vitest';
import { createClassState, validateClassBeat, LAYOUTS, type ClassNode, type SceneLayout } from '../shared/diagram.mjs';
import { layoutChapter, nextFrameOrigin, frameWindow, frameWidth, textW, wrap, type ChapterModel, type LaidBox, type LayoutMode } from '../src/board/classLayout';
import type { Rect } from '../src/board/types';

// Small deterministic PRNG so failures are reproducible.
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WORDS = ['water', 'light', 'Photosynthesis', 'bank', 'interest', 'repayment', 'monthly', 'the', 'a', 'carbon dioxide', 'cloud', 'Kemi', 'oven', 'savings', 'rain', 'risk', 'of', 'and', 'falls', 'into', 'sugar', 'energy', 'Internationalisation', 'x', '₦5,000'];
const KINDS = ['point', 'point', 'point', 'card', 'step', 'person', 'image', 'sum', 'stat', 'table', 'list', 'code', 'recap', 'draw', 'draw', 'draw', 'chart', 'pie', 'line', 'diagram', 'diagram'];
const DRAWS = ['mango', 'money', 'house', 'rain', 'plant', 'heart', 'bus', 'cooking-pot', 'piggy-bank', 'virus'];
const TONES = ['blue', 'green', 'yellow', 'red', 'violet', 'pink', 'cyan', 'orange'];

function randomChapter(r: () => number, index: number, origin: { x: number; y: number }): ChapterModel {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const words = (min: number, max: number) => Array.from({ length: min + Math.floor(r() * (max - min + 1)) }, () => pick(WORDS)).join(' ');
  const state = createClassState();
  const layout = pick(LAYOUTS) as SceneLayout;
  const raw: any[] = [];
  const count = 1 + Math.floor(r() * 7);
  for (let i = 0; i < count; i++) {
    const kind = pick(KINDS);
    const node: any = { id: `n${i}`, kind, label: words(1, 4), detail: r() < 0.8 ? words(3, 14) : '', tone: pick(TONES), step: layout === 'steps' && r() < 0.8 ? i + 1 : undefined, icon: r() < 0.2 ? 'leaf' : undefined, visual: r() < 0.15 ? 'sun' : undefined, look: pick(['woman', 'man', 'girl', 'boy', 'elder']) };
    if (kind === 'image') { node.image = 'leaf'; if (r() < 0.8) node.media = { url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Leaf.jpg/500px-Leaf.jpg', width: 500, height: Math.round(200 + r() * 500), title: 'Leaf', credit: 'Someone · CC BY-SA 4.0', license: 'CC BY-SA 4.0', page: null }; else node.motion = 'water-cycle'; }
    if (kind === 'table') { const cols = 1 + Math.floor(r() * 4); node.columns = Array.from({ length: cols }, () => words(1, 2)); node.rows = Array.from({ length: 1 + Math.floor(r() * 5) }, () => Array.from({ length: cols }, () => r() < 0.5 ? String(Math.round(r() * 100000)) : words(1, 3))); }
    if (kind === 'list' || kind === 'recap') node.items = Array.from({ length: 1 + Math.floor(r() * 5) }, () => words(2, 10));
    if (kind === 'sum') node.lines = Array.from({ length: 2 + Math.floor(r() * 4) }, () => `₦${Math.round(r() * 9000)} × 0.${Math.floor(r() * 9)} = ₦${Math.round(r() * 5000)}`);
    if (kind === 'code') node.code = Array.from({ length: 1 + Math.floor(r() * 8) }, () => words(1, 9)).join('\n');
    if (kind === 'stat') node.value = pick(['₦200,000', '6 CO2', '21%', '37 °C', '1,234,567']);
    if (kind === 'draw') { node.draw = pick(DRAWS); if (r() < 0.4) node.count = 1 + Math.floor(r() * 20); else if (r() < 0.5) node.parts = Array.from({ length: 1 + Math.floor(r() * 4) }, () => words(1, 3)); }
    if (kind === 'diagram') { node.shape = pick(['flow', 'cycle', 'tree', 'hub', 'layers', 'chain']); node.nodes = Array.from({ length: 2 + Math.floor(r() * 6) }, (_, k) => ({ id: `g${i}x${k}`, label: words(1, 3), draw: pick([...DRAWS, null]) })); if (r() < 0.5) node.links = node.nodes.slice(1).map((g: any, k: number) => ({ from: node.nodes[k].id, to: g.id, label: r() < 0.5 ? words(1, 2) : '' })); }
    if (kind === 'chart') { node.unit = pick(['₦', 'kg', '', '%']); node.bars = Array.from({ length: 2 + Math.floor(r() * 5) }, () => ({ label: words(1, 3), value: Math.round(r() * 90000) })); }
    if (kind === 'pie') node.slices = Array.from({ length: 2 + Math.floor(r() * 4) }, () => ({ label: words(1, 3), value: 1 + Math.round(r() * 9) }));
    if (kind === 'line') { const min = Math.round(r() * 10), max = min + 1 + Math.round(r() * 100); node.min = min; node.max = max; node.marks = Array.from({ length: Math.floor(r() * 7) }, () => ({ at: min + Math.round(r() * (max - min)), label: words(1, 2) })); }
    raw.push(node);
  }
  const ids = raw.map((n) => n.id);
  const edges = Array.from({ length: Math.floor(r() * 4) }, () => ({ from: pick(ids), to: pick(ids), label: r() < 0.8 ? words(1, 3) : '' }));
  const title = (r() < 0.6 ? 'What is *' + pick(WORDS) + '*?' : words(2, 9));
  const chapter: ChapterModel = { index, title: title.replace(/\*/g, ''), heading: title, layout, origin, nodes: [], edges: [], checks: [], notes: [] };
  const beats = 1 + Math.floor(r() * 3);
  for (let b = 0; b < beats; b++) {
    const slice = raw.slice(Math.floor(b * raw.length / beats), Math.floor((b + 1) * raw.length / beats));
    const beat = validateClassBeat({ say: 'Some speech.', chapter: title, layout, add: { nodes: slice, edges: b === beats - 1 ? edges : [] } }, state, { trustMedia: true });
    if (!beat) continue;
    chapter.layout = state.layout;
    chapter.nodes.push(...beat.nodes as ClassNode[]); chapter.edges.push(...beat.edges);
  }
  if (r() < 0.4) chapter.checks.push({ id: 'k1', question: words(4, 20), options: [words(1, 5), words(1, 8), words(1, 3)], answer: Math.floor(r() * 3), explain: words(5, 30), picked: r() < 0.5 ? Math.floor(r() * 3) : null, state: pick(['waiting', 'answered', 'skipped']) as any, after: Math.floor(r() * (chapter.nodes.length + 1)) });
  return chapter;
}

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const inside = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
function overlaps(boxes: LaidBox[]) {
  const bad: string[] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (hit(boxes[i].rect, boxes[j].rect)) bad.push(`${boxes[i].id} × ${boxes[j].id}`);
  return bad;
}

describe('open board layout', () => {
  for (const mode of ['wide', 'narrow'] as LayoutMode[]) {
    it(`never overlaps headings, blocks, labels or checks, and scenes never touch (${mode}, 400 random classes)`, () => {
      const r = rng(mode === 'wide' ? 7 : 11);
      let labels = 0, edgeCount = 0, dropped = 0, layouts = new Set<string>();
      for (let k = 0; k < 400; k++) {
        let prev: Rect | null = null; const scenes: Rect[] = [];
        for (let c = 0; c < 1 + Math.floor(r() * 3); c++) {
          const ch = randomChapter(r, c, nextFrameOrigin(prev, mode));
          layouts.add(ch.layout);
          const lay = layoutChapter(ch, mode);
          expect(overlaps(lay.boxes), `class ${k} scene ${c} (${ch.layout})`).toEqual([]);
          for (const b of lay.boxes) expect(inside(b.rect, lay.rect), `${b.id} inside its scene (class ${k}, ${ch.layout})`).toBe(true);
          for (const o of lay.objects) if (o.block?.type !== 'edge') expect(o.x + o.w, `${o.id} fits the scene width`).toBeLessThanOrEqual(lay.rect.x + frameWidth(mode) + 0.5);
          for (const f of scenes) expect(hit(f, lay.rect)).toBe(false);
          // no frames, surfaces or notes columns: only headings, blocks, connectors and checks
          expect(lay.objects.every((o) => ['heading', 'node', 'edge', 'check'].includes(o.block!.type))).toBe(true);
          scenes.push(lay.rect); prev = lay.rect;
          labels += lay.boxes.filter((b) => b.kind === 'label').length;
          const edges = lay.objects.filter((o) => o.block?.type === 'edge' && o.text !== undefined); edgeCount += edges.length; dropped += edges.filter((o) => o.text && o.block?.type === 'edge' && !o.block.label).length;
        }
      }
      expect(layouts.size).toBeGreaterThanOrEqual(mode === 'wide' ? 5 : 3);
      if (mode === 'wide') expect(labels).toBeGreaterThan(5);
      expect(dropped / Math.max(1, edgeCount)).toBeLessThan(0.1);
    });
  }
  it('puts the picture first and large, on alternating sides, and sends cycles round', () => {
    const pt = (id: string): ClassNode => ({ id, kind: 'point', label: 'Point', detail: 'A written point about it.', tone: 'blue', step: null, icon: null, brand: null, visual: null, motion: null });
    const draw: ClassNode = { ...pt('pic'), kind: 'draw', draw: 'mango', label: 'A mango', detail: '' };
    const scene = (index: number, layout: SceneLayout, nodes: ClassNode[]): ChapterModel => ({ index, title: 'T', heading: 'T', layout, origin: { x: 0, y: 0 }, nodes, edges: [], checks: [], notes: [] });
    const a = layoutChapter(scene(0, 'flow', [pt('a'), pt('b'), draw]), 'wide');
    const b = layoutChapter(scene(1, 'flow', [pt('a'), pt('b'), draw]), 'wide');
    const pic = (l: ReturnType<typeof layoutChapter>, i: number) => l.objects.find((o) => o.id === `c${i}-n-pic`)!;
    const text = (l: ReturnType<typeof layoutChapter>, i: number) => l.objects.find((o) => o.id === `c${i}-n-a`)!;
    expect(pic(a, 0).x).toBeLessThan(text(a, 0).x); // scene 1: picture on the left
    expect(pic(b, 1).x).toBeGreaterThan(text(b, 1).x); // scene 2: picture on the right
    expect(pic(a, 0).w).toBeGreaterThan(300); expect(pic(a, 0).n).toBe(0); // large, and drawn first
    const cyc = layoutChapter(scene(0, 'cycle', [pt('a'), pt('b'), pt('c'), pt('d')]), 'wide');
    expect(cyc.objects.filter((o) => o.id.startsWith('c0-cyc-'))).toHaveLength(4);
    const phone = layoutChapter(scene(0, 'flow', [pt('a'), draw]), 'narrow');
    expect(phone.objects.find((o) => o.id === 'c0-n-pic')!.y).toBeLessThan(phone.objects.find((o) => o.id === 'c0-n-a')!.y);
  });
  it('keeps a phone scene narrow enough to read at 390 px', () => {
    const w = frameWidth('narrow');
    expect((390 - 20) / w).toBeGreaterThan(0.75);
    const win = frameWindow({ x: 0, y: 0, w, h: 3000 }, { x: 20, y: 1800, w: 420, h: 200 }, 'narrow', 1.1);
    expect(win.w).toBe(w); expect(win.y).toBeLessThanOrEqual(1800); expect(win.y + win.h).toBeGreaterThanOrEqual(2000);
  });
  it('wraps text to its width and keeps *key word* marks balanced on every line', () => {
    for (const line of wrap('Photosynthesis turns light energy into stored sugar', 200, 18)) expect(textW(line, 18)).toBeLessThanOrEqual(200);
    expect(wrap('a very long sentence that keeps going and going and going on', 120, 16, false, 2).at(-1)).toMatch(/…$/);
    for (const l of wrap('How does a *bank loan* really work for you', 160, 34, true, 6, true)) expect((l.match(/\*/g) ?? []).length % 2).toBe(0);
  });
  it('writes the heading on the canvas and draws a steps scene as a numbered flow diagram with the sentences under it', () => {
    const node = (id: string, step: number): ClassNode => ({ id, kind: 'point', label: `Step ${step}`, detail: 'Water rises as vapour.', tone: 'blue', step, icon: null, brand: null, visual: null, motion: null });
    const lay = layoutChapter({ index: 0, title: 'How rain forms', heading: 'How *rain* forms', layout: 'steps', origin: { x: 0, y: 0 }, nodes: [node('a', 1), node('b', 2), node('c', 3)], edges: [], checks: [], notes: [] }, 'wide', 'green');
    const head = lay.objects.find((o) => o.id === 'c0-head')!;
    expect(head.block?.type === 'heading' && head.block.title.lines.join(' ')).toContain('*rain*');
    const flow = lay.objects.find((o) => o.id === 'c0-n-_steps')!;
    const g = flow.block?.type === 'node' ? flow.block.graph! : null;
    expect(g!.tiles.map((t) => t.num)).toEqual([1, 2, 3]); expect(g!.arrows).toHaveLength(2);
    // the arrows run between the tiles on their centre line, not down the side
    for (const a of g!.arrows) expect(a.points[0][1]).toBe(a.points[1][1]);
    const lines = lay.objects.filter((o) => o.block?.type === 'node' && o.block.kind === 'desc');
    expect(lines.map((o) => (o.block as any).marker.n)).toEqual([1, 2, 3]);
    expect(lines.every((o) => o.y > flow.y + flow.h)).toBe(true);
    expect(JSON.stringify(lay.objects)).not.toMatch(/stroke|outline|badges/);
  });
});
