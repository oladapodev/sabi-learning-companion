// Real-browser end-to-end walkthrough (Playwright, Chromium headless shell).
// Usage: npm run build && node e2e/walkthrough.mjs            (fast acceptance run)
//        DEMO=1 node e2e/walkthrough.mjs                       (paced run, records video to demo/)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const DEMO = !!process.env.DEMO;
const PORT = 8799;
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, PORT: String(PORT), AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '' }, stdio: 'pipe' });
await new Promise((r) => srv.stdout.once('data', r));
const pause = (ms) => new Promise((r) => setTimeout(r, DEMO ? ms : Math.min(ms, 60)));
const log = (...a) => console.log('✓', ...a);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true, ...(DEMO ? { recordVideo: { dir: 'demo/raw', size: { width: 1366, height: 768 } } } : {}) });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.getByText('Practice ledger inside Sabi. This is not Microsoft Excel.').waitFor();
  await page.getByText('Scripted lesson · no AI model').waitFor();
  log('labels: practice ledger + scripted/no-AI status visible');
  // Use captions mode so the run is deterministic without a speech engine.
  await page.locator('details.settings summary').click();
  await page.locator('details.settings select').selectOption('captions');
  await page.locator('details.settings summary').click();
  await pause(800);
  await page.getByRole('button', { name: '▶ Start lesson' }).click();
  const caption = page.locator('p.caption');
  await caption.filter({ hasText: 'Welcome' }).waitFor();
  log('lesson started, caption shown');

  // Stop cancels narration and freezes the illustration.
  await pause(1500);
  await page.getByRole('button', { name: '■ Stop' }).click();
  assert.equal(await page.locator('svg.scene.halted').count(), 1);
  assert.equal(await page.getByRole('button', { name: '■ Stop' }).count(), 0);
  log('Stop cancels narration and halts the scene animation');
  await page.getByRole('button', { name: '↻ Repeat' }).click();
  await page.waitForFunction(() => !document.querySelector('svg.scene.halted'), null, { timeout: 2000 });
  await page.getByRole('button', { name: '🐢 Slower' }).click();
  assert.equal(await page.getByRole('button', { name: '🐢 Slower' }).getAttribute('aria-pressed'), 'true');
  log('Repeat and Slower restart narration');

  const next = async (n = 1, wait = 3500) => { for (let i = 0; i < n; i++) { await pause(wait); await page.getByRole('button', { name: /Next →|Finish/ }).click(); } };
  const answer = async (cell, value, wait = 2500) => {
    await pause(wait);
    const el = page.locator(`[data-cell="${cell}"]`);
    await assertFocusedTarget(cell);
    await el.fill('');
    if (DEMO) await el.pressSequentially(value, { delay: 120 }); else await el.fill(value);
    await pause(500);
    await el.press('Enter');
  };
  async function assertFocusedTarget(cell) {
    assert.equal(await page.locator(`td.target [data-cell="${cell}"]`).count(), 1, `target ${cell} highlighted`);
  }

  await next(2, 4500); // intro, story
  await next(1, 5000); // separate quantity/price
  await answer('0-item', 'Yam');
  await answer('0-quantity', '5');
  await answer('0-unitCost', '₦1,200');
  // Deliberate mistake: total revenue typed into the unit price cell.
  await answer('0-unitPrice', '10,000');
  await page.locator('.hint-badge').waitFor();
  assert.match(await caption.textContent(), /price of only ONE yam/);
  assert.equal(await page.locator('td.target [data-cell="0-unitPrice"]').count(), 1);
  log('wrong unit price (₦10,000) gets a targeted visual hint and stays on the same cell');
  await pause(6000);
  await answer('0-unitPrice', '2,000', 300);
  await caption.filter({ hasText: 'Correct' }).waitFor();
  log('retry accepted');
  await next(1, 5000);
  await answer('0-revenue', '10000');
  await answer('0-totalCost', '6,000', 3500);
  await answer('0-profit', '10000', 3000);
  assert.match(await caption.textContent(), /Subtract total cost/);
  log('revenue-as-profit mistake diagnosed');
  await answer('0-profit', '4000', 4000);
  await next(1, 9000); // transport explanation
  await next(1, 5000); // not full net profit
  await next(1, 3000); // practice intro
  const prac = await caption.textContent();
  assert.ok(!/40,?000|28,?000|12,?000/.test(prac), 'practice does not reveal answer');
  assert.equal(await page.locator('[data-cell="1-quantity"]').inputValue(), '8');
  await answer('1-revenue', '5000', 5000);
  assert.match(await caption.textContent(), /only one basket/);
  log('practice wrong answer gets hint without revealing the answer');
  await answer('1-revenue', '40,000', 3000);
  await answer('1-totalCost', '28000');
  await answer('1-profit', '₦12,000');
  await caption.filter({ hasText: 'did it yourself' }).waitFor();
  log('independent practice completed');
  await next(1, 4000);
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
