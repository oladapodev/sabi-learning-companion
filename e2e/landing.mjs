// Browser check for the landing page: it must load without errors, trace its headline, play the
// example lesson (and swap it from the field chips and tiles), keep a steady frame rate while scrolling, and hand a typed question to the live
// class through the leave transition. Phone width must not scroll sideways.
// Usage: npm run build && node e2e/landing.mjs   (screenshots go to design/screens/landing/)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const PORT = '8823', BASE = `http://127.0.0.1:${PORT}`, OUT = new URL('../design/screens/landing/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, PORT, GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(new Error('server failed'))); });
  // use the real graphics card when there is one; software rendering alone is not what visitors get
  browser = await chromium.launch({ args: ['--enable-gpu', '--use-angle=default'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // a learner who has finished the first-time questions and starts classes without the plan screen
  await page.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/api/status', (r) => r.fulfill({ json: { azure: false, primary: null, ai: [{ name: 'Mock', model: 'test' }] } }));
  await page.route('**/api/warm*', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/explore', (r) => r.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'provider', name: 'Mock', model: 'test' }) + '\n' }));
  const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });
  const scrollTo = (sel, block = 'start') => page.evaluate(([s, b]) => document.querySelector(s).scrollIntoView({ block: b, behavior: 'instant' }), [sel, block]);

  await page.goto(BASE + '/');
  await page.locator('.hx-h1').waitFor();
  await page.waitForTimeout(500); await shot('01-headline-being-traced');
  assert.equal(await page.getByRole('heading', { name: 'Learn anything you want.' }).count(), 1, 'headline is readable by assistive tech');
  // the example lesson plays once it is on screen: Sabi's pointer reaches a step and its note is written
  await scrollTo('.lc', 'center');
  await page.locator('.lc-notes li.on').waitFor({ timeout: 8000 });
  await shot('02-hero-lesson');
  // picking a field swaps the lesson
  await page.locator('.hx-fields').getByRole('button', { name: 'Science' }).click();
  await page.locator('.lp[data-field="science"]').waitFor();
  assert.match(await page.locator('.lc-title b').textContent(), /photosynthesis/);
  await page.locator('.lc-notes li.on').waitFor({ timeout: 8000 }); await shot('03-hero-science');

  // frame times while the page is scrolled from top to bottom
  const frames = await page.evaluate(() => new Promise((done) => {
    const el = document.querySelector('.lp'), max = el.scrollHeight - el.clientHeight, times = []; let last = performance.now(), t0 = last;
    const tick = (now) => { times.push(now - last); last = now; const k = Math.min(1, (now - t0) / 7000); el.scrollTop = max * k; if (k < 1) requestAnimationFrame(tick); else done(times.slice(2)); };
    requestAnimationFrame(tick);
  }));
  const sorted = [...frames].sort((a, b) => a - b), avg = frames.reduce((a, b) => a + b, 0) / frames.length, p95 = sorted[Math.floor(sorted.length * 0.95)], slow = frames.filter((f) => f > 34).length;
  console.log(`scroll: ${frames.length} frames, average ${avg.toFixed(1)} ms, 95% under ${p95.toFixed(1)} ms, ${slow} frames over 34 ms`);

  await scrollTo('#lp-how'); await page.waitForTimeout(3000); await shot('04-how-a-class-works');
  await scrollTo('#lp-fields'); await page.waitForTimeout(1500); await shot('05-fields');
  // a field tile loads that field's example class in the lesson card
  await page.getByRole('button', { name: 'See the History example class' }).click();
  await page.locator('.lp[data-field="history"]').waitFor();
  await scrollTo('#lp-start'); await page.waitForTimeout(1800); await shot('06-daily-classes');
  await scrollTo('.cl-ask'); await page.waitForTimeout(600); await shot('07-start');

  // typing a question leaves through the transition and opens the live class
  await page.getByRole('textbox', { name: 'What do you want to learn?' }).last().fill('How does rain form?');
  await page.getByRole('button', { name: 'Teach me' }).last().click();
  await page.waitForTimeout(300); await shot('08-leave-transition');
  // the app takes over: the class route is open, the landing page and the cover are gone, the question is shown
  await page.waitForFunction(() => location.hash === '#/explore', null, { timeout: 5000 });
  await page.locator('.lp').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.sabi-wipe').waitFor({ state: 'detached', timeout: 5000 });
  await page.getByText('How does rain form?').first().waitFor({ timeout: 5000 });
  await shot('09-class-opened');

  // phone width: no sideways scroll; the menu opens
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(BASE + '/'); await page.locator('.hx-h1').waitFor(); await page.waitForTimeout(3600);
  assert.equal(await page.evaluate(() => { const el = document.querySelector('.lp'); return el.scrollWidth - el.clientWidth; }), 0, 'no sideways scroll on a phone');
  await shot('10-phone');
  await page.getByRole('button', { name: 'Menu' }).click(); await page.locator('#nv-sheet:not([hidden])').waitFor(); await shot('11-phone-menu');
  await page.locator('#nv-sheet').getByRole('button', { name: 'Open Sabi' }).click(); await page.locator('.lp').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.sabi-wipe').waitFor({ state: 'detached', timeout: 5000 }); await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300); await shot('12-app-home');

  assert.deepEqual(errors, [], 'no page errors');
  assert.ok(avg < 30, `scrolling stays smooth (average frame ${avg.toFixed(1)} ms)`);
  console.log('landing: ok');
} finally { await browser?.close(); srv.kill(); }
