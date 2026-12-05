import { describe, it, expect } from 'vitest';
import { LESSON, lessonReducer, initialLesson, LessonState, LessonEvent, YAM_RECTS, SELL_TAG, PAID_TAG } from '../src/lib/lesson';
import type { Stroke, Rect } from '../src/lib/board';
import { answerQuestion } from '../src/lib/tutor';

const circle = (r: Rect, pad = 4): Stroke => {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2 + pad, ry = r.h / 2 + pad;
  return { id: 'x', tool: 'pen', color: '#000', width: 3, by: 'learner', points: Array.from({ length: 24 }, (_, i) => [cx + rx * Math.cos(i / 3.8), cy + ry * Math.sin(i / 3.8)] as [number, number]) };
};
const answers: Record<string, LessonEvent> = {
  item: { type: 'SUBMIT', raw: 'Yam' }, qty: { type: 'SUBMIT', raw: '5' }, cost: { type: 'SUBMIT', raw: '1200' }, price: { type: 'SUBMIT', raw: '2000' },
  revenue: { type: 'SUBMIT', raw: '10000' }, 'total-cost': { type: 'SUBMIT', raw: '6000' }, profit: { type: 'SUBMIT', raw: '4000' },
  'circle-one': { type: 'DRAW', stroke: circle(YAM_RECTS[1]) }, 'p-tag': { type: 'DRAW', stroke: circle(SELL_TAG) },
  'p-revenue': { type: 'SUBMIT', raw: '40,000' }, 'quiz-revenue': { type: 'QUIZ', option: 'times' }, 'p-cost': { type: 'SUBMIT', raw: '₦28,000' }, 'p-profit': { type: 'SUBMIT', raw: '12000' },
};
function goTo(id: string): LessonState {
  let s = initialLesson; let guard = 0;
  while (LESSON[s.index].id !== id) {
    if (guard++ > 60) throw new Error(`stuck at ${LESSON[s.index].id}: ${s.feedback?.say}`);
    const st = LESSON[s.index];
    s = lessonReducer(s, st.kind === 'explain' ? { type: 'CHOOSE', id: 'next' } : answers[st.id]);
  }
  return s;
}

describe('conversational lesson', () => {
  it('starts with the tutor greeting and waits', () => {
    expect(initialLesson.log).toHaveLength(1);
    expect(lessonReducer(initialLesson, { type: 'SUBMIT', raw: '5' })).toBe(initialLesson);
  });
  it('diagnoses ₦10,000 in unit price and allows retry', () => {
    let s = goTo('price');
    s = lessonReducer(s, { type: 'SUBMIT', raw: '₦10,000' });
    expect(s.feedback?.ok).toBe(false);
    expect(s.feedback?.scene).toBe('hint-total-in-price');
    expect(LESSON[s.index].id).toBe('price');
    s = lessonReducer(s, { type: 'SUBMIT', raw: '2,000' });
    expect(LESSON[s.index].id).toBe('revenue-explain');
    expect(s.log.at(-2)?.kind).toBe('ok');
  });
  it('board step: circling one yam passes, circling all fails, nothing passes without drawing', () => {
    const s = goTo('circle-one');
    const all: Rect = { x: 30, y: 85, w: 340, h: 50 };
    const bad = lessonReducer(s, { type: 'DRAW', stroke: circle(all) });
    expect(bad.feedback?.ok).toBe(false);
    expect(bad.feedback?.say).toMatch(/more than one/);
    expect(bad.feedback?.marks?.length).toBe(1);
    expect(lessonReducer(s, { type: 'CHOOSE', id: 'next' }).index).toBe(s.index);
    const eraser = { ...circle(YAM_RECTS[0]), tool: 'eraser' as const };
    expect(lessonReducer(s, { type: 'DRAW', stroke: eraser })).toBe(s);
    expect(LESSON[lessonReducer(s, { type: 'DRAW', stroke: circle(YAM_RECTS[0]) }).index].id).toBe('separate');
  });
  it('practice tag: paid tag is diagnosed', () => {
    const s = goTo('p-tag');
    expect(lessonReducer(s, { type: 'DRAW', stroke: circle(PAID_TAG) }).feedback?.say).toMatch(/PAID/);
  });
  it('asking a question answers without advancing', () => {
    const s = goTo('revenue-explain');
    const a = lessonReducer(s, { type: 'ASK', text: 'what is revenue?' });
    expect(a.index).toBe(s.index);
    expect(a.log.at(-2)).toEqual({ from: 'learner', text: 'what is revenue?' });
    expect(a.log.at(-1)?.text).toMatch(/money customers paid/);
    const c = lessonReducer(s, { type: 'CHOOSE', id: 'ask:why multiply', label: 'Why multiply?' });
    expect(c.index).toBe(s.index);
  });
  it('unknown questions get an honest answer', () => {
    expect(answerQuestion('what is the weather in Lagos', 'x')).toMatch(/can't answer/);
    expect(answerQuestion('are you an AI?', 'x')).toMatch(/not from an AI/);
  });
  it('profit diagnoses revenue and transport', () => {
    const s = goTo('profit');
    expect(lessonReducer(s, { type: 'SUBMIT', raw: '10000' }).feedback?.scene).toBe('hint-revenue-not-profit');
    expect(lessonReducer(s, { type: 'SUBMIT', raw: '3500' }).feedback?.ok).toBe(false);
  });
  it('practice narration does not reveal answers', () => {
    for (const st of LESSON.filter((x) => x.kind !== 'explain' && x.practice)) {
      expect(st.say).not.toMatch(/40,?000|28,?000|12,?000|forty|twenty-eight|twelve/i);
    }
  });
  it('completes only when learner chooses Finish', () => {
    const s = goTo('done');
    expect(s.finished).toBe(false);
    expect(lessonReducer(s, { type: 'CHOOSE', id: 'next' }).finished).toBe(true);
  });
});
