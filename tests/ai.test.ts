import { describe, it, expect } from 'vitest';
import { parseNDJSON } from '../src/lib/ai';
import { initialLesson, lessonReducer } from '../src/lib/lesson';

describe('AI client + conversation', () => {
  it('parses NDJSON beats and keeps the unfinished line', () => {
    const { items, rest } = parseNDJSON('{"type":"beat","say":"Hi."}\n{"type":"done","provider":"Groq"}\n{"type":"be');
    expect(items.map((e) => e.type)).toEqual(['beat', 'done']);
    expect(rest).toBe('{"type":"be');
  });
  it('streams sentences into one AI bubble without advancing the lesson', () => {
    let s = lessonReducer(initialLesson, { type: 'AI_START', text: 'what is profit?' });
    expect(s.log.at(-1)).toMatchObject({ kind: 'ai', pending: true, text: '' });
    s = lessonReducer(s, { type: 'AI_SENTENCE', text: 'Profit is what remains.' });
    s = lessonReducer(s, { type: 'AI_SENTENCE', text: 'What did she pay?' });
    s = lessonReducer(s, { type: 'AI_END', via: 'AI · Groq' });
    expect(s.log.at(-1)).toMatchObject({ text: 'Profit is what remains. What did she pay?', pending: false, via: 'AI · Groq' });
    expect(s.index).toBe(0);
    expect(s.turn).toBe(initialLesson.turn);
  });
  it('falls back to a scripted answer when AI fails before saying anything', () => {
    let s = lessonReducer(initialLesson, { type: 'AI_START', text: 'what is revenue' });
    s = lessonReducer(s, { type: 'AI_FAIL', text: 'what is revenue', reason: 'x' });
    expect(s.log.at(-1)).toMatchObject({ kind: 'answer' });
    expect(s.log.some((m) => m.kind === 'ai')).toBe(false);
  });
  it('keeps partial AI text if it stopped midway', () => {
    let s = lessonReducer(initialLesson, { type: 'AI_START', text: 'q' });
    s = lessonReducer(s, { type: 'AI_SENTENCE', text: 'Half an answer.' });
    s = lessonReducer(s, { type: 'AI_FAIL', text: 'q', reason: 'x' });
    expect(s.log.at(-1)).toMatchObject({ kind: 'ai', via: 'AI (stopped)' });
  });
});
