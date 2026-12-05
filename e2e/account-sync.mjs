// Classes follow the account: made on one browser, seen on another after sign-in; deleted on one, gone on the other.
// Two separate browser profiles (own cookies, own IndexedDB) against the real server with a temporary data folder. No paid calls.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 8833;
const base = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-sync-e2e-'));
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(PORT), SABI_DATA_DIR: dataDir, NODE_ENV: 'test', SABI_PUBLIC_DEMO: '', VERCEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(Error('server exited'))); });
  browser = await chromium.launch();
  const errors = [];
  async function device() {
    const ctx = await browser.newContext();
    await ctx.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/api/status', (r) => r.fulfill({ json: { azure: false, primary: null, ai: [] } }));
    await page.route('**/api/warm*', (r) => r.fulfill({ json: {} }));
    await page.route('**/api/explore', (r) => r.fulfill({ contentType: 'application/x-ndjson', body: [...Array.from({ length: 2 }, (_, i) => ({ type: 'beat', say: `Saved explanation ${i + 1}.`, chapter: `Part ${i + 1}`, diagram: { title: 'Synced', nodes: [{ id: 'n', label: `Idea ${i + 1}`, visual: 'book', column: 0, row: 0 }], edges: [] } })), { type: 'done' }].map((x) => JSON.stringify(x)).join('\n') + '\n' }));
    return page;
  }
  const library = (page) => page.getByRole('region', { name: 'Your classes' });

  // Laptop: make a class as a guest, then create an account. The class goes to the account.
  const laptop = await device();
  await laptop.goto(base + '/#/');
  await laptop.getByRole('textbox', { name: 'What do you want to learn?' }).fill('Synced topic');
  await laptop.getByRole('button', { name: 'Teach me', exact: true }).click();
  await laptop.locator('.cx[data-saved]').waitFor();
  await laptop.goto(base + '/#/signup');
  await laptop.getByLabel('Your name').fill('Ada');
  await laptop.getByLabel('Email').fill('ada@example.com');
  await laptop.getByLabel('Password', { exact: true }).fill('correct horse');
  await laptop.getByRole('button', { name: 'Create account' }).click();
  await laptop.waitForFunction(() => !location.hash.startsWith('#/signup'));
  await laptop.goto(base + '/#/classes');
  await laptop.getByText(/^Saved to your account\./).waitFor({ timeout: 15000 });

  // Phone: a different browser. Guest first: the line asks to sign in. Then sign in: the class appears.
  const phone = await device();
  await phone.goto(base + '/#/classes');
  await phone.getByText('Sign in to keep your classes on every device.').waitFor();
  await phone.goto(base + '/#/signin');
  await phone.getByLabel('Email').fill('ada@example.com');
  await phone.getByLabel('Password', { exact: true }).fill('correct horse');
  await phone.locator('form.ax-auth-form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await phone.waitForFunction(() => !location.hash.startsWith('#/signin'));
  await phone.goto(base + '/#/classes');
  await library(phone).getByRole('heading', { name: 'Synced topic', exact: true }).waitFor({ timeout: 15000 });
  await phone.getByText(/^Saved to your account\./).waitFor();

  // Delete on the phone: it says it leaves the account too, and the laptop drops it on its next look.
  await library(phone).getByRole('button', { name: 'Delete Synced topic' }).click();
  await phone.getByText('will be removed from this device and from your account', { exact: false }).waitFor();
  await phone.getByRole('button', { name: 'Delete', exact: true }).click();
  await library(phone).getByRole('heading', { name: 'Synced topic', exact: true }).waitFor({ state: 'detached' });
  // the delete is pushed after a short quiet moment
  const deadline = Date.now() + 20000;
  let gone = false;
  while (!gone && Date.now() < deadline) {
    const list = await phone.evaluate(() => fetch('/api/account/classes').then((r) => r.json()));
    gone = list.classes.length === 1 && list.classes[0].deletedAt > 0;
    if (!gone) await phone.waitForTimeout(500);
  }
  assert.ok(gone, 'delete reached the account');
  await laptop.reload();
  await laptop.getByText(/^Saved to your account\./).waitFor({ timeout: 15000 });
  await library(laptop).getByRole('heading', { name: 'Synced topic', exact: true }).waitFor({ state: 'detached', timeout: 15000 });

  // Both browsers show as their own signed-in device.
  const sessions = await laptop.evaluate(() => fetch('/api/account/sessions').then((r) => r.json()));
  assert.equal(sessions.sessions.length, 2);
  assert.deepEqual(errors, []);
  console.log('ACCOUNT SYNC PASSED: guest class adopted at sign-up, seen on a second browser, delete leaves both, plain status line');
} finally {
  await browser?.close();
  srv.kill();
}
