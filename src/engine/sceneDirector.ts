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

/** An interruptible wait, so pause, follow-ups and unmount never leak future ink. */
export async function drawingWait(ms: number, interrupted: () => boolean): Promise<boolean> {
  const end = performance.now() + ms;
  while (!interrupted() && performance.now() < end) {
    await new Promise(resolve => setTimeout(resolve, Math.min(40, Math.max(0, end - performance.now()))));
  }
  return !interrupted();
}
