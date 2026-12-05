/** Pure helpers for Sabi's board pointer and the board background pattern. No DOM, so they are testable. */
import { POINTER_TIP } from '../../shared/persona.mjs';
import type { BoardObject, Camera } from './types';
import { textW } from './classLayout';

export type PointerPose = 'point' | 'draw' | 'write';
/** Sabi's mood on the board (persona states the class drives). */
export type PointerMood = 'idle' | 'thinking' | 'speaking' | 'drawing' | 'yourTurn' | 'celebrate' | 'oops';
/** How long Sabi takes to travel a distance (screen px). The hook waits this long before drawing, and the
 * pointer glides for exactly this long, so he always arrives before the thing appears. */
export const travelMs = (px: number) => Math.round(Math.min(800, Math.max(280, 260 + px * 0.65)));
/** Where the pencil nib is in the rig box while Sabi draws (fraction of the 120-unit box). */
export const NIB = { x: 89.5 / 120, y: 113.5 / 120 };
/** The point of the rig that must sit on the target, for a pose. */
export const anchorOf = (mode: PointerPose) => (mode === 'point' ? POINTER_TIP : NIB);

/** Screen point of a world point. */
export const toScreen = (x: number, y: number, cam: Camera) => ({ x: (x - cam.x) * cam.zoom, y: (y - cam.y) * cam.zoom });

/**
 * Should the rig be mirrored? Pointing: the body sits right of the tip, so it flips near the right edge.
 * Drawing: the body sits left of the nib, so it flips near the left edge. Writing: see below.
 */
export function pointerFlip(sx: number, mode: PointerPose, size: number, boardW: number, margin = 8): boolean {
  const a = anchorOf(mode);
  if (mode === 'point') return sx + (1 - a.x) * size > boardW - margin;
  // writing: Sabi stands to the right of the pen, over the part not written yet, so it never hides
  // what was just written (unless that would push it off the board)
  if (mode === 'write') return sx + a.x * size < boardW - margin;
  return sx - a.x * size < margin;
}

/** Pointer size on screen: smaller on phones. Constant at any zoom. */
export const pointerSize = (boardW: number) => (boardW < 640 ? 46 : 54);

/** The class block under the pointer (the thing being explained): the smallest node or note that contains it. */
export function spotAt(objects: BoardObject[], x: number, y: number): BoardObject | null {
  let best: BoardObject | null = null;
  for (const o of objects) {
    const t = o.block?.type;
    if (t !== 'node' && t !== 'note') continue; // a check card has its own outline
    if (x < o.x - 2 || x > o.x + o.w + 2 || y < o.y - 2 || y > o.y + o.h + 2) continue;
    if (!best || o.w * o.h < best.w * best.h) best = o;
  }
  return best;
}

/**
 * Background pattern step in screen pixels for a world unit and zoom. The step doubles while it is
 * too small, so a zoomed-out board never turns into a dense mesh.
 */
export function patternStep(unit: number, zoom: number, min = 14): number {
  let s = unit * zoom;
  while (s < min) s *= 2;
  return s;
}
/** Offset (screen px, in (-period, 0]) that lines the pattern layer up with world zero. */
export function patternOffset(cam: Camera, period: number): { x: number; y: number } {
  const m = (v: number) => { const r = (v % period + period) % period; return r === 0 ? 0 : r - period; };
  return { x: m(-cam.x * cam.zoom), y: m(-cam.y * cam.zoom) };
}

/** While Sabi writes a note or a chapter title, how far its pencil travels (the width of the line) and
 * how long that takes (the same timing as the text wipe in ClassBlock). */
export function writeSweep(objects: BoardObject[], x: number, y: number): { dx: number; ms: number; delay: number } | null {
  for (const o of objects) {
    const b = o.block; if (!b || x < o.x - 4 || x > o.x + o.w + 4 || y < o.y - 4 || y > o.y + o.h + 4) continue;
    const draw = o.drawMs ?? 900;
    if (b.type === 'heading') return { dx: Math.min(o.w, textW(b.title.lines[0] ?? '', b.title.size, true, true)) * 0.94, ms: draw, delay: 0 };
    if (b.type === 'note') return { dx: Math.min(o.w - b.text.x, Math.max(0, ...b.text.lines.map((l) => textW(l, b.text.size)))) * 0.92, ms: draw * 0.7, delay: 0 };
  }
  return null;
}
