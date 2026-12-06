// @vitest-environment node
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, chargeForClass, describeDevice, __test } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openStore } from '../server/store.mjs';
// @ts-expect-error server runtime JavaScript
import { openRemoteStore } from '../server/remoteStore.mjs';
import { fakeCloud } from './fakeCloud';

const DAY = 86_400_000;
let now = Date.UTC(2026, 11, 3, 10, 0, 0);
let base = '';
let server: http.Server;
const quiet = () => {};

// The same wiring as server/index.mjs: account routes, and a stand-in for /api/explore that charges before streaming.
function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', 'http://local');
  (async () => {
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    if (url.pathname === '/api/explore') {
      let raw = ''; for await (const c of req) raw += c;
      const body = JSON.parse(raw || '{}');
      if (!(await chargeForClass(req, res, { topic: body.topic, followUp: Boolean(body.question) })).ok) return;
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      return res.end('{"type":"done"}\n');
    }
    res.writeHead(404); res.end();
  })().catch((e) => { res.writeHead(500); res.end(String(e)); });
}

/** A tiny browser: keeps cookies per client, like a real cookie jar for one site. */
function client(extraHeaders: Record<string, string> = {}) {
  const jar = new Map<string, string>();
  const lastCookies: string[] = [];
  async function req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', ...extraHeaders, ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && !('content-type' in h)) h['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    lastCookies.length = 0;
    for (const c of r.headers.getSetCookie()) {
      lastCookies.push(c);
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
    }
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, cookies: [...lastCookies], headers: r.headers };
  }
  return { req, jar, get: (p: string) => req('GET', p), post: (p: string, b?: unknown, hd?: Record<string, string>) => req('POST', p, b, hd), del: (p: string, b?: unknown) => req('DELETE', p, b) };
}

let n = 0;
const email = () => `learner${++n}@example.com`;
async function signedUp(name = 'Ada') {
  const c = client(); const e = email();
  const r = await c.post('/api/account/signup', { name, email: e, password: 'correct horse' });
  expect(r.status).toBe(201);
  return { c, email: e, me: r.json };
}

const dirs: string[] = [];
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-acct-')); dirs.push(d); return d; };
/** The same behaviour is checked on the local file store and on the cloud store (D1 through the real Worker, faked). */
const STORES = ['sqlite', 'remote'] as const;
const makeStore = (kind: typeof STORES[number]) => (kind === 'remote'
  ? (() => { const cloud = fakeCloud(); return openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }); })()
  : openStore({ dir: tempDir(), onFallback: quiet }));

beforeAll(async () => {
  __test.useStore(openStore({ dir: tempDir(), onFallback: quiet }));
  __test.setClock(() => now);
  server = http.createServer(handler);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { __test.setClock(null); await new Promise((ok) => server.close(ok)); });
beforeEach(() => { __test.resetLimits(); });

describe.each(STORES)('accounts (%s store)', (kind) => {
  beforeAll(() => { __test.useStore(makeStore(kind)); });
  it('signs up, sets a safe session cookie, and never returns the password', async () => {
    const c = client(); const e = email();
    const r = await c.post('/api/account/signup', { name: '  Ada\u0007  Lovelace ', email: `  ${e.toUpperCase()} `, password: 'correct horse' });
    expect(r.status).toBe(201);
    expect(r.json.user).toMatchObject({ name: 'Ada Lovelace', email: e });
    expect(Object.keys(r.json.user).sort()).toEqual(['createdAt', 'email', 'id', 'name', 'verified']);
    expect(r.json.user.verified).toBe(true); // no mail on this server: nothing to confirm
    expect(JSON.stringify(r.json)).not.toMatch(/correct horse|scrypt/);
    expect(r.json.credits).toEqual({ balance: 20, dailyAllowance: 20, resetsAt: (Math.floor(now / DAY) + 1) * DAY, guest: false });
    expect(r.json.persistent).toBe(true);
    const sid = r.cookies.find((x) => x.startsWith('sabi_sid='))!;
    expect(sid).toMatch(/^sabi_sid=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000$/);
    const me = await c.get('/api/account/me');
    expect(me.json.user.email).toBe(e);
  });

  it('adds Secure to cookies over https', async () => {
    const c = client({ 'x-forwarded-proto': 'https' });
    const r = await c.post('/api/account/signup', { name: 'Sec', email: email(), password: 'correct horse' });
    expect(r.cookies.find((x) => x.startsWith('sabi_sid='))).toMatch(/; Secure$/);
  });

  it('logs in, logs out, and uses one message for wrong email or wrong password', async () => {
    const { c, email: e } = await signedUp();
    expect((await c.post('/api/account/logout')).status).toBe(200);
    expect(c.jar.has('sabi_sid')).toBe(false);
    expect((await c.get('/api/account/me')).json.user).toBeNull();
    const wrongPw = await c.post('/api/account/login', { email: e, password: 'not the one' });
    const wrongEmail = await c.post('/api/account/login', { email: 'nobody@example.com', password: 'correct horse' });
    expect(wrongPw).toMatchObject({ status: 401, json: { error: 'Email or password is not correct.' } });
    expect(wrongEmail).toMatchObject({ status: 401, json: { error: 'Email or password is not correct.' } });
    const ok = await c.post('/api/account/login', { email: e.toUpperCase(), password: 'correct horse' });
    expect(ok.status).toBe(200);
    expect(ok.json.user.email).toBe(e);
  });

  it('refuses a duplicate email and bad input with plain messages', async () => {
    const { email: e } = await signedUp();
    const c = client();
    expect((await c.post('/api/account/signup', { name: 'B', email: e, password: 'correct horse' })).json.error).toBe('That email already has an account. Sign in instead.');
    expect((await c.post('/api/account/signup', { name: 'B', email: email(), password: 'short' })).json.error).toBe('Your password must be at least 8 characters.');
    expect((await c.post('/api/account/signup', { name: 'B', email: email(), password: 'x'.repeat(201) })).json.error).toBe('Your password must be 200 characters or fewer.');
    expect((await c.post('/api/account/signup', { name: 'B', email: 'not-an-email', password: 'correct horse' })).json.error).toBe('Please enter a valid email address.');
    expect((await c.post('/api/account/signup', { name: '\u0000 ', email: email(), password: 'correct horse' })).json.error).toBe('Please enter your name.');
    expect((await c.post('/api/account/signup', { name: 'n'.repeat(61), email: email(), password: 'correct horse' })).status).toBe(400);
    expect((await c.post('/api/account/signup', { name: 'B', email: `${'a'.repeat(250)}@example.com`, password: 'correct horse' })).status).toBe(400);
    const big = await c.post('/api/account/signup', { name: 'B', email: email(), password: 'correct horse', pad: 'x'.repeat(5000) });
    expect(big).toMatchObject({ status: 413, json: { error: 'That request is too large.' } });
  });

  it('lists sessions, revokes one, and revokes all others', async () => {
    const { c, email: e } = await signedUp();
    const phone = client({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    const laptop = client();
    await phone.post('/api/account/login', { email: e, password: 'correct horse' });
    await laptop.post('/api/account/login', { email: e, password: 'correct horse' });
    const list = await c.get('/api/account/sessions');
    expect(list.json.sessions).toHaveLength(3);
    expect(list.json.sessions.filter((s: any) => s.current)).toHaveLength(1);
    expect(list.json.sessions.map((s: any) => s.device).sort()).toEqual(['Chrome on Windows', 'Chrome on Windows', 'Safari on iPhone']);
    expect(Object.keys(list.json.sessions[0]).sort()).toEqual(['createdAt', 'current', 'device', 'id', 'lastSeenAt']);
    const phoneId = (await phone.get('/api/account/sessions')).json.sessions.find((s: any) => s.current).id;
    expect((await c.del(`/api/account/sessions/${phoneId}`)).status).toBe(200);
    expect((await phone.get('/api/account/me')).json.user).toBeNull();
    expect((await c.del('/api/account/sessions/doesnotexist')).status).toBe(404);
    const other = await signedUp('Mallory');
    expect((await other.c.del(`/api/account/sessions/${list.json.sessions[0].id}`)).status).toBe(404); // not theirs
    expect((await c.post('/api/account/sessions/revoke-others')).json.signedOut).toBe(1);
    expect((await laptop.get('/api/account/me')).json.user).toBeNull();
    expect((await c.get('/api/account/sessions')).json.sessions).toHaveLength(1);
  });

  it('changing the password signs out other sessions and needs the current password', async () => {
    const { c, email: e } = await signedUp();
    const other = client();
    await other.post('/api/account/login', { email: e, password: 'correct horse' });
    expect((await c.post('/api/account/password', { current: 'wrong pass', next: 'new password 1' })).json.error).toBe('Your current password is not correct.');
    expect((await c.post('/api/account/password', { current: 'correct horse', next: 'short' })).status).toBe(400);
    const r = await c.post('/api/account/password', { current: 'correct horse', next: 'new password 1' });
    expect(r).toMatchObject({ status: 200, json: { signedOutOthers: 1 } });
    expect((await other.get('/api/account/me')).json.user).toBeNull();
    expect((await c.get('/api/account/me')).json.user.email).toBe(e);
    expect((await client().post('/api/account/login', { email: e, password: 'correct horse' })).status).toBe(401);
    expect((await client().post('/api/account/login', { email: e, password: 'new password 1' })).status).toBe(200);
  });

  it('updates the profile name and requires sign-in for private routes', async () => {
    const { c } = await signedUp();
    expect((await c.post('/api/account/profile', { name: 'Grace' })).json.user.name).toBe('Grace');
    const guest = client();
    expect(await guest.get('/api/account/sessions')).toMatchObject({ status: 401, json: { error: 'Please sign in first.' } });
    expect((await guest.post('/api/account/profile', { name: 'X' })).status).toBe(401);
    expect((await guest.get('/api/account/nope')).status).toBe(404);
    expect((await guest.post('/api/account/me')).status).toBe(405);
  });

  it('refuses cross-site and non-JSON writes', async () => {
    const c = client();
    const form = await c.post('/api/account/login', { email: 'a@b.co', password: 'x' }, { 'content-type': 'application/x-www-form-urlencoded' });
    expect(form).toMatchObject({ status: 403, json: { error: 'This request was refused for safety. Reload the page and try again.' } });
    const port = new URL(base).port;
    expect((await c.post('/api/account/signup', { name: 'E', email: email(), password: 'correct horse' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.post('/api/account/signup', { name: 'E', email: email(), password: 'correct horse' }, { origin: 'null' })).status).toBe(403);
    expect((await c.post('/api/account/signup', { name: 'E', email: email(), password: 'correct horse' }, { origin: `http://127.0.0.1:${port}` })).status).toBe(201);
  });

  it('rate limits failed logins per email and signups per network', async () => {
    const { email: e } = await signedUp();
    const c = client();
    for (let i = 0; i < 8; i++) expect((await c.post('/api/account/login', { email: e, password: 'wrong wrong' })).status).toBe(401);
    const blocked = await c.post('/api/account/login', { email: e, password: 'correct horse' });
    expect(blocked).toMatchObject({ status: 429, json: { error: 'Too many wrong attempts. Wait 15 minutes and try again.' } });
    now += 15 * 60_000 + 1;
    expect((await c.post('/api/account/login', { email: e, password: 'correct horse' })).status).toBe(200);
    __test.resetLimits();
    for (let i = 0; i < 10; i++) await c.post('/api/account/signup', { name: 'S', email: email(), password: 'correct horse' });
    expect((await c.post('/api/account/signup', { name: 'S', email: email(), password: 'correct horse' })).status).toBe(429);
  });

  it('expires sessions after 30 days and refreshes lastSeenAt at most once in 10 minutes', async () => {
    const { c } = await signedUp();
    const first = (await c.get('/api/account/sessions')).json.sessions[0].lastSeenAt;
    now += 9 * 60_000;
    expect((await c.get('/api/account/sessions')).json.sessions[0].lastSeenAt).toBe(first);
    now += 61_000;
    expect((await c.get('/api/account/sessions')).json.sessions[0].lastSeenAt).toBe(now);
    now += 30 * DAY;
    expect((await c.get('/api/account/me')).json.user).toBeNull();
  });
});

describe.each(STORES)('credits (%s store)', (kind) => {
  beforeAll(() => { __test.useStore(makeStore(kind)); });
  const explore = (c: ReturnType<typeof client>, body: object) => c.post('/api/explore', body);

  it('gives guests 5 classes a day, keeps follow-ups free, then refuses with 402', async () => {
    const g = client();
    const me = await g.get('/api/account/me');
    expect(me.json).toMatchObject({ user: null, credits: { balance: 5, dailyAllowance: 5, guest: true } });
    expect(me.cookies.find((x) => x.startsWith('sabi_gid='))).toMatch(/^sabi_gid=[A-Za-z0-9_-]{22}; HttpOnly; SameSite=Lax; Path=\//);
    for (let i = 0; i < 5; i++) expect((await explore(g, { topic: `Topic ${i}` })).status).toBe(200);
    expect((await explore(g, { topic: 'Topic 0', question: 'Why?' })).status).toBe(200);
    const out = await explore(g, { topic: 'One more' });
    expect(out.status).toBe(402);
    expect(out.json.error).toMatch(/^You have used all your classes for today\./);
    expect(out.json.error).toMatch(/20 classes a day/);
    expect(out.json.credits).toMatchObject({ balance: 0, dailyAllowance: 5, guest: true });
  });

  it('creates the guest cookie during a charge and keeps it on the 200 response', async () => {
    const g = client();
    const r = await explore(g, { topic: 'Fresh guest' });
    expect(r.status).toBe(200);
    expect(r.cookies.some((x) => x.startsWith('sabi_gid='))).toBe(true);
    expect((await g.get('/api/account/credits')).json.credits.balance).toBe(4);
  });

  it('spends account credits, writes the ledger, and resets at midnight UTC', async () => {
    const { c } = await signedUp();
    await explore(c, { topic: 'What is a very long topic name that goes on and on past sixty characters for sure' });
    const r = await c.get('/api/account/credits');
    expect(r.json.credits).toMatchObject({ balance: 19, dailyAllowance: 20, guest: false });
    expect(r.json.ledger[0]).toMatchObject({ change: -1, balance: 19 });
    expect(r.json.ledger[0].reason).toMatch(/^New class: What is a very long/);
    expect([...r.json.ledger[0].reason.slice('New class: '.length)].length).toBe(60);
    expect(r.json.ledger[1]).toMatchObject({ change: 20, balance: 20, reason: 'Daily classes' });
    for (let i = 0; i < 19; i++) await explore(c, { topic: 'x' });
    const out = await explore(c, { topic: 'x' });
    expect(out.status).toBe(402);
    expect(out.json.error).toMatch(/^You have used all your classes for today\./);
    const midnight = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1);
    expect(out.json.credits.resetsAt).toBe(midnight);
    now = midnight + 5;
    const next = await c.get('/api/account/credits');
    expect(next.json.credits.balance).toBe(20);
    expect(next.json.ledger[0]).toMatchObject({ change: 20, reason: 'Daily classes', balance: 20 });
    expect(next.json.ledger.length).toBeLessThanOrEqual(50);
    expect((await explore(c, { topic: 'New day' })).status).toBe(200);
  });

  it('allows the class when the credit store fails', async () => {
    const broken = new Proxy({}, { get: () => () => { throw new Error('disk gone'); } });
    const errors: unknown[] = []; const orig = console.error; console.error = (...a: unknown[]) => { errors.push(a); };
    __test.useStore(broken);
    try { expect((await explore(client(), { topic: 'Still teach' })).status).toBe(200); }
    finally { console.error = orig; }
    expect(errors).toHaveLength(1);
  });
});

describe('account deletion and storage', () => {
  it.each(STORES)('deletes the user, their sessions and ledger after checking the password (%s store)', async (kind) => {
    const store = makeStore(kind);
    __test.useStore(store);
    const { c, email: e, me } = await signedUp();
    const other = client();
    await other.post('/api/account/login', { email: e, password: 'correct horse' });
    expect((await c.del('/api/account', { password: 'wrong one!' })).json.error).toBe('That password is not correct.');
    const r = await c.del('/api/account', { password: 'correct horse' });
    expect(r).toMatchObject({ status: 200, json: { deleted: true } });
    expect((await other.get('/api/account/me')).json.user).toBeNull();
    expect(await store.userById(me.user.id)).toBeFalsy();
    expect(await store.listSessions(me.user.id)).toHaveLength(0);
    expect(await store.ledger(`u:${me.user.id}`, 50)).toHaveLength(0);
    expect((await client().post('/api/account/login', { email: e, password: 'correct horse' })).status).toBe(401);
  });

  it('keeps data across reopen, stores only hashes, and uses WAL', async () => {
    const dir = tempDir();
    const a = openStore({ dir, onFallback: quiet });
    __test.useStore(a);
    const { email: e } = await signedUp();
    a.close();
    const b = openStore({ dir, onFallback: quiet });
    __test.useStore(b);
    expect(b.persistent).toBe(true);
    expect((await client().post('/api/account/login', { email: e, password: 'correct horse' })).status).toBe(200);
    const user = await b.userByEmail(e);
    expect(user.password).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{88}$/);
    expect(fs.existsSync(path.join(dir, 'sabi.db-wal'))).toBe(true);
    const raw = fs.readFileSync(path.join(dir, 'sabi.db')).toString('latin1') + fs.readFileSync(path.join(dir, 'sabi.db-wal')).toString('latin1');
    expect(raw).not.toContain('correct horse');
  });

  it('falls back to a temporary file or memory and says it is not persistent', async () => {
    const notADir = path.join(tempDir(), 'file');
    fs.writeFileSync(notADir, 'x');
    const messages: string[] = [];
    const tmp = openStore({ dir: path.join(notADir, 'data'), onFallback: (m: string) => messages.push(m) });
    expect(tmp.persistent).toBe(false);
    expect(tmp.file.startsWith(os.tmpdir())).toBe(true);
    tmp.close();
    const mem = openStore({ sqlite: false, onFallback: (m: string) => messages.push(m) });
    expect(mem).toMatchObject({ kind: 'memory', persistent: false });
    expect(messages).toHaveLength(2);
    __test.useStore(mem);
    const { c, me } = await signedUp();
    expect(me.persistent).toBe(false);
    expect((await c.get('/api/account/sessions')).json.sessions).toHaveLength(1);
    expect((await c.post('/api/explore', { topic: 'Memory' })).status).toBe(200);
    expect((await c.get('/api/account/credits')).json.ledger[0].change).toBe(-1);
    expect((await c.del('/api/account', { password: 'correct horse' })).status).toBe(200);
    expect(await mem.userById(me.user.id)).toBeUndefined();
  });
});

describe('device names', () => {
  it('describes common user agents plainly', () => {
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe('Safari on Mac');
    expect(describeDevice('Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0')).toBe('Firefox on Linux');
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36')).toBe('Chrome on Android');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Edge on Windows');
    expect(describeDevice('curl/8.5.0')).toBe('curl');
    expect(describeDevice('')).toBe('Unknown device');
  });
});
