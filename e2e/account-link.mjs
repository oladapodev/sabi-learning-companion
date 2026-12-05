// Desktop app "Sign in with your browser": the button (with a stand-in bridge), polling, a yes, a no, Cancel, and the new
// session shown as its own device. The yes/no are sent the way src/app/pages/Link.tsx sends them. Temporary data folder.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
const PORT = 8834, base = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-link-check-'));
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(PORT), SABI_DATA_DIR: dataDir, NODE_ENV: 'test', SABI_PUBLIC_DEMO: '', VERCEL: '', SABI_PUBLIC_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(Error('exit'))); });
  browser = await chromium.launch();
  const errors = [];
  const prefs = () => localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } }));
  // normal browser, signed in
  const web = await (await browser.newContext()).newPage(); await web.addInitScript(prefs);
  web.on('pageerror', (e) => errors.push('web: ' + e.message));
  await web.goto(base + '/#/');
  const su = await web.evaluate(() => fetch('/api/account/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Grace', email: 'g@example.com', password: 'correct horse' }) }).then((r) => r.status));
  assert.equal(su, 201);
  // desktop app: a page with the bridge
  const appCtx = await browser.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) sabi/0.1.0 Chrome/140.0 Electron/38.0.0 Safari/537.36' });
  const app = await appCtx.newPage();
  await app.addInitScript(prefs);
  await app.addInitScript(() => { window.sabi = { call: async (name, payload) => { if (name === 'link.open') { window.__opened = payload.url; return true; } if (name === 'state') return null; return null; }, on() {} }; });
  app.on('pageerror', (e) => errors.push('app: ' + e.message));
  await app.goto(base + '/#/signin');
  await app.getByRole('button', { name: 'Sign in with your browser' }).click();
  await app.getByText('Waiting for you to say yes in your browser…').waitFor();
  const url = await app.evaluate(() => window.__opened);
  assert.match(url, new RegExp(`^${base}/#/link/[A-Za-z0-9_-]{22}$`));
  const code = url.split('/#/link/')[1];
  // what LinkPage does on "Yes, sign in"
  const info = await web.evaluate((code) => fetch('/api/account/link/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).then((r) => r.json()), code);
  assert.equal(info.device, 'Sabi app on Linux');
  const ok = await web.evaluate((code) => fetch('/api/account/link/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).then((r) => r.json()), code);
  assert.equal(ok.state, 'approved');
  await app.waitForFunction(() => !location.hash.startsWith('#/signin'), null, { timeout: 15000 });
  const me = await app.evaluate(() => fetch('/api/account/me').then((r) => r.json()));
  assert.equal(me.user.name, 'Grace');
  const s = await web.evaluate(() => fetch('/api/account/sessions').then((r) => r.json()));
  assert.deepEqual(s.sessions.map((x) => x.device).filter((d) => d.startsWith('Sabi app')), ['Sabi app on Linux']);
  // Cancel path and refusal path
  await app.evaluate(() => fetch('/api/account/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
  await app.goto(base + '/#/signin'); await app.reload();
  await app.getByRole('button', { name: 'Sign in with your browser' }).click();
  await app.getByText('Waiting for you to say yes in your browser…').waitFor();
  const code2 = (await app.evaluate(() => window.__opened)).split('/#/link/')[1];
  await web.evaluate((code) => fetch('/api/account/link/refuse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), code2);
  await app.getByText('You said no in your browser. The app is not signed in.').waitFor({ timeout: 10000 });
  await app.getByRole('button', { name: 'Sign in with your browser' }).click();
  await app.getByRole('button', { name: 'Cancel' }).click();
  await app.getByRole('button', { name: 'Sign in with your browser' }).waitFor();
  // a normal browser never shows the button
  await web.goto(base + '/#/signin');
  assert.equal(await web.getByRole('button', { name: 'Sign in with your browser' }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('ACCOUNT LINK PASSED: desktop button, browser yes signs the app in as its own device, a no, cancel, hidden in a normal browser');
} finally { await browser?.close(); srv.kill(); }
