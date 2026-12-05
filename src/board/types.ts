/** Board object model. Coordinates are board (world) units; the viewport applies pan/zoom. */
export type Kind =
  | 'note' | 'box' | 'ellipse' | 'arrow' | 'text' | 'title' | 'table' | 'badge' | 'check' | 'cross'
  | 'circle' | 'underline' | 'quiz' | 'freehand' | 'tag'
  /** A piece of a class chapter frame (frame, node, edge, note, check). See src/board/classLayout.ts. */
  | 'block';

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
  /** Class board content for kind 'block' (coordinates inside are relative to x/y). */
  block?: Block;
  /** Paint order: lower first. Objects without a layer paint last (learner ink stays on top). */
  layer?: number;
  /** Chapter (frame) index for class board objects. */
  chapter?: number;
}

/* ---------------- class board blocks ---------------- */
export type BlockTone = 'blue' | 'green' | 'yellow' | 'red' | 'violet' | 'pink' | 'cyan' | 'orange' | 'gray';
/** Pre-wrapped text. Layout measures and wraps; the renderer only draws. */
export interface TextRun { lines: string[]; x: number; y: number; size: number; lh: number; weight?: number; font?: 'display' | 'text' | 'mono'; tabular?: boolean; /** Draw *marked* words in the tone colour (scene headings only). */ marks?: boolean; color?: 'text' | 'text2' | 'text3' | 'tone' | 'dark' | 'dark2' | 'light' | 'field'; anchor?: 'start' | 'middle' | 'end' }
export interface GraphTile { id: string; x: number; y: number; w: number; h: number; tone: BlockTone; num: number | null; draw: { x: number; y: number; size: number; id: string } | null; label: TextRun; band?: boolean }
export interface GraphArrow { from: string; to: string; points: Array<[number, number]>; label: (TextRun & { box: Rect }) | null }
export interface GraphLayout { w: number; h: number; shape: string; tiles: GraphTile[]; arrows: GraphArrow[] }
export interface PictureSpec { x: number; y: number; w: number; h: number; url: string; poster?: string; credit: string; title: string; animated: boolean; curated: boolean }
export type NodeBlockKind = 'point' | 'desc' | 'person' | 'image' | 'draw' | 'diagram' | 'chart' | 'pie' | 'line' | 'sum' | 'stat' | 'table' | 'list' | 'code' | 'recap' | 'panel' | 'card';
/** A flat fill behind a block (no outline): a tint of the tone, a solid tone, a light tile or a dark code surface. */
export interface FlatFill { x: number; y: number; w: number; h: number; r: number; fill: 'tint' | 'solid' | 'tile' | 'dark' }
export type Block =
  /** A scene heading written on the canvas. Lines may contain *key words* (shown in the field colour). */
  | { type: 'heading'; chapter: number; tone: BlockTone; title: TextRun }
  | { type: 'node'; kind: NodeBlockKind; tone: BlockTone; step: number | null; texts: TextRun[]; fills?: FlatFill[];
      dot?: { x: number; y: number; r: number; n: number };
      tile?: { x: number; y: number; w: number; h: number };
      icon?: { x: number; y: number; size: number; icon?: string; brand?: string }; visual?: { x: number; y: number; w: number; h: number; name: string; brand?: string };
      person?: { x: number; y: number; size: number; look: string };
      picture?: PictureSpec; table?: { x: number; y: number; colW: number[]; rowH: number; header: string[] | null; rows: string[][]; numeric: boolean[] };
      list?: { style: 'bullets' | 'files' | 'steps'; items: Array<{ y: number; x: number; indent: number; folder: boolean; text: TextRun }> };
      code?: { x: number; y: number; w: number; h: number; lines: string[]; size: number; lh: number };
      /** sum: the answer line sits in a solid pill. */
      pill?: { x: number; y: number; w: number; h: number };
      /** recap items: dot positions. */
      dots?: Array<{ x: number; y: number }>;
      /** draw: library drawings (one big one, or a grid of small copies) and named parts with leader lines. */
      drawings?: Array<{ id: string; x: number; y: number; size: number }>;
      parts?: Array<{ text: TextRun; from: [number, number]; to: [number, number] }>;
      /** chart: flat bars (hi = the bar in the tone colour) with their value and label. */
      bars?: Array<{ x: number; y: number; w: number; h: number; hi: boolean; value: TextRun; label: TextRun }>;
      /** pie: slices (SVG path, colour) and a legend. */
      pie?: { slices: Array<{ d: string; tone: BlockTone }>; legend: Array<{ x: number; y: number; tone: BlockTone; text: TextRun }> };
      /** line: a number line. */
      numberLine?: { x1: number; x2: number; y: number; ticks: Array<{ x: number; mark: boolean; label: TextRun | null; value: TextRun }> };
      /** diagram: tiles and arrows composed per shape (block coordinates). `shown` lists the tiles drawn so far. */
      graph?: GraphLayout & { shown: string[] };
      /** desc (a written point under a diagram): its marker, a dot, a step number or a mini drawing. */
      marker?: { x: number; y: number; kind: 'dot' | 'num' | 'draw'; n?: number; draw?: string };
      /** old saved boards only */
      badges?: number[]; headerH?: number }
  | { type: 'edge'; tone: BlockTone; points: Array<[number, number]>; label: (TextRun & { box: Rect }) | null; arrow?: boolean; dots?: Array<[number, number]>; /** a heavier line in the field colour (cycles) */ bold?: boolean }
  | { type: 'check'; question: TextRun; head: TextRun; options: Array<{ y: number; h: number; text: TextRun }>; answer: number; picked: number | null; state: 'waiting' | 'answered' | 'skipped'; verdict: TextRun | null; explain: TextRun | null }
  /** old saved boards only (chapter frames and numbered notes) */
  | { type: 'frame'; chapter: number; tone: BlockTone; label: TextRun; title: TextRun; headerH: number; notesHead: TextRun | null }
  | { type: 'note'; n: number; text: TextRun; ref: string | null };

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
