import type { BoardObject } from '../board/types';

export interface DrawingCue { object: BoardObject; holdMs: number }

/** New ink only. Existing objects stay on the board, and links follow their endpoints.
 * The final conclusion is deliberately withheld until the construction is finished. */
export function directScene(next: BoardObject[], previous: BoardObject[]): DrawingCue[] {
  const old = new Map(previous.map(o => [o.id, o]));
  const changed = next.filter(o => old.get(o.id) !== o);
  const result: BoardObject[] = [];
  const append = (o: BoardObject) => { if (changed.includes(o) && !result.includes(o)) result.push(o); };
  next.filter(o => o.kind === 'title').forEach(append);
  const visible = new Set(previous.filter(o => next.some(n => n.id === o.id)).map(o => o.id));
  const links = next.filter(o => o.kind === 'arrow');
  next.filter(o => o.detailLines).forEach(node => {
    append(node); visible.add(node.id);
    links.filter(link => visible.has(link.from ?? '') && visible.has(link.to ?? '')).forEach(append);
  });
  next.filter(o => o.boundary).forEach(append);
  links.forEach(append);
  next.filter(o => o.id === 'diagram-focus').forEach(append);
  next.forEach(append);
  return result.map(object => ({ object, holdMs: object.kind === 'title' ? 1100 : object.code ? Math.max(2200, object.code.split('\n').length*650) : object.motion ? 2800 : object.detailLines ? 1900 : object.kind === 'arrow' ? 1200 : object.id === 'diagram-takeaway' ? 1800 : 700 }));
}

export type PointerMode = 'point' | 'draw' | 'write';
export interface ClassCue extends DrawingCue { pointer: { x: number; y: number; mode: PointerMode };
  /** Update the object already on the board (a diagram gaining a tile) instead of drawing it fresh. */
  patch?: boolean;
  /** Where Sabi points once this is drawn (a diagram tile). */
  after?: { x: number; y: number; mode: PointerMode } }

/** One cue per diagram tile that appears now, in the order the beat names them: Sabi goes to the tile, it is drawn
 * (with the arrow into it), then he points at it. `prev` is what was already shown on the board. */
export function graphCues(target: BoardObject, prev: string[] | null, narrow = false): ClassCue[] {
  const g = target.block?.type === 'node' ? target.block.graph : undefined;
  if (!g) return [];
  const acc = [...(prev ?? [])];
  const cues: ClassCue[] = [];
  for (const id of g.shown) {
    if (acc.includes(id)) continue;
    acc.push(id);
    const t = g.tiles.find(x => x.id === id); if (!t) continue;
    const object: BoardObject = { ...target, block: { ...target.block!, graph: { ...g, shown: [...acc] } } as BoardObject['block'] };
    cues.push({ object, holdMs: 1000, patch: prev !== null || acc.length > 1,
      pointer: { x: target.x + t.x + (narrow ? 30 : 4), y: target.y + t.y + 4, mode: 'draw' },
      after: narrow ? { x: target.x + t.x + t.w - 60, y: target.y + t.y - 2, mode: 'point' } : { x: target.x + t.x + t.w + 6, y: target.y + t.y + t.h / 2, mode: 'point' } });
  }
  return cues;
}

/** Where Sabi goes for a block (world coordinates).
 * draw: the pencil nib at the block's top-left corner (his body stays outside, up and to the left);
 * write: the nib at the start of a heading's first line; point: the stick tip at the right edge, middle
 * (his body stands in the gap beside the block, not over it). */
export function pointerTarget(o: BoardObject, mode: PointerMode = 'point', narrow = false): { x: number; y: number; mode: PointerMode } {
  const b = o.block;
  // phones: the scene fills the screen, so Sabi works from inside the block's top edge, not beside it
  if (narrow && b?.type !== 'heading' && b?.type !== 'edge') return mode === 'point' ? { x: o.x + o.w - 72, y: o.y - 2, mode } : { x: o.x + 44, y: o.y + 4, mode };
  if (b?.type === 'heading') return { x: o.x, y: o.y + b.title.y, mode };
  if (b?.type === 'edge') { const p = b.points[Math.floor(b.points.length / 2)]; return { x: o.x + p[0], y: o.y + p[1], mode }; }
  if (b?.type === 'note') return { x: o.x + 44, y: o.y + 14, mode };
  if (mode === 'point') return { x: o.x + o.w + 6, y: o.y + Math.min(o.h / 2, 60), mode };
  return { x: o.x + (b?.type === 'node' && b.dot ? 0 : 6), y: o.y + 6, mode };
}
const HOLD: Record<string, number> = { draw: 1300, chart: 1500, pie: 1400, line: 1300, point: 1100, person: 1200, image: 1300, table: 1300, list: 1100, code: 1300, stat: 1000, sum: 1300, recap: 1300 };

/** Teaching order for one beat: the heading of a new scene first, then each block in the model's order,
 * then the arrows whose ends are both drawn. The check is shown after the speech, not here. */
export function directClassBeat(added: BoardObject[], narrow = false): ClassCue[] {
  const out: BoardObject[] = [];
  const push = (o: BoardObject | undefined) => { if (o && !out.includes(o)) out.push(o); };
  const shown = new Set<string>();
  const edges = added.filter(o => o.block?.type === 'edge');
  const flush = () => edges.forEach(e => { if (e.from && e.to && shown.has(e.from) && shown.has(e.to)) push(e); });
  push(added.find(o => o.block?.type === 'heading'));
  // something to look at is drawn before the written points
  const vis = (o: BoardObject) => o.block?.type === 'node' && ['image', 'draw', 'chart', 'pie', 'line'].includes(o.block.kind) ? 0 : 1;
  for (const n of added.filter(o => o.block?.type === 'node').sort((a, b) => vis(a) - vis(b) || (a.n ?? 0) - (b.n ?? 0))) { push(n); shown.add(n.id); flush(); }
  added.forEach(push);
  return out.map(object => {
    const b = object.block;
    const holdMs = b?.type === 'heading' ? (object.drawMs ?? 1000) + 200 : b?.type === 'edge' ? 650 : b?.type === 'node' ? HOLD[b.kind] ?? 1000 : 700;
    return { object, holdMs, pointer: pointerTarget(object, b?.type === 'heading' ? 'write' : 'draw', narrow) };
  });
}

/** An interruptible wait, so pause, follow-ups and unmount never leak future ink. */
export async function drawingWait(ms: number, interrupted: () => boolean): Promise<boolean> {
  const end = performance.now() + ms;
  while (!interrupted() && performance.now() < end) {
    await new Promise(resolve => setTimeout(resolve, Math.min(40, Math.max(0, end - performance.now()))));
  }
  return !interrupted();
}
