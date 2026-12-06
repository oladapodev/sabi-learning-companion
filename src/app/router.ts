/** Hash routes for the app. Empty hash = landing page; `#/` = Learn. Pure, so it is unit tested. */
export type Page = 'welcome' | 'learn' | 'classes' | 'lessons' | 'explore' | 'lesson' | 'replay' | 'signin' | 'signup' | 'account' | 'sessions' | 'credits' | 'start' | 'computer' | 'bar' | 'link' | 'live';
/** `id`: the replay id, the onboarding step to open (#/start/2), or the sign-in code (#/link/<code>). */
export interface Route { page: Page; id?: string }
export type Tab = 'learn' | 'classes' | 'lessons' | 'account' | 'computer';

const SIMPLE: Record<string, Page> = {
  '': 'learn', classes: 'classes', replays: 'classes', lessons: 'lessons', explore: 'explore', lesson: 'lesson',
  signin: 'signin', signup: 'signup', account: 'account', 'account/sessions': 'sessions', 'account/credits': 'credits', welcome: 'welcome', computer: 'computer', bar: 'bar', live: 'live',
};

export function parseHash(hash: string): Route {
  const h = (hash ?? '').replace(/^#/, '');
  if (h === '') return { page: 'welcome' };
  const path = h.replace(/^\//, '').split('?')[0].replace(/\/+$/, '');
  if (path.startsWith('replay/')) {
    const id = safeDecode(path.slice(7));
    return id ? { page: 'replay', id } : { page: 'classes' };
  }
  if (path === 'replay') return { page: 'classes' };
  if (path.startsWith('link/')) { const code = safeDecode(path.slice(5)); return /^[\w-]{8,128}$/.test(code) ? { page: 'link', id: code } : { page: 'learn' }; }
  if (path === 'start') return { page: 'start' };
  if (path.startsWith('start/')) { const n = path.slice(6); return /^\d$/.test(n) ? { page: 'start', id: n } : { page: 'start' }; }
  return { page: SIMPLE[path] ?? 'learn' };
}

const PATHS: Record<Exclude<Page, 'replay' | 'welcome' | 'start' | 'link'>, string> = {
  learn: '#/', classes: '#/classes', lessons: '#/lessons', explore: '#/explore', lesson: '#/lesson',
  signin: '#/signin', signup: '#/signup', account: '#/account', sessions: '#/account/sessions', credits: '#/account/credits', computer: '#/computer', bar: '#/bar', live: '#/live',
};
/** The hash for a route. The landing page has no hash at all (''). */
export function hashOf(r: Route): string {
  if (r.page === 'welcome') return '';
  if (r.page === 'replay') return r.id ? `#/replay/${encodeURIComponent(r.id)}` : '#/classes';
  if (r.page === 'start') return r.id ? `#/start/${r.id}` : '#/start';
  if (r.page === 'link') return r.id ? `#/link/${encodeURIComponent(r.id)}` : '#/';
  return PATHS[r.page];
}

/** Class screens fill the window and have their own back button, so the app bars are hidden. */
export const isStage = (p: Page) => p === 'explore' || p === 'lesson' || p === 'replay' || p === 'live';
export const isAuth = (p: Page) => p === 'signin' || p === 'signup';
/** Pages that show the first-time questions (#/start) to someone who has not answered or skipped them. Never class screens or sign-in. */
export const asksFirst = (p: Page) => p === 'learn' || p === 'classes' || p === 'lessons' || p === 'account' || p === 'sessions' || p === 'credits';
/** Which navigation tab is lit for a page. */
export function tabOf(p: Page): Tab | null {
  if (p === 'learn') return 'learn';
  if (p === 'classes') return 'classes';
  if (p === 'lessons') return 'lessons';
  if (p === 'computer') return 'computer';
  if (p === 'account' || p === 'sessions' || p === 'credits') return 'account';
  return null;
}

function safeDecode(s: string) { try { return decodeURIComponent(s); } catch { return s; } }
