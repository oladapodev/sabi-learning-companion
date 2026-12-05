import { describe, expect, it } from 'vitest';
import { POINTER_TIP } from '../shared/persona.mjs';
import { anchorOf, NIB, patternOffset, patternStep, pointerFlip, spotAt, toScreen, travelMs, writeSweep } from '../src/board/pointer';
import type { BoardObject } from '../src/board/types';

const block = (id: string, x: number, y: number, w: number, h: number, type: 'node' | 'note' | 'check' | 'frame'): BoardObject => ({
  id, kind: 'block', x, y, w, h, author: 'sabi', createdAt: 0, seed: 1, drawMs: 1000,
  block: type === 'node' ? { type: 'node', kind: 'point', tone: 'blue', step: null, texts: [] }
    : type === 'note' ? { type: 'note', n: 1, ref: null, text: { lines: ['Git keeps snapshots'], x: 44, y: 18, size: 18, lh: 25 } }
    : type === 'frame' ? { type: 'frame', chapter: 0, tone: 'blue', label: { lines: ['CHAPTER 1'], x: 40, y: 54, size: 13, lh: 16 }, title: { lines: ['What Git does'], x: 40, y: 100, size: 32, lh: 40 }, headerH: 72, notesHead: null }
    : { type: 'check', head: { lines: ['YOUR TURN'], x: 0, y: 0, size: 12, lh: 16 }, question: { lines: ['?'], x: 0, y: 0, size: 18, lh: 24 }, options: [], answer: 0, picked: null, state: 'waiting', verdict: null, explain: null },
});

describe('Sabi pointer', () => {
  it('anchors the stick tip while pointing and the pencil nib while drawing', () => {
    expect(anchorOf('point')).toEqual(POINTER_TIP);
    expect(anchorOf('draw')).toEqual(NIB);
    expect(anchorOf('write')).toEqual(NIB);
  });
  it('maps world points to the screen with the camera', () => {
    expect(toScreen(150, 80, { x: 100, y: 50, zoom: 2 })).toEqual({ x: 100, y: 60 });
  });
  it('turns around near the edge it would leave', () => {
    // pointing: the body is right of the tip
    expect(pointerFlip(100, 'point', 54, 800)).toBe(false);
    expect(pointerFlip(780, 'point', 54, 800)).toBe(true);
    // drawing: the body is left of the nib
    expect(pointerFlip(20, 'draw', 54, 800)).toBe(true);
    expect(pointerFlip(400, 'draw', 54, 800)).toBe(false);
    // writing: Sabi stands right of the pen (over what is not written yet), unless that leaves the board
    expect(pointerFlip(400, 'write', 54, 800)).toBe(true);
    expect(pointerFlip(790, 'write', 54, 800)).toBe(false);
  });
  it('lights the smallest node or note under the pointer, never a frame or check', () => {
    const objs = [block('f', 0, 0, 1400, 900, 'frame'), block('panel', 40, 120, 600, 400, 'node'), block('card', 60, 180, 220, 120, 'node'), block('k', 900, 300, 300, 200, 'check')];
    expect(spotAt(objs, 170, 186)?.id).toBe('card');
    expect(spotAt(objs, 500, 130)?.id).toBe('panel');
    expect(spotAt(objs, 1000, 320)).toBeNull();
    expect(spotAt(objs, 1300, 50)).toBeNull();
  });
  it('follows the line being written', () => {
    const note = block('n', 1000, 200, 330, 30, 'note');
    const s = writeSweep([note], 1044, 214)!;
    expect(s.dx).toBeGreaterThan(80); expect(s.dx).toBeLessThan(330);
    expect(s.ms).toBe(700);
    const heading: BoardObject = { id: 'h', kind: 'block', x: 0, y: 0, w: 700, h: 70, author: 'sabi', createdAt: 0, seed: 1, drawMs: 1200, block: { type: 'heading', chapter: 0, tone: 'blue', title: { lines: ['What is *rain*?'], x: 0, y: 47, size: 56, lh: 64 } } };
    const h = writeSweep([heading], 0, 47)!;
    expect(h.dx).toBeGreaterThan(200); expect(h.dx).toBeLessThanOrEqual(700); expect(h.ms).toBe(1200);
    expect(writeSweep([], 0, 0)).toBeNull();
  });
  it('travels for a time that grows with distance, between 280 and 800 ms', () => {
    expect(travelMs(0)).toBe(280); expect(travelMs(5000)).toBe(800);
    expect(travelMs(300)).toBeGreaterThan(travelMs(100));
  });
});

describe('board background pattern', () => {
  it('never draws a pattern finer than the minimum step', () => {
    expect(patternStep(32, 1)).toBe(32);
    expect(patternStep(32, 0.3)).toBeGreaterThanOrEqual(14);
    expect(patternStep(24, 0.3)).toBeCloseTo(14.4);
  });
  it('lines the pattern up with world zero at any camera', () => {
    for (const cam of [{ x: 0, y: 0, zoom: 1 }, { x: 123.4, y: -77, zoom: 0.7 }, { x: -900, y: 4000, zoom: 2.1 }]) {
      const period = patternStep(32, cam.zoom) * 4;
      const o = patternOffset(cam, period);
      expect(o.x).toBeLessThanOrEqual(0); expect(o.x).toBeGreaterThan(-period);
      // world x = 0 sits on a pattern line: (screen of world 0) - offset is a whole number of periods
      const k = (-cam.x * cam.zoom - o.x) / period;
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-9);
    }
  });
});
