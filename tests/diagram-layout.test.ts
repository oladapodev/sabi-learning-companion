import { describe, expect, it } from 'vitest';
import { composeGraph, layoutChapter, type ChapterModel, type LayoutMode } from '../src/board/classLayout';
import { createClassState, validateClassBeat, SHAPES, type ClassNode } from '../shared/diagram.mjs';
import { graphCues } from '../src/engine/sceneDirector';
import type { Rect } from '../src/board/types';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WORDS = ['Sea', 'Cloud', 'Rain', 'Buy stock', 'Customer pays', 'Your bank account', 'Roots', 'Leaves', 'Mosquito bites', 'Fever', 'Internationalisation', 'A very long label here'];
const DRAWS = ['cloud', 'rain', 'money', 'bank', null, 'person', 'mosquito', 'market-stall', null];
const inside = (p: [number, number], b: Rect, shrink = 3) => p[0] > b.x + shrink && p[0] < b.x + b.w - shrink && p[1] > b.y + shrink && p[1] < b.y + b.h - shrink;
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function randomGraph(r: () => number, shape: string) {
  const n = 2 + Math.floor(r() * 6);
  const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: WORDS[Math.floor(r() * WORDS.length)], draw: DRAWS[Math.floor(r() * DRAWS.length)], tone: null }));
  const links = shape === 'layers' ? [] : shape === 'tree' || shape === 'hub' ? nodes.slice(1).map((x) => ({ from: 'n0', to: x.id, label: r() < 0.5 ? WORDS[Math.floor(r() * 5)] : '' }))
    : nodes.slice(1).map((x, i) => ({ from: nodes[i].id, to: x.id, label: r() < 0.5 ? 'then' : '' })).concat(shape === 'cycle' ? [{ from: nodes[n - 1].id, to: 'n0', label: '' }] : []);
  return { shape, nodes, links };
}

describe('diagrams: one composed drawing per shape', () => {
  for (const mode of ['wide', 'narrow'] as LayoutMode[]) for (const shape of SHAPES) {
    it(`${shape} (${mode}): equal tiles that never overlap, arrows between them that never cross a tile, chips clear of tiles`, () => {
      const r = rng(shape.length * 31 + (mode === 'wide' ? 1 : 2));
      const maxW = mode === 'wide' ? 1240 : 460;
      for (let k = 0; k < 120; k++) {
        const g = randomGraph(r, shape);
        const gl = composeGraph(g, maxW, mode, 'blue');
        expect(gl.tiles).toHaveLength(g.nodes.length);
        expect(gl.w).toBeLessThanOrEqual(maxW + 1);
        for (let i = 0; i < gl.tiles.length; i++) for (let j = i + 1; j < gl.tiles.length; j++) expect(hit(gl.tiles[i], gl.tiles[j]), `${shape} tiles ${i} ${j}`).toBe(false);
        if (shape !== 'layers') { const sizes = new Set(gl.tiles.map((t) => `${t.w}x${t.h}`)); expect(sizes.size, 'tiles are equal (a root row may differ on phones)').toBeLessThanOrEqual(2); }
        for (const a of gl.arrows) {
          const crossing: string[] = [];
          for (let s = 0; s + 1 < a.points.length; s++) for (let q = 0; q <= 8; q++) {
            const p: [number, number] = [a.points[s][0] + (a.points[s + 1][0] - a.points[s][0]) * q / 8, a.points[s][1] + (a.points[s + 1][1] - a.points[s][1]) * q / 8];
            for (const t of gl.tiles) if (inside(p, t)) crossing.push(`${a.from}>${a.to} crosses ${t.id}`);
          }
          expect(crossing, shape).toEqual([]);
          const end = a.points[a.points.length - 1], target = gl.tiles.find((t) => t.id === a.to)!;
          const dist = Math.max(target.x - end[0], end[0] - (target.x + target.w), target.y - end[1], end[1] - (target.y + target.h));
          expect(dist, `${shape} arrow ends at the edge of its tile`).toBeLessThanOrEqual(20);
          if (a.label) { for (const t of gl.tiles) expect(hit(a.label.box, t), `${shape} chip over a tile`).toBe(false); }
        }
        const chips = gl.arrows.map((a) => a.label?.box).filter((b): b is Rect => !!b);
        for (let i = 0; i < chips.length; i++) for (let j = i + 1; j < chips.length; j++) expect(hit(chips[i], chips[j])).toBe(false);
      }
    });
  }
  it('validates diagrams: ids, link endpoints, limits, derived links, and which tiles a beat shows', () => {
    const st = createClassState();
    const b = validateClassBeat({ chapter: 'Rain', say: 'Look.', add: { nodes: [{ id: 'd', kind: 'diagram', shape: 'cycle', nodes: [{ id: 'sea', label: 'Sea', draw: 'sea' }, { id: 'cloud', label: 'Cloud', draw: 'cloud' }, { id: 'cloud', label: 'Again' }, { id: 'Bad Id', label: 'x' }, { id: 'rain', label: 'Rain', draw: 'unicorn' }, ...Array.from({ length: 9 }, (_, i) => ({ id: `x${i}`, label: 'More' }))], links: [] }] }, show: ['sea', 'nope'] }, st)!;
    const g = b.nodes[0].graph!;
    expect(g.nodes.map((x) => x.id).slice(0, 3)).toEqual(['sea', 'cloud', 'rain']); expect(g.nodes.length).toBeLessThanOrEqual(7);
    expect(g.nodes[0].draw).toBe('wave'); expect(g.nodes[2].draw).toBe(null);
    expect(g.links.at(-1)).toEqual({ from: g.nodes.at(-1)!.id, to: 'sea', label: '' }); // a cycle goes round
    expect(b.show).toEqual(['sea']);
    const b2 = validateClassBeat({ chapter: 'Rain', say: 'Then.', focus: 'cloud' }, st)!;
    expect(b2.show).toEqual(['cloud']); expect(b2.focus).toBe('d');
    const bad = validateClassBeat({ chapter: 'X', say: 'x', add: { nodes: [{ id: 'one', kind: 'diagram', label: 'Lonely', nodes: [{ id: 'a', label: 'A' }], links: [{ from: 'a', to: 'zz' }] }] } }, createClassState())!;
    expect(bad.nodes[0].kind).toBe('point'); // fewer than two things is not a diagram
  });
  it('a diagram cleaned by the server survives the second check in the browser (and a saved class)', () => {
    const server = validateClassBeat({ chapter: 'Banks', say: 'Look.', add: { nodes: [{ id: 'd', kind: 'diagram', shape: 'chain', nodes: [{ id: 'a', label: 'Your bank' }, { id: 'b', label: 'My bank' }], links: [{ from: 'a', to: 'b', label: 'pays' }] }] }, show: ['a'] }, createClassState())!;
    const client = validateClassBeat(JSON.parse(JSON.stringify(server)), createClassState(), { trustMedia: true })!;
    expect(client.nodes[0].kind).toBe('diagram'); expect(client.nodes[0].graph).toEqual(server.nodes[0].graph); expect(client.show).toEqual(['a']);
  });
  it('builds a diagram one tile at a time, in the order the beats name them, then shows it whole', () => {
    const node: ClassNode = { id: 'd', kind: 'diagram', label: '', detail: '', tone: 'blue', step: null, icon: null, brand: null, visual: null, motion: null, graph: { shape: 'flow', nodes: [{ id: 'a', label: 'A', draw: null, tone: null }, { id: 'b', label: 'B', draw: null, tone: null }, { id: 'c', label: 'C', draw: null, tone: null }], links: [{ from: 'a', to: 'b', label: '' }, { from: 'b', to: 'c', label: '' }] } };
    const ch = (shown?: string[]): ChapterModel => ({ index: 0, title: 'T', heading: 'T', layout: 'flow', origin: { x: 0, y: 0 }, nodes: [node], edges: [], checks: [], notes: [], shown: shown ? { d: shown } : undefined });
    const obj = (shown?: string[]) => layoutChapter(ch(shown), 'wide').objects.find((o) => o.id === 'c0-n-d')!;
    const first = graphCues(obj(['a']), null);
    expect(first.map((c) => (c.object.block as any).graph.shown)).toEqual([['a']]); expect(first[0].patch).toBe(false);
    const next = graphCues(obj(['a', 'c', 'b']), ['a']);
    expect(next.map((c) => (c.object.block as any).graph.shown)).toEqual([['a', 'c'], ['a', 'c', 'b']]); expect(next.every((c) => c.patch)).toBe(true);
    expect(next[0].pointer.mode).toBe('draw'); expect(next[0].after?.mode).toBe('point');
    expect((obj().block as any).graph.shown).toEqual(['a', 'b', 'c']); // a saved class shows it whole
  });
  it('puts the diagram on top, full width, and the written points under it as plain lines', () => {
    const node: ClassNode = { id: 'd', kind: 'diagram', label: '', detail: '', tone: 'blue', step: null, icon: null, brand: null, visual: null, motion: null, graph: { shape: 'flow', nodes: [{ id: 'a', label: 'A', draw: 'cloud', tone: null }, { id: 'b', label: 'B', draw: null, tone: null }], links: [{ from: 'a', to: 'b', label: '' }] } };
    const pt: ClassNode = { id: 'p', kind: 'point', label: 'L', detail: 'A sentence under the diagram.', tone: 'green', step: null, icon: null, brand: null, visual: null, motion: null };
    const lay = layoutChapter({ index: 0, title: 'T', heading: 'T', layout: 'flow', origin: { x: 0, y: 0 }, nodes: [pt, node], edges: [], checks: [], notes: [] }, 'wide');
    const d = lay.objects.find((o) => o.id === 'c0-n-d')!, p = lay.objects.find((o) => o.id === 'c0-n-p')!;
    expect(d.y).toBeLessThan(p.y); expect(p.block?.type === 'node' && p.block.kind).toBe('desc');
    expect(JSON.stringify(p.block)).not.toContain('"fills"');
  });
});
