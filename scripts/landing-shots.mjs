// Makes the pictures the landing page shows (public/landing/*.png) from the real app, at twice the size so they
// stay sharp. The desktop pages are driven by a stand-in engine, so nothing on this computer is touched.
// Needs the dev server:  npm run dev   then   node scripts/landing-shots.mjs [class]
// `class` also takes a real class (one AI class from the local server); without it that picture is left as it is.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.SABI_WEB || 'http://127.0.0.1:5199/';
const OUT = new URL('../public/landing/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const prefs = { gender: 'female', rate: 1, theme: 'dark', aiOn: true, askFirst: false, profile: { name: 'Ada', age: '', school: '', how: [], fields: [], voice: '', done: true } };

/** The stand-in engine: a lesson on a spreadsheet, shown at a chosen part. */
const engine = (opt) => {
  const handlers = {};
  const emit = (ev, data) => (handlers[ev] || []).forEach((f) => f(structuredClone(data)));
  const names = ['Tabs', 'Clipboard', 'Font', 'Name Box', 'Formula bar', 'The grid of cells', 'Sheet tabs'];
  const dos = ['Click cell A1', 'Type 12 and press Enter', 'Type 7 in A2', 'Type =A1+A2 in A3'];
  const at = opt.at ?? 4;
  const lesson = {
    title: 'LibreOffice Calc: do sums', phase: at > 6 ? 'practice' : 'tour', at, picking: false,
    say: 'This long white box is the formula bar. It shows what is inside the cell you clicked. You can also type here to change the cell.',
    parts: [...names.map((name, i) => ({ n: i + 1, kind: 'part', name, status: i < at ? 'done' : i === at ? 'now' : 'todo' })), ...dos.map((name, i) => ({ n: i + 8, kind: 'do', name, status: 'todo' }))],
  };
  const S = {
    platform: 'linux', shape: 'app', server: location.origin,
    settings: { mode: 'teach', speed: 'normal', theme: 'dark', askWords: ['send', 'delete', 'pay', 'buy', 'install', 'sign out'], neverApps: [], stopKey: 'Ctrl + Alt + Esc', pointer: { color: 'yellow', size: 'normal', ring: true }, voice: true, onTop: false, startAs: 'app', useVision: true, realInput: 'ask', hideOnTask: true, windowOnly: true, fitApp: true },
    perms: { see: 'ok', control: 'ok', point: 'ok' },
    task: opt.idle ? null : { id: 't1', text: 'Teach me how to use LibreOffice Calc to do sums', mode: 'teach', app: 'LibreOffice Calc', status: 'waiting', steps: [], question: null, error: null, startedAt: Date.now() - 9000, endedAt: null, answer: null, lesson },
    history: [], browser: { on: false, imported: null },
  };
  const BAR = { open: !opt.closed, side: 'right', up: true, width: opt.width || 560, bubble: 0 };
  window.sabi = {
    on(ev, f) { (handlers[ev] ||= []).push(f); },
    async call(name, p = {}) {
      if (name === 'state') return structuredClone(S);
      if (name === 'bar.layout') { Object.assign(BAR, p); if (!BAR.open) BAR.bubble = 0; return { ...BAR }; }
      if (name === 'bar.drag') return { ...BAR };
      return undefined;
    },
  };
  void emit;
};

const b = await chromium.launch();
const page = async (w, h, opt) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await ctx.addInitScript((p) => localStorage.setItem('sabi.prefs.v1', JSON.stringify(p)), prefs);
  if (opt) await ctx.addInitScript(engine, opt);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('page error:', e.message));
  return p;
};

// 1. A lesson on an app, in the desktop window
{ const p = await page(1280, 800, { at: 4 }); await p.goto(BASE + '#/computer'); await p.waitForTimeout(1800); await p.screenshot({ path: OUT + 'lesson.png' }); await p.context().close(); }
// 2. The Computer page, ready for a task
{ const p = await page(1280, 800, { idle: true }); await p.goto(BASE + '#/computer'); await p.waitForTimeout(1800); await p.screenshot({ path: OUT + 'computer.png' }); await p.context().close(); }
// 3. The small bar with what Sabi says, and closed into Sabi
{ const p = await page(560, 196, { at: 4 }); await p.goto(BASE + '#/bar'); await p.waitForTimeout(1800); await p.screenshot({ path: OUT + 'bar.png', omitBackground: true }); await p.context().close(); }
{ const p = await page(72, 72, { at: 4, closed: true }); await p.goto(BASE + '#/bar'); await p.waitForTimeout(1500); await p.screenshot({ path: OUT + 'bar-closed.png', omitBackground: true }); await p.context().close(); }
// 4. Learn, the home of the app
{ const p = await page(1280, 800); await p.goto(BASE + '#/'); await p.waitForTimeout(2200); await p.screenshot({ path: OUT + 'learn.png' }); await p.context().close(); }
// 5. A real class (optional: uses one class from the local server)
if (process.argv.includes('class')) {
  const p = await page(1440, 900);
  // No sound card here: pretend each sentence plays for a few seconds, so the class runs as it does for a person.
  await p.context().addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { const el = this; setTimeout(() => el.dispatchEvent(new Event('ended')), 3200); return Promise.resolve(); };
  });
  await p.goto(BASE + '#/');
  await p.waitForTimeout(1500);
  await p.fill('#learn-ask', 'Where does the money in my shop go?');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.cx', { timeout: 30000 });
  // The board changes all the time: take a few frames and keep the fullest one by hand (class-1.png … class-5.png).
  await p.waitForTimeout(Number(process.env.CLASS_WAIT || 38000));
  for (let i = 1; i <= 5; i++) { await p.screenshot({ path: `${OUT}class-${i}.png` }); await p.waitForTimeout(13000); }
  await p.context().close();
}
await b.close();
console.log('pictures written to', OUT);
