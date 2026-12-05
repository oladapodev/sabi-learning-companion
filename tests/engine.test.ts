import { describe, expect, it } from 'vitest';
import { validateOps } from '../shared/ops.mjs';
import { layoutOps, placeNear, wrapText } from '../src/board/layout';
import { overlaps } from '../src/board/types';
import { Recorder, restore, serialize, stateAt, type Session } from '../src/engine/recorder';

describe('semantic board boundary', () => {
  it('drops pixel fields, unknown operations and excess operations', () => {
    const r = validateOps([{ op: 'note', text: 'Try one at a time', x: 9000, secret: 'no' }, { op: 'execute', code: 'bad' }, ...Array.from({ length: 10 }, () => ({ op: 'check', target: 'current' }))]);
    expect(r.ops).toHaveLength(6); expect(r.ops[0]).toEqual({ op: 'note', text: 'Try one at a time' }); expect(r.dropped.length).toBeGreaterThan(1);
  });
  it('does not accept prototype properties as operation names', () => { for (const op of ['__proto__', 'constructor', 'toString']) expect(validateOps([{ op }]).ops).toEqual([]); });
  it('blocks answer leaks in notes and quiz options', () => { expect(validateOps([{ op: 'note', text: 'The answer is 10000' }], { stepId: 'revenue' }).ops).toEqual([]); });
});
describe('layout', () => {
  it('places a note in free space and wraps its text', () => {
    const a = { x: 100, y: 100, w: 200, h: 100 };
    const p = placeNear(160, 80, a, [a], { objects: [] }); expect(overlaps(a, p)).toBe(false); expect(p.x).toBeGreaterThanOrEqual(0);
    expect(wrapText('A patient tutor waits for the learner', 160).length).toBeGreaterThan(1);
  });
  it('resolves semantic cell targets without AI coordinates', () => { const r = layoutOps([{ op: 'circle', target: 'book.r0.revenue' }], { objects: [], now: 0 }); expect(r.add).toHaveLength(1); expect(r.add[0].w).toBeGreaterThan(100); });
});
describe('append-only replay', () => {
  it('clones event payloads and reconstructs add patch remove and captions', () => {
    const rec = new Recorder(0), p = { id: 'a', kind: 'text', text: 'one', x: 0, y: 0, w: 20, h: 20, author: 'sabi', seed: 1, createdAt: 0 };
    rec.push('obj.add', p, 0); p.text = 'mutated'; rec.push('obj.patch', { id: 'a', patch: { text: 'two' } }, 10); rec.push('caption', { text: 'Your turn' }, 15); rec.push('obj.remove', { ids: ['a'] }, 20);
    expect(stateAt(rec.events, 0).objects[0].text).toBe('one'); expect(stateAt(rec.events, 15).objects[0].text).toBe('two'); expect(stateAt(rec.events, 20).objects).toHaveLength(0);
    const s: Session = { id: 's', title: 'Test', lessonId: 'sales-book', createdAt: 0, duration: 20, events: rec.events, version: 1 };
    expect(restore(serialize(s))).toEqual(s); expect(stateAt(restore(serialize(s)).events, 15).caption).toBe('Your turn');
  });
  it('tracks audio offsets and stops clips at their recorded end', () => { const rec = new Recorder(); rec.push('audio', { rid: 'a' }, 100); rec.push('audio.end', { rid: 'a' }, 500); expect(stateAt(rec.events, 250).audio[0].offset).toBe(150); expect(stateAt(rec.events, 500).audio).toEqual([]); });
});
