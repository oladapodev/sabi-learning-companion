import { describe, it, expect } from 'vitest';
// @ts-expect-error plain JS module shared with the server
import { numbersIn, checkSentence, forbiddenAt, parseAction, takeSentences } from '../shared/guard.mjs';

describe('AI guard', () => {
  it('reads numbers in digits and words', () => {
    expect(numbersIn('That is ₦10,000 in total')).toContain(10000);
    expect(numbersIn('ten thousand naira')).toContain(10000);
    expect(numbersIn('twenty-eight thousand')).toContain(28000);
    expect(numbersIn('three thousand five hundred')).toContain(3500);
    expect(numbersIn('about 10k')).toContain(10000);
  });
  it('blocks the answer for the current and later steps but allows given facts', () => {
    expect(checkSentence('Five times two thousand is ten thousand.', 'revenue').ok).toBe(false);
    expect(checkSentence('So her revenue is ₦10,000.', 'revenue-explain').reason).toBe('answer');
    expect(checkSentence('Multiply 5 by ₦2,000 to find it.', 'revenue').ok).toBe(true);
    expect(checkSentence('She paid ₦1,200 for each yam.', 'cost').ok).toBe(true);
    expect(checkSentence('His revenue is forty thousand naira.', 'p-revenue').ok).toBe(false);
    expect(checkSentence('Revenue was ₦10,000, remember?', 'p-revenue').ok).toBe(true); // already answered by learner
  });
  it('blocks jargon and unsafe content', () => {
    expect(checkSentence('Record a debit to cash.', 'item').reason).toBe('jargon');
    expect(checkSentence('Visit https://example.com', 'item').reason).toBe('unsafe');
  });
  it('forbidden set excludes story facts', () => {
    expect(forbiddenAt('revenue')).toEqual(expect.arrayContaining([10000, 6000, 4000, 40000, 28000, 12000]));
    expect(forbiddenAt('revenue')).not.toContain(2000);
  });
  it('actions are whitelisted', () => {
    expect(parseAction('ACTION: show_me')).toBe('show_me');
    expect(parseAction('ACTION: delete_files')).toBe('none');
    expect(parseAction('hello')).toBeNull();
  });
  it('splits streamed text into sentences without breaking decimals', () => {
    const [s, rest] = takeSentences('Good question. Multiply 2.5 by two! What do you get? Now');
    expect(s).toEqual(['Good question.', 'Multiply 2.5 by two!', 'What do you get?']);
    expect(rest).toBe(' Now');
  });
});
