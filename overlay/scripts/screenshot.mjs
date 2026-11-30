// Headless screenshots of the desktop helper UI. Run from the repo root:
//   node overlay/scripts/screenshot.mjs
// Uses Playwright from the parent node_modules. A stub replaces the Electron preload bridge.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const out = (n) => path.join(root, 'design', 'screens', n);
const url = (f) => pathToFileURL(path.join(root, 'overlay', f)).href;

const stub = (init) => {
  const handlers = {};
  window.__sabiEvents = [];
  window.__emit = (ch, v) => (handlers[ch] || []).forEach((fn) => fn(v));
  const ok = async () => init.state;
  window.sabi = {
    getState: async () => ({ ...init.state, sheet: '~/Documents/Sabi/sales-book.csv', session: 'wayland', ozone: 'x11' }),
    overlay: ok, clickThrough: ok, mode: ok, callout: async () => true, clear: async () => true, emergencyStop: ok, capturing: ok,
    openSheet: async () => '~/Documents/Sabi/sales-book.csv', checkSheet: async () => ({ ok: false, messages: [] }),
    pointed: () => {}, escape: () => {}, panelSize: async (o) => { window.__size = o; }, openTutor: async () => {},
    record: (kind, payload) => window.__sabiEvents.push({ kind, payload }), replayFile: async () => '',
    on: (ch, fn) => { (handlers[ch] ||= []).push(fn); },
  };
};

const browser = await chromium.launch();
try {
  // Panel at its natural size (320px wide, height fits content).
  const page = await browser.newPage({ viewport: { width: 360, height: 900 }, deviceScaleFactor: 2 });
  await page.addInitScript(stub, { state: { overlay: true, clickThrough: true, mode: 'idle', capturing: true } });
  await page.goto(url('panel.html'));
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.getElementById('next').click(); // step 1 -> 2 (opens book)
    await new Promise((r) => setTimeout(r, 50));
    document.getElementById('next').click(); document.getElementById('next').click(); // -> step 4: C2
    window.__emit('state', { overlay: true, clickThrough: true, mode: 'idle', capturing: true });
    document.getElementById('results').innerHTML = '';
    await new Promise((r) => setTimeout(r, 100));
  });
  const overflow = await page.evaluate(() => [...document.querySelectorAll('#panel main button, #panel main summary, #panel footer button')].filter((b) => b.offsetParent && (b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > document.getElementById('panel').getBoundingClientRect().right - 12)).map((b) => b.id || b.textContent));
  if (overflow.length) { console.error('overflowing controls:', overflow); process.exitCode = 1; }
  const panel = page.locator('#panel');
  await panel.screenshot({ path: out('desktop-panel.png'), omitBackground: true });
  const box = await panel.boundingBox();
  console.log('panel', box.width, 'x', box.height, 'events', await page.evaluate(() => window.__sabiEvents.length));
  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { document.body.style.background = '#F5F3EE'; document.getElementById('panel').style.margin = '32px'; });
    await page.screenshot({ path: out(`desktop-helper-${width}x${height}.png`), scale: 'css' });
  }
  await page.evaluate(() => { document.getElementById('panel').style.margin = ''; });
  await page.setViewportSize({ width: 360, height: 900 });

  // Screen tools expanded: same overflow check, plus its own screenshot.
  await page.click('#toolsBox summary');
  await page.waitForTimeout(300);
  const over2 = await page.evaluate(() => [...document.querySelectorAll('#panel .tools button')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.id));
  if (over2.length) { console.error('overflowing tools:', over2); process.exitCode = 1; }
  await panel.screenshot({ path: out('desktop-panel-tools.png'), omitBackground: true });
  await page.click('#toolsBox summary');

  // Collapsed bubble.
  await page.click('#collapse');
  await page.locator('#bubble').screenshot({ path: out('desktop-panel-collapsed.png'), omitBackground: true });

  // Overlay over a mock spreadsheet backdrop, with a sample annotation.
  const ov = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ov.addInitScript(stub, { state: {} });
  await ov.goto(url('overlay.html'));
  await ov.evaluate(async () => {
    await document.fonts.ready;
    const g = document.createElement('div');
    g.style.cssText = 'position:fixed;inset:0;z-index:-1;background:#fff;background-image:linear-gradient(#d9d9d9 1px,transparent 1px),linear-gradient(90deg,#d9d9d9 1px,transparent 1px);background-size:120px 28px;background-position:60px 80px;font:13px sans-serif';
    const heads = ['Item', 'Qty', 'Cost each', 'Price each', 'Revenue', 'Total cost', 'Gross profit'];
    heads.forEach((h, k) => { const c = document.createElement('div'); c.textContent = h; c.style.cssText = `position:absolute;left:${66 + k * 120}px;top:87px;font-weight:600`; g.appendChild(c); });
    [['Yam', 113], ['5', 233]].forEach(([t, x]) => { const c = document.createElement('div'); c.textContent = t; c.style.cssText = `position:absolute;left:${x - 47}px;top:115px`; g.appendChild(c); });
    document.body.appendChild(g);
    window.__emit('state', { overlay: true, clickThrough: true, mode: 'point', capturing: true });
    window.__emit('callout', { x: 360, y: 122, cell: 'C2', text: 'In C2, type what she PAID for ONE yam: 1200.' });
    await new Promise((r) => setTimeout(r, 1200)); // let strokes finish drawing
  });
  await ov.screenshot({ path: out('desktop-overlay.png') });
  console.log('overlay ok');
} finally {
  await browser.close();
}
