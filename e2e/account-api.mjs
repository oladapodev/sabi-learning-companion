// Accounts, sessions and credits over real HTTP against the real server, with a temporary data folder.
// A local model stub stands in for the AI provider, so no paid calls are made. Does not need dist/.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const API_PORT = 8823, MOCK_PORT = 8822;
const base = `http://127.0.0.1:${API_PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-account-e2e-'));

const beat = { say: 'A cell is one box in a spreadsheet.', diagram: { title: 'Cells', nodes: [{ id: 'cell', label: 'Cell', column: 0, row: 0 }], edges: [] } };
const mock = http.createServer(async (req, res) => {
  for await (const _ of req) { /* drain */ }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(beat) + '\n' } }] })}\n\n`);
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));

function startServer() {
  const child = spawn('node', ['server/index.mjs'], {
    env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(API_PORT), SABI_DATA_DIR: dataDir, NODE_ENV: 'test', GROQ_API_KEY: 'mock-only', GROQ_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`, DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', SABI_PUBLIC_DEMO: '', VERCEL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ready = new Promise((ok, bad) => { child.stdout.once('data', ok); child.once('exit', () => bad(new Error(`API failed to start: ${errors}`))); });
  return { child, ready, errors: () => errors };
}
const stop = (child) => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill(); });

/** One browser: a cookie jar and a user agent. */
function browser(ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15') {
  const jar = new Map();
  async function req(method, p, body, headers = {}) {
    const h = { 'user-agent': ua, ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && !h['content-type']) h['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const cookies = r.headers.getSetCookie();
    for (const c of cookies) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, cookies };
  }
  return { jar, get: (p) => req('GET', p), post: (p, b, h) => req('POST', p, b, h), del: (p, b) => req('DELETE', p, b) };
}

let server = startServer();
try {
  await server.ready;
  const email = 'ada@example.com', password = 'correct horse battery';

  // Guest
  const guest = browser();
  const g = await guest.get('/api/account/me');
  assert.equal(g.status, 200);
  assert.equal(g.json.user, null);
  assert.deepEqual({ ...g.json.credits, resetsAt: 0 }, { balance: 5, dailyAllowance: 5, resetsAt: 0, guest: true });
  assert.equal(g.json.persistent, true);
  assert.match(g.cookies.join('\n'), /sabi_gid=[A-Za-z0-9_-]{22}; HttpOnly; SameSite=Lax; Path=\//);

  // Sign up
  const ada = browser();
  const su = await ada.post('/api/account/signup', { name: 'Ada', email, password });
  assert.equal(su.status, 201);
  assert.match(su.cookies.find((c) => c.startsWith('sabi_sid=')), /^sabi_sid=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/);
  assert.equal(su.json.user.email, email);
  assert.equal(su.json.credits.balance, 20);
  assert.ok(!JSON.stringify(su.json).includes(password));
  assert.equal((await ada.get('/api/account/me')).json.user.name, 'Ada');
  assert.equal((await browser().post('/api/account/signup', { name: 'Ada', email, password })).json.error, 'That email already has an account. Sign in instead.');

  // Classes cost one credit; a follow-up is free
  const cls = await ada.post('/api/explore', { topic: 'Excel for a beginner' });
  assert.equal(cls.status, 200);
  assert.match(typeof cls.json === 'string' ? cls.json : JSON.stringify(cls.json), /"type":"done"/, 'the class still streams after the charge');
  assert.equal((await ada.post('/api/explore', { topic: 'Excel for a beginner', question: 'What is a cell?' })).status, 200);
  const cr = await ada.get('/api/account/credits');
  assert.equal(cr.json.credits.balance, 19);
  assert.deepEqual(cr.json.ledger.map((e) => [e.change, e.reason, e.balance]), [[-1, 'New class: Excel for a beginner', 19], [20, 'Daily classes', 20]]);

  // Sessions on two devices, revoke the other one
  const phone = browser('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36');
  assert.equal((await phone.post('/api/account/login', { email, password: 'wrong password' })).json.error, 'Email or password is not correct.');
  assert.equal((await phone.post('/api/account/login', { email: 'ADA@example.com', password })).status, 200);
  const list = (await ada.get('/api/account/sessions')).json.sessions;
  assert.deepEqual(list.map((s) => s.device).sort(), ['Chrome on Android', 'Safari on Mac']);
  assert.equal(list.filter((s) => s.current).length, 1);
  assert.equal((await ada.post('/api/account/sessions/revoke-others')).json.signedOut, 1);
  assert.equal((await phone.get('/api/account/me')).json.user, null);

  // Safety checks
  assert.equal((await ada.post('/api/account/profile', { name: 'X' }, { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await ada.post('/api/account/profile', { name: 'X' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ada.post('/api/account/profile', { name: 'Ada L.' }, { origin: base })).json.user.name, 'Ada L.');

  // Password change signs out other sessions
  await phone.post('/api/account/login', { email, password });
  const pw = await ada.post('/api/account/password', { current: password, next: 'a new password!' });
  assert.deepEqual(pw.json, { signedOutOthers: 1 });
  assert.equal((await phone.get('/api/account/me')).json.user, null);

  // Guest allowance runs out with a clear 402
  for (let i = 0; i < 5; i++) assert.equal((await guest.post('/api/explore', { topic: `Topic ${i}` })).status, 200);
  const out = await guest.post('/api/explore', { topic: 'One too many' });
  assert.equal(out.status, 402);
  assert.match(out.json.error, /^You have used all your classes for today\..*20 classes a day/);
  assert.equal(out.json.credits.balance, 0);

  // Restart on the same data folder: the account, its credits and ledger are still there
  await stop(server.child);
  server = startServer();
  await server.ready;
  const again = browser();
  assert.equal((await again.post('/api/account/login', { email, password })).status, 401);
  const back = await again.post('/api/account/login', { email, password: 'a new password!' });
  assert.equal(back.status, 200);
  assert.equal(back.json.user.name, 'Ada L.');
  assert.equal(back.json.credits.balance, 19);
  assert.equal((await again.get('/api/account/credits')).json.ledger.length, 2);
  assert.equal((await ada.get('/api/account/me')).json.user.email, email, 'the first session survives the restart');

  // Delete the account
  assert.equal((await again.del('/api/account', { password: 'wrong password' })).status, 401);
  assert.deepEqual((await again.del('/api/account', { password: 'a new password!' })).json, { deleted: true });
  assert.equal((await ada.get('/api/account/me')).json.user, null);
  assert.equal((await browser().post('/api/account/login', { email, password: 'a new password!' })).status, 401);

  assert.ok(fs.existsSync(path.join(dataDir, 'sabi.db')));
  assert.ok(!/password|scrypt/i.test(server.errors()), 'nothing sensitive in server logs');
  console.log('ACCOUNT API PASSED: guest, signup, cookies, credits and ledger, free follow-up, sessions, CSRF, password change, 402, restart persistence, deletion');
} finally {
  await stop(server.child);
  mock.close();
}
