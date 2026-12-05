import type { FieldId } from './fields.mjs';
export interface DiagramNode {id:string;label:string;detail:string;column:number;row:number;shape:'card'|'circle'|'file'|'commit';tone:'primary'|'blue'|'amber'|'red'|'brown';icon?:string|null;brand?:string|null;visual?:string|null;motion?:string|null;code?:string;step?:number|null}
export interface Diagram {groups?:Array<{id:string;label:string;members:string[]}>;title:string;subtitle:string;nodes:DiagramNode[];edges:Array<{from:string;to:string;label:string;tone:'primary'|'blue'|'red'|'amber'|'ink'}>;focus:string|null;takeaway:string}
export function validateDiagram(raw:unknown):Diagram|null;

export type ClassTone = 'blue'|'green'|'yellow'|'red'|'violet'|'pink'|'cyan'|'orange'|'gray';
export type NodeKind = 'point'|'person'|'image'|'draw'|'diagram'|'chart'|'pie'|'line'|'sum'|'stat'|'table'|'list'|'code'|'recap';
export type DiagramShape = 'flow'|'cycle'|'tree'|'hub'|'layers'|'chain';
export interface DiagramGraph { shape: DiagramShape; nodes: Array<{ id: string; label: string; draw: string | null; tone: ClassTone | null }>; links: Array<{ from: string; to: string; label: string }> }
export type SceneLayout = 'flow'|'steps'|'compare'|'timeline'|'cycle';
export type PersonLook = 'woman'|'man'|'girl'|'boy'|'elder';
/** A real picture found by the server (never by the model). url is always on upload.wikimedia.org. */
export interface ClassMedia { url: string; width: number; height: number; title: string; credit: string; license: string; page: string | null; animated?: boolean }
export interface ClassNode {
  id: string; kind: NodeKind;
  /** point: names it; person: the name; others: a short title. */
  label: string;
  /** point: the written point (the learner's note); person: what they do. */
  detail: string;
  tone: ClassTone;
  /** Step number (1-12) for points in a "steps" scene, or null. */
  step: number | null;
  icon: string | null; brand: string | null; visual: string | null; motion: string | null;
  look?: PersonLook;
  /** image: search phrase the server used; media is set when a picture was found. */
  image?: string; animated?: boolean; media?: ClassMedia;
  /** sum: one step per line, the last line is the answer. */
  lines?: string[];
  /** recap and list items. */
  items?: string[]; style?: 'bullets'|'files';
  columns?: string[]; rows?: string[][];
  code?: string; value?: string;
  /** draw: a library id (shared/drawings.mjs), how many copies to draw (1-20) and up to 4 named parts. */
  draw?: string; count?: number; parts?: string[];
  /** chart: bars with a unit; pie: slices; line: a number line from min to max with marks. */
  bars?: Array<{ label: string; value: number }>; unit?: string;
  slices?: Array<{ label: string; value: number }>;
  min?: number; max?: number; marks?: Array<{ at: number; label: string }>;
  /** diagram: one composed drawing of connected things. */
  graph?: DiagramGraph;
}
export interface ClassEdge { from: string; to: string; label: string; tone: ClassTone }
export interface ClassCheck { question: string; options: string[]; answer: number; explain: string }
export interface ClassBeat {
  say: string;
  /** Scene heading; may mark one key word with *asterisks*. Use plainTitle() for plain text. */
  chapter: string; newChapter: boolean; layout: SceneLayout;
  nodes: ClassNode[]; edges: ClassEdge[];
  /** Diagram nodes (ids inside a scene's diagram) this beat talks about; they are drawn as Sabi says them. */
  show: string[];
  focus: string | null; check: ClassCheck | null; field: FieldId | null;
  /** Only on beats saved before the open board (old written notes). New beats write points as node details. */
  notes?: Array<{ text: string; ref: string | null }>;
}
export interface ClassState { chapter: string | null; chapterCount: number; layout: SceneLayout; ids: Set<string>; pairs: Set<string>; subs: Map<string, string>; steps: number; forceNew: boolean; field: FieldId | null; beats: number; checks: number }
export const TONES: ClassTone[];
export const NODE_KINDS: NodeKind[];
export const LAYOUTS: SceneLayout[];
export const VISUAL_KINDS: NodeKind[];
export const MAIN_KINDS: NodeKind[];
export const SHAPES: DiagramShape[];
export const LOOKS: PersonLook[];
export const MAX_CHAPTERS: number;
export const MAX_NODES_PER_CHAPTER: number;
export const MAX_BEATS: number;
export function plainTitle(v: unknown): string;
export function searchPhrase(v: unknown): string;
export function validateClassNode(n: unknown, known: Set<string>, panels?: unknown, opts?: { trustMedia?: boolean }): ClassNode | null;
export function createClassState(opts?: { followUp?: boolean }): ClassState;
export function validateClassBeat(raw: unknown, state: ClassState, opts?: { trustMedia?: boolean }): ClassBeat | null;
export function legacyDiagramBeat(say: string, chapter: string | undefined, diagram: unknown, state: ClassState): ClassBeat | null;
