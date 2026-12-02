import { describe, it, expect } from 'vitest';
// @ts-expect-error shared server JavaScript is intentionally runtime-only
import { beatLine, cleanExploreBeat, exploreMessages } from '../server/explore.mjs';

describe('open topic teaching boundary', () => {
  it('teaches arbitrary topics without importing scripted lesson gates', () => {
    const { topic, messages } = exploreMessages({ topic: 'How to send an email', log: [{ from: 'learner', text: 'What is an inbox?' }] });
    expect(topic).toBe('How to send an email');
    expect(messages[0].content).toContain('CANVAS EXPLANATION');
    expect(messages[0].content).toContain('without requiring replies');
    expect(messages.at(-2).role).toBe('user');
  });
  it('bounds input and rejects empty topics', () => {
    expect(exploreMessages({ topic: 'a'.repeat(1000), log: Array(30).fill({ from: 'system', text: 'b'.repeat(1000) }) }).topic.length).toBe(240);
    expect(exploreMessages({ topic: null }).topic).toBe('');
    expect(exploreMessages({ log: [null, {}, { text: 4 }] }).messages).toHaveLength(2);
  });
  it('filters unsafe drawing ops, quiz waits and arbitrary model fields', () => {
    const beat = cleanExploreBeat({ say: 'An inbox holds messages.', ops: [{ op: 'note', text: 'Inbox', tone: 'blue', onclick: 'bad' }, { op: 'quiz', question: 'Wait?', options: ['a', 'b'] }] });
    expect(beat.ops).toEqual([{ op: 'note', text: 'Inbox', tone: 'blue' }]);
    expect(beat.say).toBe('An inbox holds messages.');
  });
  it('handles JSONL fences, malformed output and prototype attacks', () => {
    expect(beatLine('```json')).toBeNull();
    expect(beatLine('{bad')).toBeNull();
    expect(beatLine('{"say":"","ops":[]}')).toBeNull();
    expect(beatLine('{"say":"Hello","ops":[{"op":"__proto__"}]}').ops[0].op).toBe('note');
  });
});
