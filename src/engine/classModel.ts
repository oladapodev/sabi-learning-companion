/** Class board model: scenes on an open board, their blocks and the check. Pure, so the live class,
 * the saved-class view and tests all build the same board from the same beats. */
import { createClassState, legacyDiagramBeat, plainTitle, validateClassBeat, type ClassBeat, type ClassNode, type ClassState } from '../../shared/diagram.mjs';
import { FIELDS, type FieldId } from '../../shared/fields.mjs';
import { layoutChapter, nextFrameOrigin, type ChapterModel, type CheckModel, type LayoutMode, type NoteModel } from '../board/classLayout';
import type { BlockTone, BoardObject, Rect } from '../board/types';

export interface ClassBoard { mode: LayoutMode; field: FieldId | null; chapters: ChapterModel[]; rects: Rect[]; state: ClassState }
/** A written point, for the notes sidebar. `ref` is the board object id of the block it is written on. */
export interface NoteEntry { id: string; chapter: number; n: number; text: string; ref: string | null }
/** A scene: plain title (no *marks*) and its place on the board. */
export interface ChapterEntry { index: number; title: string; rect: Rect }

export const newClassBoard = (mode: LayoutMode): ClassBoard => ({ mode, field: null, chapters: [], rects: [], state: createClassState() });
export const fieldTone = (field: FieldId | null): BlockTone => (FIELDS.find(f => f.id === field)?.color as BlockTone | undefined) ?? 'blue';
/** Board object id of a node in a scene (used by notes' `ref`, focus and the pointer). */
export const nodeObjectId = (chapter: number, id: string) => `c${chapter}-n-${id}`;

/** Re-validate a streamed beat on the client (media is trusted only on allowed hosts). */
export function acceptBeat(board: ClassBoard, raw: unknown): ClassBeat | null {
  return validateClassBeat(raw, board.state, { trustMedia: true });
}
/** Old streams and saved classes: complete diagrams per beat. */
export function acceptLegacy(board: ClassBoard, say: string, chapter: string | undefined, diagram: unknown): ClassBeat | null {
  return legacyDiagramBeat(say, chapter, diagram, board.state);
}

/** The written points of a node: what a learner would copy into their book. */
export function pointsOf(n: ClassNode): string[] {
  if (n.kind === 'recap') return n.items ?? [];
  if (n.kind === 'sum') return n.lines?.length ? [n.lines[n.lines.length - 1]] : [];
  if (n.kind === 'stat') return n.value ? [`${n.label ? `${n.label}: ` : ''}${n.value}`] : [];
  if (n.kind === 'point' || n.kind === 'person') return n.detail ? [n.kind === 'person' ? `${n.label}: ${n.detail}` : n.detail] : [];
  return [];
}

/** Apply a validated beat to the model. A new scene is placed below the last one. */
export function applyBeat(board: ClassBoard, beat: ClassBeat): { chapter: ChapterModel; newChapter: boolean; notes: NoteModel[]; check: CheckModel | null } {
  if (beat.field && !board.field) board.field = beat.field;
  let ch = board.chapters.at(-1);
  const newChapter = !ch || beat.newChapter;
  if (newChapter) {
    const index = board.chapters.length;
    if (index > 0) chapterObjects(board, index - 1); // the previous scene is final; place the new one below it
    ch = { index, title: plainTitle(beat.chapter), heading: beat.chapter, layout: beat.layout ?? 'flow', origin: nextFrameOrigin(board.rects[index - 1] ?? null, board.mode), nodes: [], edges: [], checks: [], notes: [] };
    board.chapters.push(ch);
  }
  const chapter = ch!;
  const fresh = beat.nodes.filter(n => !chapter.nodes.some(o => o.id === n.id));
  chapter.nodes.push(...fresh);
  chapter.edges.push(...beat.edges);
  const notes: NoteModel[] = [];
  for (const n of fresh) for (const text of pointsOf(n)) { const k = chapter.notes.length + 1; notes.push({ id: `c${chapter.index}-note-${k}`, n: k, text, ref: n.id }); chapter.notes.push(notes[notes.length - 1]); }
  // diagrams build as Sabi talks: a new diagram starts with the tiles this beat names (or its first tile)
  chapter.shown ??= {};
  for (const n of fresh) if (n.kind === 'diagram' && n.graph) chapter.shown[n.id] = [];
  for (const sub of beat.show ?? []) {
    const d = chapter.nodes.find(n => n.graph?.nodes.some(g => g.id === sub));
    if (d && !(chapter.shown[d.id] ??= []).includes(sub)) chapter.shown[d.id].push(sub);
  }
  for (const n of fresh) if (n.graph && !chapter.shown[n.id].length) chapter.shown[n.id].push(n.graph.nodes[0].id);
  let check: CheckModel | null = null;
  if (beat.check) { check = { id: `k${chapter.checks.length + 1}`, ...beat.check, picked: null, state: 'waiting', after: chapter.nodes.length }; chapter.checks.push(check); }
  return { chapter, newChapter, notes, check };
}

/** Finish a scene: every tile of its diagrams is drawn (a scene is complete before the next one starts). */
export function completeScene(board: ClassBoard, index: number): boolean {
  const ch = board.chapters[index]; if (!ch?.shown) return false;
  let changed = false;
  for (const n of ch.nodes) if (n.graph) { const all = n.graph.nodes.map(g => g.id); if ((ch.shown[n.id] ?? []).length !== all.length) { ch.shown[n.id] = all; changed = true; } }
  return changed;
}

/** Lay out one scene and remember its rect (later scenes are placed below it). */
export function chapterObjects(board: ClassBoard, index: number): { rect: Rect; objects: BoardObject[] } {
  const lay = layoutChapter(board.chapters[index], board.mode, fieldTone(board.field));
  board.rects[index] = lay.rect;
  return lay;
}

export const notesOf = (board: ClassBoard): NoteEntry[] => board.chapters.flatMap(ch => ch.notes.map(n => ({ id: n.id, chapter: ch.index, n: n.n, text: n.text, ref: n.ref ? nodeObjectId(ch.index, n.ref) : null })));
export const chaptersOf = (board: ClassBoard): ChapterEntry[] => board.chapters.map(ch => ({ index: ch.index, title: ch.title, rect: board.rects[ch.index] }));

/** Saved beat (IndexedDB). New classes store `beat`; classes saved before chapters store `diagram`. */
export interface StoredBeat { say: string; chapter?: string; beat?: ClassBeat; diagram?: unknown; picked?: number | null; skipped?: boolean }

/** Build the whole board from saved beats (the saved-class view). Never throws on old data. */
export function buildClassBoard(saved: StoredBeat[], mode: LayoutMode): { board: ClassBoard; objects: BoardObject[] } {
  const board = newClassBoard(mode);
  for (const s of saved ?? []) {
    try {
      const beat = s?.beat ? acceptBeat(board, s.beat) : s?.diagram ? acceptLegacy(board, String(s.say ?? ''), s.chapter, s.diagram) : null;
      if (!beat) continue;
      const { check } = applyBeat(board, beat);
      if (check && (typeof s.picked === 'number' || s.skipped)) { check.picked = typeof s.picked === 'number' ? s.picked : null; check.state = s.skipped ? 'skipped' : 'answered'; }
      else if (check) check.state = 'skipped';
    } catch { /* one broken saved beat must not hide the rest */ }
  }
  board.chapters.forEach(ch => { ch.shown = undefined; }); // a saved class shows every diagram complete
  const objects = board.chapters.flatMap(ch => chapterObjects(board, ch.index).objects).map(o => ({ ...o, drawMs: 0 }));
  return { board, objects };
}
