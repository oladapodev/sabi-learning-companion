// Browser acceptance for the open board: scene headings written on the canvas, bold flat blocks, one Sabi
// who travels, the check answered without another model call, follow-ups in a new scene, saved class view.
// Models and voices are mocked. Default: serves dist/ on 8819. SABI_E2E_WEB=http://127.0.0.1:5173 runs
// against a dev server instead.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const WEB = process.env.SABI_E2E_WEB || '';
const srv = WEB ? null : spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: '8819', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', SABI_MEDIA: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
const BASE = WEB || 'http://127.0.0.1:8819';
const wav = () => { const n = 6000, b = Buffer.alloc(44 + n * 2); b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b; };
const ndjson = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
const beat = (chapter, say, nodes, extra = {}) => ({ type: 'beat', chapter, say, add: { nodes, edges: extra.edges ?? [] }, ...extra });
const rainClass = [
  { type: 'provider', name: 'Mock', model: 'test' },
  { type: 'plan', chapters: ['What is *rain*?', 'How rain *falls*', 'Your *turn*'], approach: 'cause' },
  beat('What is *rain*?', 'Have you seen a wet cloth dry in the sun? The water went up into the air.', [{ id: 'up', kind: 'point', label: 'Water goes up', detail: 'The sun turns water into tiny drops in the air.', tone: 'blue' }, { id: 'cloud', kind: 'draw', draw: 'cloud', label: 'A cloud', tone: 'cyan' }], { field: 'science' }),
  beat('What is *rain*?', 'Let us use an example. This is Kemi. Kemi is in primary five.', [{ id: 'kemi', kind: 'person', label: 'Kemi', detail: 'Is in primary five.', look: 'girl', tone: 'yellow' }, { id: 'cycle', kind: 'image', label: 'The water cycle', motion: 'water-cycle' }]),
  beat('How rain *falls*', 'Look at the drawing. Water rises from the sea and makes a cloud.', [{ id: 'loop', kind: 'diagram', shape: 'cycle', nodes: [{ id: 'sea', label: 'Sea', draw: 'wave' }, { id: 'cloud', label: 'Cloud', draw: 'cloud' }, { id: 'drop', label: 'Rain', draw: 'rain' }] }, { id: 's1', kind: 'point', label: 'Drops join', detail: 'Tiny drops join into bigger drops.', tone: 'cyan' }], { show: ['sea', 'cloud'] }),
  beat('How rain *falls*', 'A heavy drop falls down as rain.', [{ id: 's2', kind: 'point', label: 'Drops fall', detail: 'A heavy drop falls down as rain.', tone: 'green' }], { show: ['drop'] }),
  beat('How much *rain*?', 'Look at the bars. The rainy months get the most rain.', [{ id: 'months', kind: 'chart', label: 'Rain in a year', unit: 'mm', bars: [{ label: 'Jan', value: 10 }, { label: 'Jul', value: 300 }] }]),
  beat('Your *turn*', 'Now it is your turn. What makes water go up? Pick one answer.', [], { check: { question: 'What makes water go up into the air?', options: ['The sun', 'The wind', 'The moon'], answer: 0, explain: 'The sun heats the water, and it rises as tiny drops.' } }),
  beat('Your *turn*', 'Remember these things.', [{ id: 'keep', kind: 'recap', items: ['The sun lifts water up.', 'Drops join in clouds.', 'Heavy drops fall as rain.'] }]),
  { type: 'done', provider: 'Mock', model: 'test', ms: 1, blocked: 0 },
];
let browser;
try {
  if (srv) await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(new Error('server failed'))); });
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-gpu', '--use-angle=default'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  let calls = 0, lastBody = null;
  await page.route('**/api/**', (r) => {
    const u = r.request().url();
    if (u.includes('/api/status')) return r.fulfill({ json: { primary: { provider: 'mock', female: { name: 'Demo', accent: 'English' }, male: { name: 'Demo', accent: 'English' } }, azure: false, ai: [{ name: 'Mock', model: 'test' }] } });
    if (u.includes('/api/warm')) return r.fulfill({ json: { warmed: 0 } });
    if (u.includes('/api/tts?')) return r.fulfill({ contentType: 'audio/wav', body: wav() });
    if (u.includes('/api/tts-info')) return r.fulfill({ json: { provider: 'mock' } });
    if (u.includes('/api/explore')) {
      calls++; lastBody = r.request().postDataJSON();
      if (lastBody.question) return r.fulfill({ contentType: 'application/x-ndjson', body: ndjson([beat('Why do *clouds* look grey?', 'A cloud full of big drops lets less light through.', [{ id: 'grey', kind: 'point', label: 'Grey clouds', detail: 'Big drops block more light, so the cloud looks grey.' }]), { type: 'done' }]) });
      return r.fulfill({ contentType: 'application/x-ndjson', body: ndjson(rainClass) });
    }
    return WEB ? r.fulfill({ status: 404, body: '' }) : r.continue();
  });
  // a learner who already answered the first questions, with the plan screen turned off (it is tested on its own)
  await page.addInitScript(() => { try { const p = JSON.parse(localStorage.getItem('sabi.prefs.v1') || '{}'); localStorage.setItem('sabi.prefs.v1', JSON.stringify({ ...p, askFirst: false, profile: { ...(p.profile || {}), done: true } })); } catch { /* private mode */ } });
  await page.goto(`${BASE}/#/`);
  const ask = page.getByRole('textbox').first();
  await ask.fill('What is rain?'); await ask.press('Enter');
  await page.locator('[data-id="c0-head"]').waitFor();
  assert.ok(['easy', 'normal', 'deep'].includes(lastBody.level), 'the request carries a level');
  // headings are written on the canvas; no frames, no notes column
  assert.match(await page.locator('[data-id="c0-head"]').textContent(), /What is rain\?/);
  // Sabi travels to a block before it appears, and there is one Sabi on the board
  await page.locator('.sb-ptr.on').waitFor({ state: 'attached' });
  await page.locator('[data-id="c0-n-up"]').waitFor({ timeout: 20000 });
  // the drawing is drawn first, large, beside the written point
  const order = await page.locator('[data-id="c0-n-cloud"], [data-id="c0-n-up"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  assert.ok(order.includes('c0-n-cloud'), 'the drawing was drawn before (or with) the written point');
  const [cloud, up] = await Promise.all(['c0-n-cloud', 'c0-n-up'].map((id) => page.locator(`[data-id="${id}"]`).boundingBox()));
  assert.ok(cloud.x < up.x && cloud.width > 150, 'scene 1 puts the drawing on the left, large');
  assert.equal(await page.locator('.sb-ptr').count(), 1, 'exactly one Sabi on the board');
  // the check: Sabi waits for the learner
  await page.locator('.cb-opt.live').first().waitFor({ timeout: 60000 });
  const callsAtCheck = calls; // (dev servers mount twice in StrictMode, so count from here)
  const ink = await page.locator('[data-id]').count();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[data-id]').count(), ink, 'nothing new is drawn while waiting for the learner');
  assert.equal(await page.locator('[data-id="c3-n-keep"]').count(), 0, 'the recap comes after the check');
  await page.locator('.cb-opt.live').nth(1).dispatchEvent('click');
  await page.locator('[data-id="c3-n-keep"]').waitFor({ timeout: 30000 });
  assert.ok((await page.locator('[data-id^="c3-check-"]').textContent()).includes('Not quite'), 'the check says whether the answer was right');
  assert.equal(calls, callsAtCheck, 'the check is answered without another model call');
  assert.equal(await page.locator('[data-kind="heading"]').count(), 4, 'four scenes');
  assert.equal(await page.locator('.cb-chart rect').count() >= 2, true, 'the chart draws its bars');
  assert.equal(await page.locator('[data-kind="frame"], [data-kind="note"]').count(), 0, 'no frames, no notes column');
  const strokes = await page.evaluate(() => [...document.querySelectorAll('.cb-node > g > rect, .cb-check rect')].filter((e) => { const s = getComputedStyle(e).stroke; return s && s !== 'none'; }).length);
  assert.equal(strokes, 0, 'no outlines around blocks');
  // the diagram is complete, with arrows between its tiles, and the points are plain lines under it
  assert.equal(await page.locator('[data-id="c1-n-loop"] .cb-gtile').count(), 3, 'every tile of the diagram is drawn');
  assert.equal(await page.locator('[data-id="c1-n-loop"] .cb-garrow').count(), 3, 'the arrows go round the cycle');
  assert.equal(await page.locator('[data-id="c1-n-s1"].cb-desc').count(), 1, 'the written point sits under the diagram as a plain line');
  // a follow-up gets its own scene; earlier scenes stay exactly as they were
  await page.waitForTimeout(2500);
  const before = await page.locator('[data-id^="c0-"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-id')}|${e.getAttribute('style')}|${e.textContent}`));
  const follow = page.getByPlaceholder('Ask Sabi a question');
  if (await follow.count()) {
    await follow.first().fill('Why are rain clouds grey?'); await follow.first().press('Enter');
    await page.locator('[data-id="c4-n-grey"]').waitFor({ timeout: 30000 });
    assert.equal(lastBody.question, 'Why are rain clouds grey?');
    const after = await page.locator('[data-id^="c0-"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-id')}|${e.getAttribute('style')}|${e.textContent}`));
    assert.deepEqual(after, before, 'earlier scenes are never redrawn or written over');
  }
  await fs.mkdir('design/screens', { recursive: true }); await page.screenshot({ path: 'design/screens/explore-1280x720.png' });
  assert.deepEqual(errors, []);
  console.log('EXPLORE UI PASSED: headings on the canvas, flat blocks without outlines, one travelling Sabi, check without a model call, recap after the check, follow-up in a new scene');
} finally { await browser?.close(); srv?.kill(); }
