import { describe, expect, it } from 'vitest';
import { withWebmDuration } from '../src/engine/webm';

describe('WebM finalisation', () => {
  // Unknown-length Segment, Info with TimecodeScale=1,000,000 ns, followed by an empty Tracks.
  const source = new Uint8Array([0x18,0x53,0x80,0x67,0x01,0xff,0xff,0xff,0xff,0xff,0xff,0xff,0x15,0x49,0xa9,0x66,0x87,0x2a,0xd7,0xb1,0x83,0x0f,0x42,0x40,0x16,0x54,0xae,0x6b,0x80]);
  it('adds a finite duration and preserves all existing payloads', () => {
    const result = withWebmDuration(source, 3123);
    expect(result.length).toBe(source.length + 11);
    expect(result[16]).toBe(0x92);
    expect([...result.slice(24, 27)]).toEqual([0x44, 0x89, 0x88]);
    expect(new DataView(result.buffer).getFloat64(27)).toBe(3123);
    expect([...result.slice(-5)]).toEqual([...source.slice(-5)]);
    expect(source.length).toBe(29);
  });
  it('updates existing duration instead of repeatedly inserting metadata', () => {
    const first = withWebmDuration(source, 1000), second = withWebmDuration(first, 2000);
    expect(second.length).toBe(first.length); expect(new DataView(second.buffer).getFloat64(27)).toBe(2000);
  });
  it('rejects malformed data', () => { expect(() => withWebmDuration(new Uint8Array([0]), 1000)).toThrow(); });
});
