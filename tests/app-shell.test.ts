// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseHash, hashOf, isStage, tabOf, asksFirst, type Route } from '../src/app/router';
import { fillOf, levelOf, leftText, resetText, untilText } from '../src/app/credits';
import { toItem, filterItems, fieldsIn, countsText, isEmptyClass, visibleItems } from '../src/app/library';

describe('app routes', () => {
  it('reads every route', () => {
    expect(parseHash('')).toEqual({ page: 'welcome' });
    expect(parseHash('#')).toEqual({ page: 'welcome' });
    expect(parseHash('#/')).toEqual({ page: 'learn' });
    expect(parseHash('#/classes')).toEqual({ page: 'classes' });
    expect(parseHash('#/replays')).toEqual({ page: 'classes' });
    expect(parseHash('#/lessons')).toEqual({ page: 'lessons' });
    expect(parseHash('#/explore')).toEqual({ page: 'explore' });
    expect(parseHash('#/lesson')).toEqual({ page: 'lesson' });
    expect(parseHash('#/replay/abc-1')).toEqual({ page: 'replay', id: 'abc-1' });
    expect(parseHash('#/replay/')).toEqual({ page: 'classes' });
    expect(parseHash('#/signin')).toEqual({ page: 'signin' });
    expect(parseHash('#/signup')).toEqual({ page: 'signup' });
    expect(parseHash('#/account')).toEqual({ page: 'account' });
    expect(parseHash('#/account/sessions')).toEqual({ page: 'sessions' });
    expect(parseHash('#/account/credits/')).toEqual({ page: 'credits' });
    expect(parseHash('#/welcome')).toEqual({ page: 'welcome' });
    expect(parseHash('#/nope')).toEqual({ page: 'learn' });
    expect(parseHash('#/start')).toEqual({ page: 'start' });
    expect(parseHash('#/start/3')).toEqual({ page: 'start', id: '3' });
    // the desktop app: the Computer page, its small bar, and the page that says yes to a sign-in from the app
    expect(parseHash('#/computer')).toEqual({ page: 'computer' });
    expect(parseHash('#/bar')).toEqual({ page: 'bar' });
    expect(parseHash('#/link/AbC_123-xyz9')).toEqual({ page: 'link', id: 'AbC_123-xyz9' });
    expect(parseHash('#/link/<script>')).toEqual({ page: 'learn' });
    expect(hashOf({ page: 'link', id: 'AbC_123-xyz9' })).toBe('#/link/AbC_123-xyz9');
    expect(tabOf('computer')).toBe('computer');
    expect(asksFirst('computer') || asksFirst('bar') || asksFirst('link')).toBe(false);
    expect(asksFirst('learn') && !asksFirst('explore') && !asksFirst('replay') && !asksFirst('signin') && !asksFirst('start')).toBe(true);
  });
  it('writes hashes that read back the same', () => {
    const routes: Route[] = [{ page: 'learn' }, { page: 'classes' }, { page: 'lessons' }, { page: 'explore' }, { page: 'lesson' }, { page: 'replay', id: 'a b/c' },
      { page: 'signin' }, { page: 'signup' }, { page: 'account' }, { page: 'sessions' }, { page: 'credits' }, { page: 'welcome' }, { page: 'start' }, { page: 'start', id: '2' }];
    for (const r of routes) expect(parseHash(hashOf(r))).toEqual(r);
  });
  it('knows class screens and tabs', () => {
    expect(isStage('explore') && isStage('lesson') && isStage('replay')).toBe(true);
    expect(isStage('classes')).toBe(false);
    expect(tabOf('credits')).toBe('account');
    expect(tabOf('signin')).toBe(null);
  });
});

describe('credits text', () => {
  it('measures what is left', () => {
    expect(fillOf({ balance: 5, dailyAllowance: 20 })).toBe(0.25);
    expect(fillOf({ balance: 9, dailyAllowance: 0 })).toBe(0);
    expect(levelOf({ balance: 5, dailyAllowance: 5 })).toBe('full');
    expect(levelOf({ balance: 0, dailyAllowance: 5 })).toBe('empty');
    expect(levelOf({ balance: 2, dailyAllowance: 5 })).toBe('low');
    expect(levelOf({ balance: 4, dailyAllowance: 5 })).toBe('ok');
    expect(leftText({ balance: 1 })).toBe('1 class left today');
    expect(leftText({ balance: 0 })).toBe('No classes left today');
  });
  it('says when it resets in local time', () => {
    const now = new Date(2026, 11, 3, 20, 0).getTime();
    expect(resetText(new Date(2026, 11, 3, 23, 30).getTime(), now)).toMatch(/^today at /);
    expect(resetText(new Date(2026, 11, 4, 1, 0).getTime(), now)).toMatch(/^tomorrow at /);
    expect(resetText(new Date(2026, 11, 6, 1, 0).getTime(), now)).toMatch(/^on /);
    expect(untilText(now + 30_000, now)).toBe('in less than a minute');
    expect(untilText(now + 25 * 60_000, now)).toBe('in 25 minutes');
    expect(untilText(now + 3 * 3600_000, now)).toBe('in about 3 hours');
  });
});

describe('class library', () => {
  const cls = { id: 'a', title: 'What is a verb?', lessonId: 'explore', createdAt: 1, duration: 9000, events: 40, field: 'language' as const,
    generatedBeats: [{ say: 'x', beat: { notes: [{}, {}] } }, { say: 'y', beat: { notes: [{}] } }] as never };
  const rep = { id: 'b', title: 'Record your sales', lessonId: 'sales', createdAt: 2, duration: 60000, events: 90 };
  it('turns saved sessions into cards', () => {
    expect(toItem(cls)).toMatchObject({ kind: 'class', field: 'language', notes: 3, explanations: 2, duration: 9000 });
    expect(toItem(rep)).toMatchObject({ kind: 'replay', field: 'business', notes: 0, duration: 60000 });
    expect(toItem({ ...cls, field: null }).field).toBe(null);
    expect(countsText(toItem(cls))).toBe('3 notes · 2 explanations');
    expect(countsText(toItem(rep))).toBe('Guided lesson');
  });
  it('searches and filters', () => {
    const items = [toItem(cls), toItem(rep)];
    expect(filterItems(items, 'VERB what', 'all').map((i) => i.id)).toEqual(['a']);
    expect(filterItems(items, '', 'business').map((i) => i.id)).toEqual(['b']);
    expect(filterItems(items, 'sales', 'language')).toEqual([]);
    expect(fieldsIn(items)).toEqual(['business', 'language']);
  });
  it('hides classes that never started', () => {
    const empty = { ...cls, id: 'e', generatedBeats: [] as never, duration: 3000, events: 3 };
    expect(isEmptyClass(toItem(empty))).toBe(true);
    expect(isEmptyClass(toItem(rep))).toBe(false);
    expect(visibleItems([cls, empty, rep]).map((i) => i.id)).toEqual(['a', 'b']);
  });
});
