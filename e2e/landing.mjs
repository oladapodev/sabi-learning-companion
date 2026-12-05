// Browser check for the landing page: it must load without errors, trace its headline, offer the download for
// this computer, show the product pictures with the ring, list what Sabi does and how it works, list the downloads
// for every system, keep a steady frame rate while scrolling, and hand a typed question to the live class through
// the leave transition. Phone width must not scroll sideways.
// Usage: npm run build && node e2e/landing.mjs   (screenshots go to design/screens/landing/)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const PORT = '8823', BASE = `http://127.0.0.1:${PORT}`, OUT = new URL('../design/screens/landing/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT, GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  await page.locator('.hr-h1').waitFor();
  await page.waitForTimeout(500); await shot('01-headline-being-traced');
  await page.waitForTimeout(3400);
  assert.equal(await page.getByRole('heading', { name: 'Learn anything you want.' }).count(), 1, 'headline is readable by assistive tech');
  // the hero offers the app for this computer (Linux here) and Sabi in the browser, and names every system
  const main = page.locator('.hr-main');
  assert.match(await main.textContent(), /Download for Linux/);
  assert.match(await main.getAttribute('href'), /sabi-releases\/releases\/latest\/download\/Sabi-linux-x86_64\.AppImage$/);
  assert.match(await page.locator('.hr-os').textContent(), /Linux.*Windows.*Mac soon/);
  await shot('02-hero');

  // the product, shown: a film of a real class first, then real screens with the ring naming their parts
  await scrollTo('.sh'); await page.waitForTimeout(2500);
  assert.equal(await page.locator('.sh-tabs [role="tab"]').count(), 3);
  const film = page.locator('.sh-pic video');
  assert.match(await film.getAttribute('src'), /class\.mp4$/);
  assert.ok(await film.evaluate((v) => v.muted && v.loop && v.readyState >= 2 && v.videoWidth >= 1280), 'the film of a class loads');
  assert.ok(await film.evaluate((v) => !v.paused), 'the film plays by itself while it is on screen');
  await page.locator('.sh-pic').hover(); await page.getByRole('button', { name: 'Pause the film' }).click();
  assert.ok(await film.evaluate((v) => v.paused), 'the person can pause it');
  await shot('03-product-film');
  await page.getByRole('tab', { name: 'Teach me' }).click(); await page.waitForTimeout(700);
  assert.ok(await page.locator('.sh-pic img').evaluate((img) => img.complete && /lesson/.test(img.currentSrc) && img.naturalWidth > 1000), 'the lesson picture loads');
  await page.locator('.sh-list button', { hasText: 'What Sabi says about this part' }).click();
  assert.equal(await page.locator('.sh-ring b').textContent(), 'What Sabi says about this part');
  await shot('04-product-lesson');
  await page.getByRole('tab', { name: 'Learn' }).click(); await page.waitForTimeout(500);
  assert.equal(await page.locator('.sh-ring').count(), 0, 'no ring on pictures without marked parts');

  // frame times while the page is scrolled from top to bottom
  const frames = await page.evaluate(() => new Promise((done) => {
    const el = document.querySelector('.lp'), max = el.scrollHeight - el.clientHeight, times = []; let last = performance.now(), t0 = last;
    const tick = (now) => { times.push(now - last); last = now; const k = Math.min(1, (now - t0) / 7000); el.scrollTop = max * k; if (k < 1) requestAnimationFrame(tick); else done(times.slice(2)); };
    requestAnimationFrame(tick);
  }));
  const sorted = [...frames].sort((a, b) => a - b), avg = frames.reduce((a, b) => a + b, 0) / frames.length, p95 = sorted[Math.floor(sorted.length * 0.95)], slow = frames.filter((f) => f > 34).length;
  console.log(`scroll: ${frames.length} frames, average ${avg.toFixed(1)} ms, 95% under ${p95.toFixed(1)} ms, ${slow} frames over 34 ms`);

  await scrollTo('#lp-features'); await page.waitForTimeout(1500);
  assert.equal(await page.locator('.ftr li').count(), 6);
  await shot('05-what-sabi-does');
  await scrollTo('#lp-how'); await page.waitForTimeout(2500);
  assert.equal(await page.locator('.fw-lane').count(), 2);
  assert.equal(await page.locator('.fw-lane li').count(), 8);
  await shot('06-how-sabi-works');
  await scrollTo('#lp-desk'); await page.waitForTimeout(1800); await shot('07-on-your-computer');
  // downloads: every system has its card and sign; this computer's comes first
  await scrollTo('#lp-get'); await page.waitForTimeout(1500);
  assert.deepEqual(await page.locator('.dl-card h3').allTextContents(), ['Linux', 'Windows', 'Mac']);
  assert.equal(await page.locator('.dl-card[data-you] h3').textContent(), 'Linux');
  assert.equal(await page.locator('.dl-card .dl-os svg').count(), 3);
  assert.equal(await page.locator('a.dl-file').count(), 3, 'AppImage, .deb and the Windows installer');
  await shot('08-download');
  await scrollTo('#lp-start'); await page.waitForTimeout(1800); await shot('09-daily-classes');
  await scrollTo('.cl-ask'); await page.waitForTimeout(600); await shot('10-start');

  // a question typed at the end goes into a live class through the leave transition
  await page.getByRole('textbox', { name: 'What do you want to learn?' }).last().fill('How does rain form?');
  await page.getByRole('button', { name: 'Teach me' }).last().click();
  await page.locator('.lp').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.sabi-wipe').waitFor({ state: 'detached', timeout: 5000 });
  await page.getByText('How does rain form?').first().waitFor({ timeout: 5000 });
  await shot('11-class-opened');

  // phone
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(BASE + '/'); await page.locator('.hr-h1').waitFor(); await page.waitForTimeout(3600);
  assert.equal(await page.evaluate(() => { const el = document.querySelector('.lp'); return el.scrollWidth - el.clientWidth; }), 0, 'no sideways scroll on a phone');
  await shot('12-phone');
  await page.getByRole('button', { name: 'Menu' }).click(); await page.locator('#nv-sheet:not([hidden])').waitFor(); await shot('13-phone-menu');
  await page.locator('#nv-sheet').getByRole('button', { name: 'Open Sabi' }).click(); await page.locator('.lp').waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('.sabi-wipe').waitFor({ state: 'detached', timeout: 5000 }); await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300); await shot('14-app-home');

  assert.deepEqual(errors, [], 'no page errors');
  assert.ok(avg < 30, `scrolling stays smooth (average frame ${avg.toFixed(1)} ms)`);
  console.log('landing: ok');
} finally { await browser?.close(); srv.kill(); }
