// @vitest-environment node
// The cloud store: the server's remote store, the real Worker's internal routes, and a fake D1 behind them.
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, chargeForClass, accountsOpen, __test } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openRemoteStore, cloudConfig } from '../server/remoteStore.mjs';
// @ts-expect-error server runtime JavaScript
import { MIGRATIONS, migrationStatements } from '../server/store.mjs';
import { fakeCloud, fakeD1, CLOUD_KEY } from './fakeCloud';

let now = Date.UTC(2026, 11, 3, 10, 0, 0);
let base = '';
let server: http.Server;
const quiet = () => {};

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', 'http://local');
  (async () => {
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    if (url.pathname === '/api/explore') {
      let raw = ''; for await (const c of req) raw += c;
      const body = JSON.parse(raw || '{}');
      if (!(await chargeForClass(req, res, { topic: body.topic })).ok) return;
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      return res.end('{"type":"done"}\n');
    }
    res.writeHead(404); res.end();
  })().catch((e) => { res.writeHead(500); res.end(String(e)); });
}

function client() {
  const jar = new Map<string, string>();
  async function req(method: string, p: string, body?: unknown) {
    const h: Record<string, string> = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET') h['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json };
  }
  return { jar, get: (p: string) => req('GET', p), post: (p: string, b?: unknown) => req('POST', p, b), put: (p: string, b?: unknown) => req('PUT', p, b) };
}

beforeAll(async () => {
  __test.setClock(() => now);
  server = http.createServer(handler);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { __test.setClock(null); await new Promise((ok) => server.close(ok)); });
beforeEach(() => { __test.resetLimits(); });

const call = (cloud: ReturnType<typeof fakeCloud>, path: string, init: RequestInit & { key?: string | null } = {}) => {
  const headers = new Headers(init.headers);
  if (init.key !== null) headers.set('x-sabi-cloud-key', init.key ?? CLOUD_KEY);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return cloud.worker.fetch(new Request(`https://sabi.test${path}`, { ...init, headers }), cloud.env) as Promise<Response>;
};
const dbCall = (cloud: ReturnType<typeof fakeCloud>, batch: unknown, key?: string | null) => call(cloud, '/__sabi/db', { method: 'POST', body: JSON.stringify({ batch }), key });

describe('the Worker\'s internal routes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('answer a wrong or missing key with the plain 404 of an unknown page, and run nothing', async () => {
    const cloud = fakeCloud();
    const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
    for (const key of [null, '', 'wrong', CLOUD_KEY.slice(1), `${CLOUD_KEY}x`]) {
      const r = await dbCall(cloud, [{ sql: 'CREATE TABLE evil (x)', params: [] }], key);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe('Not found');
      expect((await call(cloud, '/__sabi/health', { key })).status).toBe(404);
      expect((await call(cloud, '/__sabi/mail', { method: 'POST', body: JSON.stringify({ to: 'a@b.co', subject: 's', text: 't' }), key })).status).toBe(404);
    }
    expect(cloud.d1.calls).toBe(0);
    expect(cloud.mails).toHaveLength(0);
    expect(cloud.d1.raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'evil'").get()).toEqual({ n: 0 });
    expect(upstream).not.toHaveBeenCalled(); // never passed on to the deployment
  });

  it('with the key: health, methods, caps and one statement per entry', async () => {
    const cloud = fakeCloud();
    expect(await (await call(cloud, '/__sabi/health')).json()).toEqual({ ok: true, db: true, mail: true });
    expect((await call(cloud, '/__sabi/health', { method: 'POST', body: '{}' })).status).toBe(405);
    expect((await call(cloud, '/__sabi/db')).status).toBe(405);
    expect((await call(cloud, '/__sabi/nothing')).status).toBe(404);
    expect((await call(cloud, '/__sabi/db', { method: 'POST', body: '{"batch":[]}', headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect((await dbCall(cloud, [])).status).toBe(400);
    expect((await dbCall(cloud, Array.from({ length: 21 }, () => ({ sql: 'SELECT 1', params: [] })))).status).toBe(400);
    expect((await dbCall(cloud, [{ sql: 'SELECT 1; DROP TABLE users', params: [] }])).status).toBe(400);
    expect((await dbCall(cloud, [{ sql: 'SELECT ?1', params: [{ nested: true }] }])).status).toBe(400);
    expect((await dbCall(cloud, [{ sql: 'SELECT ?1', params: Array(101).fill(1) }])).status).toBe(400);
    expect((await call(cloud, '/__sabi/db', { method: 'POST', body: JSON.stringify({ batch: [{ sql: 'SELECT ?1', params: ['x'.repeat(3 * 1024 * 1024)] }] }) })).status).toBe(413);
    expect((await call(cloud, '/__sabi/mail', { method: 'POST', body: JSON.stringify({ to: 'a@b.co', subject: 's', text: 'x'.repeat(201 * 1024) }) })).status).toBe(413);
    expect((await call(cloud, '/__sabi/mail', { method: 'POST', body: JSON.stringify({ to: 'not an address', subject: 's', text: 't' }) })).status).toBe(400);
    expect((await call(cloud, '/__sabi/mail', { method: 'POST', body: JSON.stringify({ to: 'a@b.co', subject: 'two\nlines', text: 't' }) })).status).toBe(400);
    const ok = await dbCall(cloud, [{ sql: 'SELECT 1 AS one;', params: [] }]);
    expect(await ok.json()).toEqual({ results: [{ rows: [{ one: 1 }], changes: 0 }] });
    expect(cloud.d1.calls).toBe(1);
  });

  it('sends mail from the address in its settings', async () => {
    const cloud = fakeCloud();
    const r = await call(cloud, '/__sabi/mail', { method: 'POST', body: JSON.stringify({ to: 'ada@example.com', subject: 'Hello', text: 'Plain', html: '<p>Plain</p>' }) });
    expect(await r.json()).toEqual({ sent: true, id: 'm1' });
    expect(cloud.mails).toEqual([{ to: 'ada@example.com', from: { email: 'hello@sabi.oladapo.dev', name: 'Sabi' }, subject: 'Hello', text: 'Plain', html: '<p>Plain</p>' }]);
  });

  it('runs a batch whole or not at all', async () => {
    const cloud = fakeCloud();
    await dbCall(cloud, [{ sql: 'CREATE TABLE t (x INTEGER)', params: [] }]);
    const bad = await dbCall(cloud, [{ sql: 'INSERT INTO t (x) VALUES (?1)', params: [1] }, { sql: 'INSERT INTO missing (x) VALUES (1)', params: [] }]);
    expect(bad.status).toBe(500);
    expect((await bad.json()).error).toMatch(/missing/);
    expect(cloud.d1.raw.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 0 });
  });

  it('carries BLOBs both ways as base64', async () => {
    const cloud = fakeCloud();
    const bytes = Buffer.alloc(300_000); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) & 255;
    await dbCall(cloud, [{ sql: 'CREATE TABLE b (v BLOB)', params: [] }, { sql: 'INSERT INTO b (v) VALUES (?1)', params: [{ $b64: bytes.toString('base64') }] }]);
    expect(Buffer.from((cloud.d1.raw.prepare('SELECT v FROM b').get() as { v: Uint8Array }).v).equals(bytes)).toBe(true);
    const back = await (await dbCall(cloud, [{ sql: 'SELECT v FROM b', params: [] }])).json();
    expect(Buffer.from(back.results[0].rows[0].v.$b64, 'base64').equals(bytes)).toBe(true);
    // and through the server's store
    const store = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet });
    await store.createUser({ id: 'u1', email: 'u1@example.com', name: 'U', password: 'x', createdAt: now, verifiedAt: now });
    await store.putClass('u1', { id: 'c1', title: 't', lessonId: 'explore', field: null, createdAt: now, updatedAt: now, changedAt: now, size: bytes.length, body: bytes });
    const row = await store.classFull('u1', 'c1');
    expect(Buffer.isBuffer(row.body)).toBe(true);
    expect(row.body.equals(bytes)).toBe(true);
  });

  it('passes every other request on to the deployment without the cloud key', async () => {
    const cloud = fakeCloud();
    let seen: Request | null = null;
    vi.stubGlobal('fetch', async (u: URL, init: RequestInit) => { seen = new Request(u, init); return new Response('page', { status: 200 }); });
    const r = await call(cloud, '/api/account/me', { headers: { 'cf-connecting-ip': '197.210.1.2' } });
    expect(await r.text()).toBe('page');
    const req = seen as unknown as Request;
    expect(req.url).toBe('https://upstream.test/api/account/me');
    expect(req.headers.get('x-sabi-cloud-key')).toBeNull();
    expect(req.headers.get('x-sabi-proxy-key')).toBe(cloud.env.PROXY_KEY);
    expect(req.headers.get('x-sabi-client-ip')).toBe('197.210.1.2');
  });
});

describe('the cloud store', () => {
  it('makes the schema once per server instance, even when two start at once', async () => {
    const cloud = fakeCloud();
    const a = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet });
    const b = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet });
    const [ua, ub] = await Promise.all([a.userById('x'), b.userById('y')]);
    expect(ua).toBeFalsy(); expect(ub).toBeFalsy();
    expect(cloud.d1.raw.prepare("SELECT value FROM meta WHERE key = 'schema'").get()).toEqual({ value: MIGRATIONS.length });
    const before = cloud.d1.calls;
    await a.userById('x'); await b.userById('y');
    expect(cloud.d1.calls - before).toBe(2); // one round trip each, no schema check
    // a third instance on a ready database checks once and does not migrate again
    const c = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet });
    const mark = cloud.d1.calls;
    await c.userById('z');
    expect(cloud.d1.calls - mark).toBe(2);
    for (const m of MIGRATIONS) expect(migrationStatements(m).length + 1).toBeLessThanOrEqual(20);
  });

  it('is used, and accounts open on Vercel, when SABI_CLOUD_URL and SABI_CLOUD_KEY are set', () => {
    vi.stubEnv('VERCEL', '1'); vi.stubEnv('SABI_ACCOUNTS', '');
    vi.stubEnv('SABI_CLOUD_URL', ''); vi.stubEnv('SABI_CLOUD_KEY', '');
    expect(cloudConfig()).toBeNull();
    expect(accountsOpen()).toBe(false);
    vi.stubEnv('SABI_CLOUD_URL', 'https://sabi.oladapo.dev/__sabi/');
    expect(cloudConfig()).toBeNull(); // both are needed
    vi.stubEnv('SABI_CLOUD_KEY', 'k'.repeat(40));
    expect(cloudConfig()).toEqual({ url: 'https://sabi.oladapo.dev/__sabi', key: 'k'.repeat(40) });
    expect(accountsOpen()).toBe(true);
    vi.stubEnv('SABI_ACCOUNTS', 'off');
    expect(accountsOpen()).toBe(false);
    vi.unstubAllEnvs();
  });

  it('two class charges at once with one credit left spend exactly one', async () => {
    const cloud = fakeCloud();
    __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }));
    const g = client();
    for (let i = 0; i < 4; i++) expect((await g.post('/api/explore', { topic: `T${i}` })).status).toBe(200);
    const [a, b] = await Promise.all([g.post('/api/explore', { topic: 'A' }), g.post('/api/explore', { topic: 'B' })]);
    expect([a.status, b.status].sort()).toEqual([200, 402]);
    const credits = await g.get('/api/account/credits');
    expect(credits.json.credits.balance).toBe(0);
    expect(credits.json.ledger.filter((e: any) => e.change === -1)).toHaveLength(5);
    expect(credits.json.ledger[0].balance).toBe(0);
    // and straight at the store: ten at once with three left
    const s = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet });
    const day = new Date(now).toISOString().slice(0, 10);
    const tries = await Promise.all(Array.from({ length: 10 }, (_, i) => s.spendCredit('g:race', 3, day, now, { refresh: `r${i}`, spend: `s${i}` }, 'x')));
    expect(tries.filter((x: any) => x.spent)).toHaveLength(3);
    expect(await s.wallet('g:race')).toEqual({ balance: 0, day });
  });

  it('answers /me and a class charge in at most 2 round trips', async () => {
    const cloud = fakeCloud();
    __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }));
    const c = client();
    const r = await c.post('/api/account/signup', { name: 'Ada', email: 'trips@example.com', password: 'correct horse' });
    expect(r.json.persistent).toBe(true);
    await __test.settle(); // the hourly cleanup ran in the background
    let mark = cloud.d1.calls;
    expect((await c.get('/api/account/me')).json.user.email).toBe('trips@example.com');
    expect(cloud.d1.calls - mark).toBe(2);
    mark = cloud.d1.calls;
    expect((await c.post('/api/explore', { topic: 'x' })).status).toBe(200);
    expect(cloud.d1.calls - mark).toBe(2);
    mark = cloud.d1.calls;
    await client().get('/api/account/me'); // a guest
    expect(cloud.d1.calls - mark).toBe(1);
    // "last seen" is written once in 10 minutes, then not again
    now += 10 * 60_000;
    mark = cloud.d1.calls; await c.get('/api/account/me'); expect(cloud.d1.calls - mark).toBe(3);
    mark = cloud.d1.calls; await c.get('/api/account/me'); expect(cloud.d1.calls - mark).toBe(2);
  });

  it('keeps classes under the D1 row limit, with the same plain message', async () => {
    const cloud = fakeCloud();
    __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }));
    const c = client();
    await c.post('/api/account/signup', { name: 'Big', email: 'big@example.com', password: 'correct horse' });
    // random data does not compress: about 1.95 MB after gzip, under the local cap, over the cloud one
    const noise = Buffer.alloc(1_950_000); for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 256) | 0;
    const session = { id: 'big1', title: 'Big', lessonId: 'explore', createdAt: now - 1, updatedAt: now, version: 1, events: [], pad: noise.toString('base64') };
    const r = await c.put('/api/account/classes/big1', { session });
    expect(r).toMatchObject({ status: 413, json: { error: 'This class is too big to keep in your account. It stays on this device.' } });
  });

  it('when the cloud cannot be reached: account pages say so plainly, teaching goes on, nothing leaks into the logs', async () => {
    const cloud = fakeCloud();
    __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }));
    const c = client();
    await c.post('/api/account/signup', { name: 'Ada', email: 'down@example.com', password: 'correct horse' });
    await __test.settle();
    cloud.setDown(true);
    const logs: string[] = [];
    const spy = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
    const orig = [console.error, console.warn, console.log];
    console.error = spy; console.warn = spy; console.log = spy;
    try {
      const me = await c.get('/api/account/me');
      expect(me).toMatchObject({ status: 503, json: { error: 'Accounts are not working right now. Try again in a few minutes.' } });
      expect((await c.post('/api/account/login', { email: 'down@example.com', password: 'correct horse' })).status).toBe(503);
      expect((await c.post('/api/explore', { topic: 'Still teach' })).status).toBe(200);
      now += 2 * 3_600_000; // the hourly cleanup fails quietly too
      expect((await c.post('/api/explore', { topic: 'Still teach' })).status).toBe(200);
      await __test.settle();
    } finally { [console.error, console.warn, console.log] = orig; }
    expect(logs.length).toBeGreaterThan(0);
    const all = logs.join('\n');
    expect(all).not.toContain(CLOUD_KEY);
    expect(all).not.toContain('down@example.com');
    expect(all).not.toMatch(/scrypt|correct horse/);
    cloud.setDown(false);
    expect((await c.get('/api/account/me')).json.user.email).toBe('down@example.com');
  });

  it('the fake D1 is a real transaction too (a guard for the tests above)', async () => {
    const d1 = fakeD1();
    await d1.DB.batch([d1.DB.prepare('CREATE TABLE t (x INTEGER UNIQUE)').bind()]);
    await expect(d1.DB.batch([d1.DB.prepare('INSERT INTO t VALUES (1)').bind(), d1.DB.prepare('INSERT INTO t VALUES (1)').bind()])).rejects.toThrow();
    expect(d1.raw.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 0 });
  });
});
