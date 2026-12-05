// Canvas-first acceptance suite. All AI and speech requests are local mocks: zero paid calls.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const port = 8809;
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(port), GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', YARNGPT_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((resolve, reject) => { srv.stdout.once('data', resolve); srv.once('exit', code => reject(new Error(`Server exited ${code}`))); });
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
await fs.mkdir('design/screens', { recursive: true });
// A short real PCM clip exercises the browser media stack without synthesising speech.
function wav(seconds = 0.2) { const n = Math.round(16000 * seconds), b = Buffer.alloc(44 + n * 2); b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 440 / 16000 * Math.PI * 2) * 600), 44 + i * 2); return b; }
let longAudio = false, aiCalls = 0;
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  // a learner who has finished the first-time questions and starts classes without the plan screen
  await page.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.route('**/api/status', r => r.fulfill({ json: { primary: { provider: 'elevenlabs', model: 'mock', female: { name: 'Demo', accent: 'English' }, male: { name: 'Demo', accent: 'English' } }, azure: true, ai: [{ name: 'Mock AI', model: 'local-test' }] } }));
await page.route('**/api/warm*', r => r.fulfill({ json: { ok: true } }));
await page.route('**/api/tts?*', r => r.fulfill({ contentType: 'audio/wav', body: wav(longAudio ? 8 : 0.2) }));
await page.route('**/api/tts-info?*', r => r.fulfill({ json: { provider: 'mock', voice: 'test' } }));
await page.route('**/api/audio/*', r => r.fulfill({ contentType: 'audio/wav', body: wav(1) }));
await page.route('**/api/tutor', r => { aiCalls++; return r.fulfill({ contentType: 'application/x-ndjson', body: [{ type: 'provider', name: 'Mock AI', model: 'local-test' }, { type: 'first', ms: 5 }, { type: 'beat', say: 'Count each yam one at a time.', ops: [{ op: 'circle', target: 'yam-1', tone: 'blue' }] }, { type: 'done', provider: 'Mock AI', model: 'local-test', ms: 10, blocked: 0 }].map(JSON.stringify).join('\n') + '\n' }); });
await page.addInitScript(() => {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { const promise = play.call(this); promise.then(() => { window.__testAudioPlaying = performance.now(); }).catch(() => {}); return promise; };
  const pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () { if (!this.paused) window.__testAudioPausedAt = performance.now(); return pause.call(this); };
  addEventListener('keydown', e => { if (e.key === 'Escape') window.__testEscapeAt = performance.now(); }, true);
});
const shot = async name => {
  for (const [width, height] of [[1280, 720], [1440, 900]]) { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); await page.screenshot({ path: `design/screens/${name}-${width}x${height}.png` }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal chrome overflow'); }
  await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(450);
};
const waitTurn = async () => { await page.waitForTimeout(200); await page.waitForFunction(() => document.querySelector('[data-testid="status"]')?.textContent.includes('Your turn'), null, { timeout: 20000 }); };
const index = () => page.evaluate(() => JSON.parse(localStorage.getItem('sabi.session.v3')).lesson.index);
const choose = async label => { await waitTurn(); await page.getByRole('button', { name: label, exact: true }).click(); };
const answer = async (cell, value) => { await waitTurn(); const el = page.locator(`[data-cell="${cell}"]`); await el.fill(value); await el.press('Enter'); };
const circle = async (cx, cy, rx, ry) => {
  await waitTurn(); await page.waitForTimeout(500);
  const matrix = await page.locator('.board-svg > g').evaluate(el => { const m = el.getScreenCTM(); return { a: m.a, d: m.d, e: m.e, f: m.f }; });
  const point = angle => [matrix.e + (cx + rx * Math.cos(angle)) * matrix.a, matrix.f + (cy + ry * Math.sin(angle)) * matrix.d];
  await page.mouse.move(...point(0)); await page.mouse.down(); for (let i = 1; i <= 36; i++) await page.mouse.move(...point(i / 36 * Math.PI * 2)); await page.mouse.up();
};
try {
  await page.goto(`http://127.0.0.1:${port}/#/`); await page.getByRole('button', { name: 'Start lesson', exact: true }).waitFor(); await page.evaluate(() => document.fonts.ready); await shot('home');
  await page.goto(`http://127.0.0.1:${port}/#/account`); await page.getByRole('heading', { name: 'Voice and AI' }).waitFor(); await shot('settings'); await page.goto(`http://127.0.0.1:${port}/#/`);
  await page.getByRole('button', { name: 'Start lesson', exact: true }).click(); await page.getByTestId('caption').waitFor(); await shot('lesson-start'); await waitTurn();
  const unchanged = await index(); await page.waitForTimeout(700); assert.equal(await index(), unchanged, 'tutor waits for learner'); await shot('your-turn');
  // Measure actual media.pause response to an Escape interruption while a long clip is playing.
  longAudio = true; await page.evaluate(() => { window.__testAudioPlaying = null; });
  await page.getByLabel('Message Sabi').fill('Help me count'); await page.getByLabel('Message Sabi').press('Enter');
  await page.waitForFunction(() => window.__testAudioPlaying != null);
  await page.waitForTimeout(150); await page.keyboard.press('Escape');
  const stop = await page.evaluate(() => ({ handler: window.__sabiBargeIn, pauseMs: window.__testAudioPausedAt - window.__testEscapeAt }));
  assert.ok(stop.pauseMs >= 0 && stop.pauseMs < 150, `actual audio stop ${stop.pauseMs}ms`); console.log('barge-in actual pause latency:', stop.pauseMs, 'ms'); longAudio = false;
  await choose("Yes, let's start"); await page.waitForTimeout(400); await shot('mid-beat'); await choose('Okay, I understand');
  await circle(40 + 135 * 1.25, 140 + 110 * 1.25, 40 * 1.25, 30 * 1.25); await page.waitForFunction(() => JSON.parse(localStorage.getItem('sabi.session.v3')).lesson.index === 3);
  await choose('Okay, I understand'); await answer('0-item', 'Yam'); await answer('0-quantity', '5'); await answer('0-unitCost', '1200'); await answer('0-unitPrice', '10000');
  await waitTurn(); assert.equal(await index(), 7, 'wrong price stays on same step'); assert.ok(await page.locator('[data-id] path').count() > 0); await shot('wrong-answer');
  const beforeResume = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sabi.session.v3')); return { id: s.sessionId, events: s.events.length }; });
  await page.goto(`http://127.0.0.1:${port}/#/`); await page.locator('.ax-continue').getByRole('button', { name: /^Continue/ }).click(); await waitTurn();
  const resumed = await page.evaluate(() => JSON.parse(localStorage.getItem('sabi.session.v3'))); assert.equal(resumed.sessionId, beforeResume.id); assert.ok(resumed.events.length >= beforeResume.events); assert.equal(resumed.lesson.index, 7); console.log('resume preserved lesson and replay history');
  await answer('0-unitPrice', '2000'); await choose('Let me try'); await waitTurn(); await shot('quiz');
  await page.getByRole('button', { name: 'Answer: 5 × ₦2,000', exact: true }).click();
  await answer('0-revenue', '10000'); await answer('0-totalCost', '6000'); await answer('0-profit', '4000'); await choose('Okay, I understand'); await choose("Yes, I'm ready");
  await circle(40 + 253 * 1.25, 560 + 230 * 1.25, 55, 24);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('sabi.session.v3')).lesson.index === 16);
  await answer('1-revenue', '40000'); await answer('1-totalCost', '28000'); await answer('1-profit', '12000'); await choose('Finish');
  await page.waitForTimeout(500); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('sabi.session.v3')).lesson.finished), true); assert.ok(aiCalls > 0);
  console.log('full lesson: real pen gestures, board quiz, diagnosed wrong answer and both rows passed');
  await page.getByRole('button', { name: 'Watch the replay', exact: true }).click(); await page.getByRole('button', { name: 'Play replay', exact: true }).waitFor();
  await page.locator('input[aria-label="Replay position"]').fill('1500'); await shot('replay');
  // Compress a copy of the actual lesson's event log for a practical export acceptance test.
  const fixtureId = await page.evaluate(async () => {
    const open = indexedDB.open('sabi-replays', 1); const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    const all = await new Promise(resolve => { const r = db.transaction('sessions').objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); });
    const original = all[0], ratio = 3000 / Math.max(1, original.duration);
    if (!original.events.some(e => e.kind === 'obj.add' && e.payload.id === 'book')) throw new Error('Initial table was not recorded');
    const fixture = { ...original, id: 'acceptance-replay', duration: 3000, events: original.events.map(e => ({ ...e, t: Math.round(e.t * ratio), payload: e.kind === 'obj.add' ? { ...e.payload, drawMs: Math.round((e.payload.drawMs ?? 0) * ratio) } : e.payload })) };
    await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readwrite'); tx.objectStore('sessions').put(fixture); tx.oncomplete = resolve; tx.onerror = reject; }); return fixture.id;
  });
  await page.goto(`http://127.0.0.1:${port}/#/replay/${fixtureId}`); await page.waitForFunction(() => document.querySelector('[data-testid="replay-time"]')?.textContent.includes('/ 0:03')); await page.getByRole('button', { name: 'Play replay', exact: true }).click(); await page.waitForTimeout(3400); await page.getByRole('button', { name: 'Play replay', exact: true }).waitFor(); assert.match(await page.getByTestId('replay-time').textContent(), /0:03 \/ 0:03/); console.log('replay reached end');
  const download = page.waitForEvent('download', { timeout: 30000 }); await page.getByRole('button', { name: 'Download video', exact: true }).click(); await shot('export');
  const video = await download; await video.saveAs('design/screens/acceptance-export.webm');
  // ffprobe validates the produced container and tracks outside the recording browser.
  const probe = spawn('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', 'design/screens/acceptance-export.webm']); let out = ''; for await (const c of probe.stdout) out += c; const code = await new Promise(resolve => probe.on('close', resolve)); assert.equal(code, 0); const info = JSON.parse(out); assert.ok(info.streams.some(s => s.codec_type === 'audio')); assert.ok(info.streams.some(s => s.codec_type === 'video')); assert.ok(Number(info.format.duration) > 0); console.log('WebM:', info.format.duration, 'seconds, audio + video tracks');
  await page.getByRole('button', { name: 'Download video', exact: true }).click(); await page.getByRole('button', { name: 'Cancel export', exact: true }).click(); await page.getByRole('button', { name: 'Download video', exact: true }).waitFor(); assert.equal(await page.locator('.export-error').count(), 0); console.log('export cancellation recovered');
  await page.route('**/api/audio/*', route => route.fulfill({ status: 404 })); await page.getByRole('button', { name: 'Download video', exact: true }).click(); await page.locator('.export-error', { hasText: 'saved voice clip is missing' }).waitFor(); console.log('missing clip produces actionable export error');
  await page.goto(`http://127.0.0.1:${port}/#/classes`); await page.getByRole('button', { name: 'Watch replay', exact: true }).first().waitFor();
  assert.deepEqual(errors, []); console.log('CANVAS ACCEPTANCE PASSED');
} catch (e) { await page.screenshot({ path: 'design/screens/failure.png' }); console.error(e); process.exitCode = 1; }
finally { await browser.close(); srv.kill(); }
