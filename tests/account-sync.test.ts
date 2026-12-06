// @vitest-environment node
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, __test } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openStore } from '../server/store.mjs';
// @ts-expect-error server runtime JavaScript
import { SYNC_LIMITS } from '../server/accountSync.mjs';
// @ts-expect-error server runtime JavaScript
import { openRemoteStore } from '../server/remoteStore.mjs';
import { fakeCloud } from './fakeCloud';

const DAY = 86_400_000;
let now = Date.UTC(2026, 11, 3, 10, 0, 0);
let base = '';
let server: http.Server;
let store: any;
const quiet = () => {};

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', 'http://local');
  (async () => {
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    res.writeHead(404); res.end();
  })().catch((e) => { res.writeHead(500); res.end(String(e)); });
}

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const ELECTRON = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) sabi/0.1.0 Chrome/140.0 Electron/38.0.0 Safari/537.36';

/** A tiny browser with its own cookie jar. */
function client(extraHeaders: Record<string, string> = {}) {
  const jar = new Map<string, string>();
  async function req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'user-agent': CHROME, ...extraHeaders, ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && !('content-type' in h)) h['content-type'] = 'application/json';
    const r = await fetch(base + p, { method, headers: h, body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body ?? {})) });
    const cookies: string[] = [];
    for (const c of r.headers.getSetCookie()) {
      cookies.push(c);
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
    }
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, cookies };
  }
  return {
    req, jar,
    get: (p: string) => req('GET', p),
    post: (p: string, b?: unknown, hd?: Record<string, string>) => req('POST', p, b, hd),
    put: (p: string, b?: unknown, hd?: Record<string, string>) => req('PUT', p, b, hd),
    del: (p: string, b?: unknown, hd?: Record<string, string>) => req('DELETE', p, b, hd),
  };
}

let n = 0;
async function signedUp(name = 'Ada') {
  const c = client(); const e = `sync${++n}@example.com`;
  const r = await c.post('/api/account/signup', { name, email: e, password: 'correct horse' });
  expect(r.status).toBe(201);
  return { c, email: e, user: r.json.user };
}
const session = (id: string, updatedAt: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Class ${id}`, lessonId: 'explore', createdAt: updatedAt - 1000, updatedAt, duration: 5000, version: 1,
  events: [{ t: 0, kind: 'chat', payload: { text: 'hello' } }, { t: 10, kind: 'caption', payload: { text: 'x' } }, { t: 20, kind: 'end', payload: null }],
  generatedBeats: [{ say: 'A cell is a box.' }], field: 'business', ...extra,
});

const dirs: string[] = [];
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-sync-')); dirs.push(d); return d; };
/** The same behaviour is checked on the local file store and on the cloud store (D1 through the real Worker, faked). */
const STORES = ['sqlite', 'remote'] as const;
function useKind(kind: typeof STORES[number]) {
  if (kind === 'remote') { const cloud = fakeCloud({ delay: false }); store = openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet }); }
  else store = openStore({ dir: tempDir(), onFallback: quiet });
  __test.useStore(store);
}

beforeAll(async () => {
  store = openStore({ dir: tempDir(), onFallback: quiet });
  __test.useStore(store);
  __test.setClock(() => now);
  server = http.createServer(handler);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { __test.setClock(null); await new Promise((ok) => server.close(ok)); });
beforeEach(() => { __test.resetLimits(); });

describe.each(STORES)('class sync (%s store)', (kind) => {
  beforeAll(() => useKind(kind));
  it('needs a session for every class and settings route', async () => {
    const guest = client();
    for (const r of [
      await guest.get('/api/account/classes'),
      await guest.get('/api/account/classes/a1'),
      await guest.put('/api/account/classes/a1', { session: session('a1', now) }),
      await guest.del('/api/account/classes/a1', {}),
      await guest.get('/api/account/prefs'),
      await guest.put('/api/account/prefs', { prefs: { theme: 'light' }, updatedAt: now }),
    ]) expect(r).toMatchObject({ status: 401, json: { error: 'Please sign in first.' } });
  });

  it('stores, lists and returns a class, compressed, for its owner only', async () => {
    const { c, user } = await signedUp();
    const s1 = session('explore-1', now);
    const put = await c.put('/api/account/classes/explore-1', { session: s1 });
    expect(put).toMatchObject({ status: 200, json: { applied: true, updatedAt: now } });
    const list = await c.get('/api/account/classes');
    expect(list.json.classes).toHaveLength(1);
    expect(list.json.classes[0]).toMatchObject({ id: 'explore-1', title: 'Class explore-1', lessonId: 'explore', field: 'business', updatedAt: now, deletedAt: null });
    expect(list.json.classes[0].body).toBeUndefined();
    expect(list.json).toMatchObject({ serverTime: now, count: 1, maxCount: 500 });
    const one = await c.get('/api/account/classes/explore-1');
    expect(one.json.class).toEqual(s1);
    // stored gzipped
    const row = await store.classFull(user.id, 'explore-1');
    expect(row.body[0]).toBe(0x1f); expect(row.body[1]).toBe(0x8b);

    // another account cannot see, read, overwrite or delete it
    const other = await signedUp('Eve');
    expect((await other.c.get('/api/account/classes')).json.classes).toEqual([]);
    expect((await other.c.get('/api/account/classes/explore-1')).status).toBe(404);
    expect((await other.c.put('/api/account/classes/explore-1', { session: session('explore-1', now + 5000, { title: 'evil' }) })).json.applied).toBe(true);
    expect((await other.c.del('/api/account/classes/explore-1', { deletedAt: now + 9000 })).json.deleted).toBe(true);
    const mine = await c.get('/api/account/classes/explore-1');
    expect(mine.json.class.title).toBe('Class explore-1');
  });

  it('keeps the newest version (last write wins) and lists changes since a time', async () => {
    const { c } = await signedUp();
    await c.put('/api/account/classes/k1', { session: session('k1', now) });
    const since = now;
    now += 1000;
    const newer = await c.put('/api/account/classes/k1', { session: session('k1', now, { title: 'Newer' }) });
    expect(newer.json).toMatchObject({ applied: true, updatedAt: now });
    const older = await c.put('/api/account/classes/k1', { session: session('k1', now - 500, { title: 'Older' }) });
    expect(older.json).toMatchObject({ applied: false, updatedAt: now });
    const same = await c.put('/api/account/classes/k1', { session: session('k1', now, { title: 'Same time' }) });
    expect(same.json.applied).toBe(false);
    expect((await c.get('/api/account/classes/k1')).json.class.title).toBe('Newer');
    now += 1000;
    await c.put('/api/account/classes/k2', { session: session('k2', now) });
    const changed = await c.get(`/api/account/classes?since=${since + 1}`);
    expect(changed.json.classes.map((x: any) => x.id).sort()).toEqual(['k1', 'k2']);
    const later = await c.get(`/api/account/classes?since=${now + 1}`);
    expect(later.json.classes).toEqual([]);
  });

  it('keeps a tombstone after delete; an older save cannot bring it back, a newer one can', async () => {
    const { c } = await signedUp();
    await c.put('/api/account/classes/d1', { session: session('d1', now) });
    now += 1000;
    const del = await c.del('/api/account/classes/d1', { deletedAt: now });
    expect(del.json).toMatchObject({ deleted: true, deletedAt: now });
    const list = await c.get('/api/account/classes');
    expect(list.json.classes[0]).toMatchObject({ id: 'd1', deletedAt: now, size: 0 });
    expect(list.json.count).toBe(0);
    expect((await c.get('/api/account/classes/d1')).json).toMatchObject({ class: null, deletedAt: now });
    const stale = await c.put('/api/account/classes/d1', { session: session('d1', now - 1) });
    expect(stale.json).toMatchObject({ applied: false, deletedAt: now });
    now += 1000;
    const revived = await c.put('/api/account/classes/d1', { session: session('d1', now) });
    expect(revived.json.applied).toBe(true);
    expect((await c.get('/api/account/classes')).json.classes[0].deletedAt).toBeNull();
  });

  it('does not delete a class changed after the delete was asked', async () => {
    const { c } = await signedUp();
    await c.put('/api/account/classes/e1', { session: session('e1', now + 5000) });
    const del = await c.del('/api/account/classes/e1', { deletedAt: now });
    expect(del.json).toMatchObject({ deleted: false, updatedAt: now + 5000 });
    expect((await c.get('/api/account/classes/e1')).json.class).not.toBeNull();
  });

  it('refuses bad classes, wrong ids, future clocks and classes too big', async () => {
    const { c } = await signedUp();
    expect((await c.put('/api/account/classes/x1', { session: session('x2', now) })).status).toBe(400);
    expect((await c.put('/api/account/classes/x1', { session: { ...session('x1', now), version: 2 } })).status).toBe(400);
    expect((await c.put('/api/account/classes/x1', { session: { ...session('x1', now), events: 'no' } })).status).toBe(400);
    expect((await c.put('/api/account/classes/x1', {})).status).toBe(400);
    expect((await c.put('/api/account/classes/x1', { session: session('x1', now + 2 * DAY) })).json.error).toBe('The clock on this device looks wrong. Check the date and time.');
    expect((await c.get('/api/account/classes/bad%20id')).status).toBe(404);
    // random data does not compress: about 2.4 MB after gzip
    const noise = Buffer.alloc(2_400_000); for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 256) | 0;
    const big = await c.put('/api/account/classes/x1', { session: session('x1', now, { pad: noise.toString('base64') }) });
    expect(big).toMatchObject({ status: 413, json: { error: 'This class is too big to keep in your account. It stays on this device.' } });
    const huge = await c.put('/api/account/classes/x1', `{"session":"${'x'.repeat(SYNC_LIMITS.classRequest + 10)}"}`);
    expect(huge.status).toBe(413);
  });

  it('caps the number of classes an account keeps, with a plain message', async () => {
    const { c, user } = await signedUp();
    for (let i = 0; i < 500; i++) await store.putClass(user.id, { id: `cap-${i}`, title: 't', lessonId: 'explore', field: null, createdAt: now, updatedAt: now, changedAt: now, size: 10, body: Buffer.from('x') });
    const r = await c.put('/api/account/classes/one-more', { session: session('one-more', now) });
    expect(r).toMatchObject({ status: 409 });
    expect(r.json.error).toMatch(/^Your account holds 500 classes/);
    // updating an existing one still works, and a delete makes room
    expect((await c.put('/api/account/classes/cap-1', { session: session('cap-1', now + 10) })).json.applied).toBe(true);
    await c.del('/api/account/classes/cap-2', { deletedAt: now + 10 });
    expect((await c.put('/api/account/classes/one-more', { session: session('one-more', now) })).json.applied).toBe(true);
  });

  it('refuses cross-site and non-JSON class writes', async () => {
    const { c } = await signedUp();
    expect((await c.put('/api/account/classes/z1', { session: session('z1', now) }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.del('/api/account/classes/z1', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.put('/api/account/classes/z1', JSON.stringify({ session: session('z1', now) }), { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await c.put('/api/account/prefs', { prefs: {}, updatedAt: now }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.get('/api/account/classes')).json.classes).toEqual([]);
  });

  it('deleting the account deletes its classes and settings', async () => {
    const { c, user } = await signedUp();
    await c.put('/api/account/classes/g1', { session: session('g1', now) });
    await c.put('/api/account/prefs', { prefs: { theme: 'light' }, updatedAt: now });
    expect((await c.del('/api/account', { password: 'correct horse' })).status).toBe(200);
    expect(await store.classMeta(user.id, 'g1')).toBeFalsy();
    expect(await store.prefs(user.id)).toBeNull();
  });
});

describe.each(STORES)('settings sync (%s store)', (kind) => {
  beforeAll(() => useKind(kind));
  it('saves settings with last write wins', async () => {
    const { c } = await signedUp();
    expect((await c.get('/api/account/prefs')).json).toEqual({ prefs: null, updatedAt: 0 });
    const a = await c.put('/api/account/prefs', { prefs: { theme: 'light', profile: { done: true } }, updatedAt: now });
    expect(a.json).toMatchObject({ applied: true, updatedAt: now });
    const old = await c.put('/api/account/prefs', { prefs: { theme: 'dark' }, updatedAt: now - 1 });
    expect(old.json).toEqual({ applied: false, prefs: { theme: 'light', profile: { done: true } }, updatedAt: now });
    expect((await c.get('/api/account/prefs')).json).toEqual({ prefs: { theme: 'light', profile: { done: true } }, updatedAt: now });
    expect((await c.put('/api/account/prefs', { prefs: 'x', updatedAt: now + 1 })).status).toBe(400);
    expect((await c.put('/api/account/prefs', { prefs: { pad: 'x'.repeat(9000) }, updatedAt: now + 1 })).status).toBe(413);
    const other = await signedUp();
    expect((await other.c.get('/api/account/prefs')).json.prefs).toBeNull();
  });
});

describe.each(STORES)('sign in with your browser (%s store)', (kind) => {
  beforeAll(() => useKind(kind));
  async function startLink() {
    const app = client({ 'user-agent': ELECTRON });
    const r = await app.post('/api/account/link/start');
    expect(r.status).toBe(200);
    return { app, ...r.json as { code: string; url: string; expiresAt: number } };
  }

  it('signs the app in after a yes, as its own device, and the code works once', async () => {
    const { c } = await signedUp('Grace');
    const { app, code, url, expiresAt } = await startLink();
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(url).toBe(`${base}/#/link/${code}`);
    expect(expiresAt).toBe(now + 10 * 60_000);
    expect(app.jar.get('sabi_link')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // stored hashed: the plain code is nowhere in the store
    const row = await store.linkByHash(createHash('sha256').update(code).digest('hex'));
    expect(row.state).toBe('pending');
    expect(JSON.stringify(row)).not.toContain(code);

    expect((await app.post('/api/account/link/claim', { code })).json).toMatchObject({ state: 'pending' });
    const info = await c.post('/api/account/link/info', { code });
    expect(info.json).toMatchObject({ state: 'pending', device: 'Sabi app on Linux' });
    expect((await c.post('/api/account/link/approve', { code })).json).toMatchObject({ state: 'approved' });
    expect((await c.post('/api/account/link/approve', { code })).status).toBe(409);

    const claim = await app.post('/api/account/link/claim', { code });
    expect(claim.json.state).toBe('approved');
    expect(claim.json.user.name).toBe('Grace');
    expect(app.jar.get('sabi_sid')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(app.jar.has('sabi_link')).toBe(false);
    expect((await app.get('/api/account/me')).json.user.name).toBe('Grace');
    const devices = (await c.get('/api/account/sessions')).json.sessions;
    expect(devices.map((d: any) => d.device).sort()).toEqual(['Chrome on Windows', 'Sabi app on Linux']);
    // burned
    expect((await app.post('/api/account/link/claim', { code })).json).toEqual({ state: 'expired' });
    expect((await c.post('/api/account/link/approve', { code })).status).toBe(410);
  });

  it('only the device that started can take the sign-in', async () => {
    const { c } = await signedUp();
    const { code } = await startLink();
    await c.post('/api/account/link/approve', { code });
    const thief = client();
    expect((await thief.post('/api/account/link/claim', { code })).json).toEqual({ state: 'expired' });
    expect(thief.jar.has('sabi_sid')).toBe(false);
    const forged = client(); forged.jar.set('sabi_link', 'A'.repeat(43));
    expect((await forged.post('/api/account/link/claim', { code })).json).toEqual({ state: 'expired' });
  });

  it('tells the app when the person says no, and burns the code', async () => {
    const { c } = await signedUp();
    const { app, code } = await startLink();
    expect((await c.post('/api/account/link/refuse', { code })).json.state).toBe('refused');
    expect((await app.post('/api/account/link/claim', { code })).json).toEqual({ state: 'refused' });
    expect(app.jar.has('sabi_sid')).toBe(false);
    expect((await app.post('/api/account/link/claim', { code })).json).toEqual({ state: 'expired' });
  });

  it('ends codes after 10 minutes', async () => {
    const { c } = await signedUp();
    const { app, code } = await startLink();
    now += 10 * 60_000;
    expect((await c.post('/api/account/link/approve', { code })).json.error).toBe('This sign-in code has ended. Start again in the Sabi app.');
    expect((await app.post('/api/account/link/claim', { code })).json).toEqual({ state: 'expired' });
  });

  it('needs a signed-in browser and a same-site JSON request to approve', async () => {
    const { code } = await startLink();
    const guest = client();
    expect((await guest.post('/api/account/link/approve', { code })).status).toBe(401);
    expect((await guest.post('/api/account/link/info', { code })).status).toBe(401);
    const { c } = await signedUp();
    expect((await c.post('/api/account/link/approve', { code }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await c.post('/api/account/link/approve', { code }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await c.post('/api/account/link/approve', { code: 'nope' })).status).toBe(410);
    expect((await c.get('/api/account/link/start')).status).toBe(405);
  });

  it('rate limits new codes and polling', async () => {
    const app = client({ 'user-agent': ELECTRON });
    for (let i = 0; i < 10; i++) expect((await app.post('/api/account/link/start')).status).toBe(200);
    expect((await app.post('/api/account/link/start')).json.error).toBe('Too many sign-in codes from this network. Wait 10 minutes and try again.');
    __test.resetLimits();
    const { app: a2, code } = await startLink();
    let last = 0;
    for (let i = 0; i < 401; i++) last = (await a2.post('/api/account/link/claim', { code })).status;
    expect(last).toBe(429);
  });
});

describe('storage upgrade', () => {
  it('adds the new tables to an existing database without losing accounts', async () => {
    const dir = tempDir();
    const a = openStore({ dir, onFallback: quiet });
    a.createUser({ id: 'u-old', email: 'old@example.com', name: 'Old', password: 'x', createdAt: now });
    a.close();
    // make it look like a database from before this change
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(dir, 'sabi.db'));
    db.exec('DROP TABLE classes; DROP TABLE prefs; DROP TABLE link_codes; DROP TABLE mail_codes; DROP TABLE mail_sends; ALTER TABLE users DROP COLUMN verified_at; PRAGMA user_version = 1;');
    db.close();
    const b = openStore({ dir, onFallback: quiet });
    expect(b.persistent).toBe(true); // the same file, not a fallback
    expect(b.userByEmail('old@example.com').name).toBe('Old');
    expect(b.userByEmail('old@example.com').verifiedAt).toBe(now); // accounts from before count as confirmed
    b.putClass('u-old', { id: 'c1', title: 't', lessonId: 'explore', field: null, createdAt: now, updatedAt: now, changedAt: now, size: 1, body: Buffer.from('x') });
    expect(b.classMeta('u-old', 'c1').title).toBe('t');
    b.close();
  });

  it('the memory store behaves the same for classes and codes', () => {
    const m = openStore({ sqlite: false, onFallback: quiet });
    m.putClass('u1', { id: 'c1', title: 't', lessonId: 'explore', field: null, createdAt: 1, updatedAt: 2, changedAt: 3, size: 5, body: Buffer.from('x') });
    expect(m.classTotals('u1')).toEqual({ count: 1, bytes: 5 });
    expect(m.classMeta('u2', 'c1')).toBeFalsy();
    m.tombstoneClass('u1', 'c1', 4, 5);
    expect(m.classTotals('u1')).toEqual({ count: 0, bytes: 0 });
    expect(m.listClasses('u1', 5)[0]).toMatchObject({ id: 'c1', deletedAt: 4 });
    m.createLink({ codeHash: 'h', pollHash: 'p', device: 'd', createdAt: 1, expiresAt: 10 });
    expect(m.setLinkState('h', 'approved', 'u1')).toBe(1);
    expect(m.setLinkState('h', 'refused', null)).toBe(0);
    m.prune({ now: 10, guestsBefore: 0, tombstonesBefore: 0 });
    expect(m.linkByHash('h')).toBeFalsy();
  });
});
