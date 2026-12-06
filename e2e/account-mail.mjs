// Browser check for the email steps of an account: sign up, confirm the address with the code from the mail,
// forget the password, and reset it with a code. The server writes its mails to a local outbox file
// (SABI_MAIL=outbox), so nothing leaves this computer.
// Usage: npm run build && node e2e/account-mail.mjs   (screenshots go to design/screens/account-mail/)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = '8835', BASE = `http://127.0.0.1:${PORT}`, OUT = new URL('../design/screens/account-mail/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(path.join(tmpdir(), 'sabi-mail-e2e-'));
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT, SABI_DATA_DIR: data, SABI_MAIL: 'outbox', SABI_CLOUD_URL: '', SABI_CLOUD_KEY: '', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
const mails = () => { try { return readFileSync(path.join(data, 'outbox.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const codeOf = (m) => /\b(\d{6})\b/.exec(m.subject + ' ' + m.text)[1];
const waitMail = async (n) => { for (let i = 0; i < 50; i++) { if (mails().length >= n) return mails()[n - 1]; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`mail ${n} did not arrive`); };
let browser;
try {
  await new Promise((ok, bad) => { srv.stdout.once('data', ok); srv.once('exit', () => bad(new Error('server failed'))); });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.addInitScript(() => { localStorage.setItem('sabi.telemetry', 'off'); if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });
  const credits = async () => (await (await page.request.get(`${BASE}/api/account/me`)).json());

  // sign up: the welcome waits for the code
  await page.goto(`${BASE}/#/signup`);
  await page.getByLabel('Your name').fill('Tolu Ade');
  await page.getByLabel('Email').fill('tolu@example.org');
  await page.getByLabel('Password', { exact: true }).fill('a long password 1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Confirm your email' }).waitFor();
  const first = await waitMail(1);
  const firstAt = Date.now();
  assert.equal(first.to, 'tolu@example.org');
  assert.match(first.subject, /^Your Sabi code is \d{6}$/);
  let me = await credits();
  assert.equal(me.user.verified, false); assert.equal(me.credits.dailyAllowance, 5, 'not confirmed yet: the guest allowance');
  await shot('01-confirm');
  // a wrong code says so and empties the box
  await page.getByLabel('The code from your email').fill(codeOf(first) === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Confirm email' }).click();
  await page.getByRole('alert').waitFor();
  await shot('02-wrong-code');
  await page.getByLabel('The code from your email').fill(codeOf(first));
  await page.getByRole('button', { name: 'Confirm email' }).click();
  await page.waitForFunction(() => location.hash === '#/' || location.hash === '', null, { timeout: 8000 });
  me = await credits();
  assert.equal(me.user.verified, true); assert.equal(me.credits.dailyAllowance, 20, 'confirmed: the account allowance'); assert.equal(me.credits.balance, 20);

  // sign out, forget the password, reset it with a code
  await page.request.post(`${BASE}/api/account/logout`, { headers: { 'content-type': 'application/json', origin: BASE }, data: {} });
  await page.goto(`${BASE}/#/signin`); await page.reload();
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Email').fill('tolu@example.org');
  await shot('03-forgot');
  // one mail a minute to one address: the confirmation mail went out moments ago, so wait for the minute to end
  await page.waitForTimeout(Math.max(0, 61_000 - (Date.now() - firstAt)));
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  const second = await waitMail(2);
  await page.getByLabel('The code from your email').fill(codeOf(second));
  await page.getByLabel('New password', { exact: true }).fill('another long password 2');
  await shot('04-reset');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.waitForFunction(() => location.hash === '#/' || location.hash === '', null, { timeout: 8000 });
  me = await credits();
  assert.equal(me.user.email, 'tolu@example.org');
  // the old password no longer works, the new one does
  const login = (password) => page.request.post(`${BASE}/api/account/login`, { headers: { 'content-type': 'application/json', origin: BASE }, data: { email: 'tolu@example.org', password } });
  assert.equal((await login('a long password 1')).status(), 401);
  assert.equal((await login('another long password 2')).status(), 200);
  // an address with no account gets the same answer and no mail
  const before = mails().length;
  const r = await page.request.post(`${BASE}/api/account/password/forgot`, { headers: { 'content-type': 'application/json', origin: BASE }, data: { email: 'nobody@example.org' } });
  assert.deepEqual(await r.json(), { sent: true });
  await new Promise((ok) => setTimeout(ok, 600));
  assert.equal(mails().length, before);
  assert.deepEqual(errors, []);
  console.log('account mail steps: ok', { mails: mails().length });
} finally {
  await browser?.close();
  srv.kill();
}
