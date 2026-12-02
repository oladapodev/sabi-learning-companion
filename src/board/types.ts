/** Board object model. Coordinates are board (world) units; the viewport applies pan/zoom. */
export type Kind =
  | 'note' | 'box' | 'ellipse' | 'arrow' | 'text' | 'title' | 'table' | 'badge' | 'check' | 'cross'
  | 'circle' | 'underline' | 'quiz' | 'freehand' | 'tag';

export type Tone = 'ink' | 'primary' | 'red' | 'amber' | 'blue' | 'brown' | 'muted';
export type Author = 'sabi' | 'learner';

export interface QuizOption { id: string; label: string }

export interface BoardObject {
  id: string;
  kind: Kind;
  x: number; y: number; w: number; h: number;
  tone?: Tone;
  fill?: boolean;
  text?: string;
  /** Wrapped lines computed by the layout helper (handwriting font). */
  lines?: string[];
  fontSize?: number;
  detailLines?: string[];
  icon?: string;
  brand?: string;
  visual?: string;
  motion?: string;
  code?: string;
  stepNumber?: number;
  boundary?: boolean;
  shape?: 'card' | 'circle' | 'file' | 'commit';
  author: Author;
  createdAt: number;
  /** Fixed rough.js seed so the shape never jitters on re-render. */
  seed: number;
  /** Arrow endpoints (object ids); resolved to points at render time. */
  from?: string; to?: string;
  /** Freehand points (pen / highlighter). */
  points?: Array<[number, number]>;
  tool?: 'pen' | 'marker';
  /** Quiz content. */
  options?: QuizOption[];
  picked?: string;
  correct?: string;
  /** Badge number. */
  n?: number;
  /** Learner may not move/erase Sabi's objects. */
  locked?: boolean;
  /** Draw-in animation length in ms (0 = already drawn). */
  drawMs?: number;
  /** For hints: removed when the step changes. */
  transient?: boolean;
  /** Sales book rows (table object), for replay/export. */
  rows?: Array<Record<string, string>>;
  /** Group key, e.g. 'market', 'tomatoes', 'book'. */
  group?: string;
}

export interface Camera { x: number; y: number; zoom: number }
export interface Rect { x: number; y: number; w: number; h: number }

export const rectOf = (o: Pick<BoardObject, 'x' | 'y' | 'w' | 'h'>): Rect => ({ x: o.x, y: o.y, w: o.w, h: o.h });
export const overlaps = (a: Rect, b: Rect, pad = 0) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
export const centerOf = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
export const union = (rs: Rect[]): Rect => {
  if (!rs.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2147483647 || 1;
}
