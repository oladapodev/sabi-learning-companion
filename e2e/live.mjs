// A real talk with Sabi in a real browser, with a recorded question played into a fake microphone.
// It uses the live API (GEMINI_API_KEY in .env) and spends one guest class in a throwaway data folder, so it is
// run by hand, not in CI.
// Usage: npm run build && node e2e/live.mjs path/to/question.wav   (screenshots go to design/screens/live/)
// The WAV should start with about 14 s of silence, so the question cuts in while Sabi is talking.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const wav = process.argv[2];
if (!wav) { console.error('Give the path of a WAV file to play into the microphone.'); process.exit(2); }
const PORT = '8831', BASE = `http://127.0.0.1:${PORT}`, OUT = new URL('../design/screens/live/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT, SABI_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'sabi-live-')) }, stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(new Error('server failed'))); });
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve(wav)}%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ profile: { name: 'Tolu', age: '', school: '', reads: '', fields: [], done: true } })); });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const t0 = Date.now(); const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const look = async (name) => {
    const s = await page.evaluate(() => ({
      caption: document.querySelector('[data-testid="live-caption"]')?.textContent ?? document.querySelector('.lv-now p')?.textContent ?? '',
      you: !!document.querySelector('.lv-line p.you, .lv-now p.you'), blocks: document.querySelectorAll('.sb-board svg [data-id], .sb-board svg g.cb').length, objects: document.querySelectorAll('.sb-board svg > g > g').length,
      time: document.querySelector('.lv-time')?.textContent ?? '',
    }));
    await page.screenshot({ path: `${OUT}${name}.png` });
    console.log(at(), name, JSON.stringify(s));
    return s;
  };

  await page.goto(BASE + '/#/live');
  await page.locator('.cx-start h2').waitFor();
  await look('01-start');
  await page.getByLabel('What do you want to learn?').fill('How rain is made');
  await page.getByRole('button', { name: 'Start talking' }).click();
  await page.locator('.lv-time').waitFor({ timeout: 30000 });
  console.log(at(), 'talk is on');
  for (const [wait, name] of [[4000, '02-first-words'], [7000, '03-board'], [7000, '04-cut-in'], [9000, '05-answer'], [10000, '06-later']]) { await page.waitForTimeout(wait); await look(name); }
  await page.getByRole('button', { name: 'Type instead' }).click();
  await page.getByLabel('Type to Sabi').fill('Thank you. Please give me the three things to remember.');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForTimeout(12000); await look('07-typed');
  await page.getByRole('button', { name: 'End', exact: true }).click();
  await page.waitForTimeout(600); await look('08-ended');
  console.log('page errors:', errors.length ? errors : 'none');
} finally {
  await browser?.close();
  srv.kill();
}
