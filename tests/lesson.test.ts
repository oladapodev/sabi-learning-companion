import { describe, it, expect } from 'vitest';
import { LESSON, lessonReducer, initialLesson, LessonState } from '../src/lib/lesson';

function goTo(id: string): LessonState {
  let s = initialLesson;
  const answers: Record<string, string> = { item: 'Yam', qty: '5', cost: '1200', price: '2000', revenue: '10000', 'total-cost': '6000', profit: '4000', 'p-revenue': '40,000', 'p-cost': '₦28,000', 'p-profit': '12000' };
  while (LESSON[s.index].id !== id) {
    const st = LESSON[s.index];
    s = lessonReducer(s, st.kind === 'explain' ? { type: 'NEXT' } : { type: 'SUBMIT', raw: answers[st.id] });
  }
  return s;
}

describe('lesson', () => {
  it('diagnoses ₦10,000 in unit price and allows retry', () => {
    let s = goTo('price');
    s = lessonReducer(s, { type: 'SUBMIT', raw: '₦10,000' });
    expect(s.feedback?.ok).toBe(false);
    expect(s.feedback?.scene).toBe('hint-total-in-price');
    expect(LESSON[s.index].id).toBe('price');
    s = lessonReducer(s, { type: 'SUBMIT', raw: '2,000' });
    expect(LESSON[s.index].id).toBe('revenue-explain');
  });
  it('profit diagnoses revenue and transport', () => {
    const s = goTo('profit');
    expect(lessonReducer(s, { type: 'SUBMIT', raw: '10000' }).feedback?.scene).toBe('hint-revenue-not-profit');
    expect(lessonReducer(s, { type: 'SUBMIT', raw: '3500' }).feedback?.ok).toBe(false);
  });
  it('input steps cannot be skipped with NEXT', () => {
    const s = goTo('qty');
    expect(lessonReducer(s, { type: 'NEXT' }).index).toBe(s.index);
  });
  it('practice narration does not reveal answers', () => {
    for (const st of LESSON.filter((x) => x.kind === 'input' && x.practice)) {
      expect(st.say).not.toMatch(/40,?000|28,?000|12,?000|forty|twenty-eight|twelve/i);
    }
  });
  it('completes', () => {
    const s = goTo('done');
    expect(lessonReducer(s, { type: 'NEXT' }).finished).toBe(true);
  });
});
