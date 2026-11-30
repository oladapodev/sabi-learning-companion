/** Board geometry lives in the scene's viewBox units (400 × 290), so strokes survive resizes. */
export const BOARD_W = 400;
export const BOARD_H = 290;

export type Tool = 'pen' | 'marker' | 'eraser';
export interface Stroke { id: string; tool: Tool; color: string; width: number; points: Array<[number, number]>; by: 'learner' | 'tutor' }
export interface Rect { x: number; y: number; w: number; h: number }

export function bbox(points: Array<[number, number]>): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const center = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
export const inside = ([x, y]: [number, number], r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** Ink that is actually visible: drawing strokes after erasing is not modelled pixel-exactly; we use non-eraser learner strokes. */
export function learnerInk(strokes: Stroke[]): Stroke[] {
  return strokes.filter((s) => s.by === 'learner' && s.tool !== 'eraser' && s.points.length >= 3);
}
