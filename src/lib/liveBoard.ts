/** Talk with Sabi: turns a "board" tool call from the live model into a class beat and puts it on the class board.
 * The same validator as a normal class decides what is allowed (shared/diagram.mjs), so a live talk cannot draw
 * anything a class could not. Pure, so it is unit tested. */
import { acceptBeat, applyBeat, chapterObjects, completeScene, nodeObjectId, type ClassBoard } from '../engine/classModel';
import type { BoardObject, Rect } from '../board/types';

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Names a model may use for a written point. */
const KIND_ALIASES: Record<string, string> = { text: 'point', note: 'point', fact: 'point', drawing: 'draw', picture: 'draw', graph: 'diagram', bars: 'chart', number: 'stat', summary: 'recap' };

/** The class beat a board call stands for, or null when the call makes no sense. */
export function boardCallToBeat(args: unknown): Record<string, unknown> | null {
  if (!obj(args) || !Array.isArray(args.items)) return null;
  const nodes: Array<Record<string, unknown>> = args.items.filter(obj).map((n) => ({ ...n, kind: KIND_ALIASES[String(n.kind)] ?? n.kind }));
  if (!nodes.length) return null;
  const heading = typeof args.heading === 'string' ? args.heading : '';
  // a live diagram is drawn whole: every tile is named in "show"
  const show = nodes.flatMap((n) => (n.kind === 'diagram' && Array.isArray(n.nodes) ? n.nodes.filter(obj).map((g) => g.id).filter((id): id is string => typeof id === 'string') : []));
  return { say: heading.replace(/\*/g, '').trim() || 'Look at the board.', chapter: heading, layout: args.layout, add: { nodes, edges: Array.isArray(args.arrows) ? args.arrows : [] }, focus: args.focus, show };
}

export interface Placed {
  /** Ids of the things that were put on the board (as Sabi named them). */
  ids: string[];
  /** Index of the scene they went into, and whether it is a new scene. */
  chapter: number; newChapter: boolean;
  /** The scene's place on the board, and its objects after this call. */
  rect: Rect; objects: BoardObject[];
  /** Board object id of the thing Sabi is talking about. */
  focus: string | null;
}

/** Put a board call on the board. Null when nothing was placed (a bad call, or the scene is full). */
export function placeBoardCall(board: ClassBoard, args: unknown): Placed | null {
  const raw = boardCallToBeat(args);
  const beat = raw && acceptBeat(board, raw);
  if (!beat || !beat.nodes.length) {
    // the validator may already have opened a scene for this heading; nothing was drawn, so the next call opens it again
    if (beat?.newChapter) board.state.forceNew = true;
    return null;
  }
  const applied = applyBeat(board, beat);
  completeScene(board, applied.chapter.index);
  const lay = chapterObjects(board, applied.chapter.index);
  return { ids: beat.nodes.map((n) => n.id), chapter: applied.chapter.index, newChapter: applied.newChapter, rect: lay.rect, objects: lay.objects, focus: beat.focus ? nodeObjectId(applied.chapter.index, beat.focus) : null };
}

/** The board's objects after a scene was laid out again: other scenes stay, things already drawn keep their start time. */
export function mergeScene(all: BoardObject[], chapter: number, scene: BoardObject[], now: number): BoardObject[] {
  const old = new Map(all.map((o) => [o.id, o]));
  return [...all.filter((o) => o.chapter !== chapter), ...scene.map((o) => ({ ...o, createdAt: old.get(o.id)?.createdAt ?? now }))];
}
