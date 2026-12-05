// Real-browser end-to-end walkthrough (Playwright, Chromium headless shell).
// Usage: npm run build && node e2e/walkthrough.mjs            (fast acceptance run)
//        DEMO=1 node e2e/walkthrough.mjs                       (paced run, records video to demo/)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const DEMO = !!process.env.DEMO;
const PORT = 8799;
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(PORT), AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', YARNGPT_API_KEY: '', ELEVENLABS_API_KEY: '' }, stdio: 'pipe' });
await new Promise((r) => srv.stdout.once('data', r));
const pause = (ms) => new Promise((r) => setTimeout(r, DEMO ? ms : Math.min(ms, 60)));
const log = (...a) => console.log('✓', ...a);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true, ...(DEMO ? { recordVideo: { dir: 'demo/raw', size: { width: 1280, height: 720 } } } : {}) });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.getByText('Practice ledger inside Sabi. This is not Microsoft Excel.').waitFor();
  await page.getByText('Lesson steps: scripted').waitFor();
  await page.getByText('Your questions: scripted answers (AI off)').waitFor();
  log('labels: practice ledger + scripted/no-AI status visible');
  // Use captions mode so the run is deterministic without a speech engine.
  await page.locator('details.settings summary').click();
  await page.locator('details.settings select').last().selectOption('captions');
  await page.locator('details.settings summary').click();
  await pause(800);
  await page.getByRole('button', { name: '▶ Start lesson' }).click();
  const caption = page.getByTestId('tutor-says');
  await caption.filter({ hasText: 'I am Sabi' }).waitFor();
  log('lesson started, caption shown');

  // Stop cancels narration and freezes the illustration.
  await pause(1500);
  await page.getByRole('button', { name: '■ Stop' }).click();
  assert.equal(await page.locator('svg.scene.halted').count(), 1);
    log('Stop cancels narration and halts the scene animation');
  await page.getByRole('button', { name: '↻ Repeat' }).click();
  await page.waitForFunction(() => !document.querySelector('svg.scene.halted'), null, { timeout: 2000 });
  await page.getByRole('button', { name: '🐢 Slower' }).click();
  assert.equal(await page.getByRole('button', { name: '🐢 Slower' }).getAttribute('aria-pressed'), 'true');
  log('Repeat and Slower restart narration');

  const choose = async (label, wait = 3000) => { await pause(wait); await page.getByRole('button', { name: label, exact: true }).click(); };
  const answer = async (cell, value, wait = 2500) => {
    await pause(wait);
    const el = page.locator(`[data-cell="${cell}"]`);
    assert.equal(await page.locator(`td.target [data-cell="${cell}"]`).count(), 1, `target ${cell} highlighted`);
    await el.fill('');
    if (DEMO) await el.pressSequentially(value, { delay: 120 }); else await el.fill(value);
    await pause(500);
    await el.press('Enter');
  };
  // Draw an ellipse on the board, in board (viewBox 400x290) coordinates, with real mouse events.
  const drawCircle = async (cx, cy, rx, ry, wait = 2500) => {
    await pause(wait);
    const box = await page.getByTestId('board-canvas').boundingBox();
    const P = (a) => [box.x + ((cx + rx * Math.cos(a)) / 400) * box.width, box.y + ((cy + ry * Math.sin(a)) / 290) * box.height];
    await page.mouse.move(...P(0)); await page.mouse.down();
    for (let i = 1; i <= 28; i++) await page.mouse.move(...P((i / 28) * Math.PI * 2.1), { steps: DEMO ? 3 : 1 });
    await page.mouse.up();
  };

  // Learner asks a question; Sabi answers without moving on.
  await pause(1500);
  await page.getByRole('button', { name: 'What will I learn?' }).click();
  await page.locator('.msg.answer').filter({ hasText: 'sales book' }).waitFor();
  log('learner-chosen question answered; lesson waits');
  await choose("Yes, let's start");
  await choose('Okay, I understand', 4000);
  // Board: wrong drawing (all yams) is diagnosed, then a correct circle around one yam passes.
  await drawCircle(200, 110, 175, 34, 3000);
  await caption.filter({ hasText: 'more than one yam' }).waitFor();
  assert.equal(await page.locator('svg.marks .mark').count(), 1);
  log('drawing round all yams diagnosed; tutor mark shown on board');
  await pause(2500);
  await page.getByRole('button', { name: 'Clear' }).click();
  await drawCircle(135, 110, 40, 30, 800);
  await caption.filter({ hasText: 'one yam' }).waitFor();
  assert.equal(await caption.textContent().then((t) => /separate boxes/.test(t)), true);
  log('circling one yam with the mouse accepted');
  await choose('Okay, I understand', 5000);
  await answer('0-item', 'Yam');
  await answer('0-quantity', '5');
  await answer('0-unitCost', '₦1,200');
  await answer('0-unitPrice', '10,000');
  await page.locator('.hint-badge').waitFor();
  assert.match(await caption.textContent(), /ONE yam only/);
  log('wrong unit price (₦10,000) gets a targeted visual hint and stays on the same cell');
  await pause(5000);
  await answer('0-unitPrice', '2,000', 300);
  await page.locator('.msg.ok').last().waitFor();
  log('retry accepted');
  // Typed free question.
  await pause(2000);
  await page.getByLabel('Ask Sabi a question').fill('why do we multiply?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await caption.filter({ hasText: 'Multiplying' }).waitFor();
  log('typed question answered from script');
  await choose('Let me try', 3500);
  await answer('0-revenue', '10000');
  await answer('0-totalCost', '6,000', 3000);
  await answer('0-profit', '10000', 3000);
  assert.match(await caption.textContent(), /Take away the total cost/);
  log('revenue-as-profit mistake diagnosed');
  await answer('0-profit', '4000', 4000);
  await choose('Okay, I understand', 5000);
  await choose("Yes, I'm ready", 5000);
  await drawCircle(87, 230, 62, 28, 2500);
  await caption.filter({ hasText: 'PAID' }).waitFor();
  await page.getByRole('button', { name: 'Clear' }).click();
  await drawCircle(257, 230, 62, 28, 2500);
  log('practice board: paid tag diagnosed, selling tag accepted');
  const prac = await caption.textContent();
  assert.ok(!/40,?000|28,?000|12,?000/.test(prac), 'practice does not reveal answer');
  assert.equal(await page.locator('[data-cell="1-quantity"]').inputValue(), '8');
  await answer('1-revenue', '5000', 4000);
  assert.match(await caption.textContent(), /only one basket/);
  log('practice wrong answer gets hint without revealing the answer');
  await answer('1-revenue', '40,000', 3000);
  await answer('1-totalCost', '28000');
  await answer('1-profit', '₦12,000');
  await page.locator('.msg.ok').filter({ hasText: 'did it yourself' }).waitFor();
  log('independent practice completed');
  await choose('Finish', 4000);
  await page.getByRole('button', { name: 'Start again' }).waitFor();
  const foot = await page.locator('tfoot').textContent();
  assert.match(foot, /₦50,000.*₦34,000.*₦16,000/);
  log('totals row correct (₦50,000 / ₦34,000 / ₦16,000)');

  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '⬇ Save as CSV' }).click()]);
  fs.mkdirSync('demo', { recursive: true });
  const csvPath = 'demo/exported-sales.csv';
  await dl.saveAs(csvPath);
  const csv = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  assert.equal(csv[0], 'Item,Quantity,Unit cost (NGN),Unit selling price (NGN),Revenue (NGN),Total cost (NGN),Gross profit (NGN)');
  assert.equal(csv[1], 'Yam,5,1200,2000,10000,6000,4000');
  assert.equal(csv[2], 'Tomatoes (basket),8,3500,5000,40000,28000,12000');
  log('CSV export downloaded with correct columns and values ->', csvPath);
  await pause(2500);

  // Reload: progress persists locally.
  await page.reload();
  assert.equal(await page.locator('[data-cell="0-unitPrice"]').inputValue(), '2,000');
  log('ledger persists across reload (localStorage)');

  // Keyboard: Tab reaches controls with visible focus.
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.tagName);
  assert.ok(['BUTTON', 'INPUT', 'SELECT', 'SUMMARY'].includes(focused));
  log('keyboard focus reaches interactive controls');

  // Narrow layout (small laptop / phone) stacks panes.
  await page.setViewportSize({ width: 420, height: 800 });
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector('.panes')).gridTemplateColumns.split(' ').length);
  assert.equal(cols, 1);
  log('responsive: single column under 900px');
  assert.deepEqual(errors, []);
  log('no page errors');
  console.log('\nALL E2E CHECKS PASSED');
} catch (e) {
  await page.screenshot({ path: 'demo/failure.png' }).catch(() => {});
  console.error('E2E FAILED:', e.message);
  process.exitCode = 1;
} finally {
  await ctx.close();
  await browser.close();
  srv.kill();
  if (DEMO) {
    const f = fs.readdirSync('demo/raw').filter((x) => x.endsWith('.webm')).map((x) => `demo/raw/${x}`).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (f) { fs.renameSync(f, 'demo/sabi-walkthrough.webm'); console.log('video: demo/sabi-walkthrough.webm'); }
  }
}
