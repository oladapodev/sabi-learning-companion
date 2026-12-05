// The sync engine (src/lib/sync.ts) against the real account server, with this device's class store kept in memory.
// A second device is played by plain HTTP calls with its own cookie jar.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, __test } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openStore } from '../server/store.mjs';

const h = vi.hoisted(() => ({ base: '', cookie: '', offline: false, local: new Map<string, any>() }));

// This device's classes: the same API and events as the IndexedDB store.
vi.mock('../src/engine/recorder', () => {
  const LIBRARY_EVENT = 'sabi:library-changed';
  const announce = (detail: unknown) => dispatchEvent(new CustomEvent(LIBRARY_EVENT, { detail }));
  return {
    LIBRARY_EVENT,
    saveSession: async (s: any, from = 'local') => { h.local.set(s.id, structuredClone(from === 'local' && s.updatedAt === undefined ? { ...s, updatedAt: Date.now() } : s)); announce({ id: s.id, kind: 'save', from }); },
    deleteSession: async (id: string, from = 'local') => { h.local.delete(id); announce({ id, kind: 'delete', from }); },
    getSession: async (id: string) => structuredClone(h.local.get(id)),
    listSessions: async () => [...h.local.values()].map((s) => ({ ...s, events: s.events.length })),
  };
});

// The account client, sending this device's cookie to the test server (the browser does this by itself).
vi.mock('../src/lib/account', () => {
  async function call(method: string, p: string, body?: unknown) {
    if (h.offline) return { ok: false, error: 'Sabi could not reach the server. Check your connection and try again.' };
    const write = method !== 'GET';
    const r = await fetch(`${h.base}/api/account${p}`, { method, headers: { cookie: h.cookie, ...(write ? { 'content-type': 'application/json' } : {}) }, body: write ? JSON.stringify(body ?? {}) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, error: data.error };
    return { ok: true, ...data };
  }
  return {
    account: {
      classes: (since = 0) => call('GET', `/classes${since ? `?since=${since}` : ''}`),
      getClass: (id: string) => call('GET', `/classes/${encodeURIComponent(id)}`),
      putClass: (s: any) => call('PUT', `/classes/${encodeURIComponent(s.id)}`, { session: s }),
      deleteClass: (id: string, deletedAt: number) => call('DELETE', `/classes/${encodeURIComponent(id)}`, { deletedAt }),
    },
  };
});

import { startSync, stopSync, requestSync, getSyncStatus, __syncTest } from '../src/lib/sync';
import { saveSession, deleteSession, LIBRARY_EVENT } from '../src/engine/recorder';

let server: http.Server;
const quiet = () => {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-sync-engine-'));

async function http2(method: string, p: string, body?: unknown, cookie = '') {
  const r = await fetch(`${h.base}${p}`, { method, headers: { cookie, ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const set = r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => c.startsWith('sabi_sid='));
  return { status: r.status, json: await r.json().catch(() => null), cookie: set[0] ?? cookie };
}
let n = 0;
async function newAccount() {
  const e = `engine${++n}@example.com`;
  const r = await http2('POST', '/api/account/signup', { name: 'Ada', email: e, password: 'correct horse' });
  return { id: r.json.user.id as string, email: e, cookie: r.cookie };
}
async function signInAgain(email: string) { return (await http2('POST', '/api/account/login', { email, password: 'correct horse' })).cookie; }

const cls = (id: string, updatedAt: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Class ${id}`, lessonId: 'explore', createdAt: updatedAt - 10, updatedAt, duration: 1, version: 1,
  events: [{ t: 0, kind: 'chat', payload: {} }, { t: 1, kind: 'chat', payload: {} }, { t: 2, kind: 'end', payload: null }], generatedBeats: [{ say: 'x' }], ...extra,
});

async function settle(state: string = 'ok') {
  for (let i = 0; i < 200; i++) { if (getSyncStatus().state === state) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error(`sync did not reach ${state}: ${JSON.stringify(getSyncStatus())}`);
}
async function syncNow() {
  await new Promise((r) => setTimeout(r, 0));
  requestSync();
  await new Promise((r) => setTimeout(r, 20));
  await settle();
}

beforeAll(async () => {
  (globalThis as any).indexedDB = {}; // the engine only checks that a class store exists; the store itself is mocked
  __test.useStore(openStore({ dir: tmp, onFallback: quiet }));
  server = http.createServer((req, res) => { const url = new URL(req.url || '/', 'http://x'); void accountRoutes(req, res, url).then((done: boolean) => { if (!done) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  h.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { stopSync(); await new Promise((ok) => server.close(ok)); });
beforeEach(() => { stopSync(); h.local.clear(); h.offline = false; localStorage.clear(); __test.resetLimits(); });

describe('sync engine', () => {
  it('uploads classes made here (also as a guest), downloads classes from other devices, and tells the library', async () => {
    const acct = await newAccount();
    const other = await signInAgain(acct.email);
    await saveSession(cls('guest-made', 1000) as any);
    await http2('PUT', '/api/account/classes/from-phone', { session: cls('from-phone', 2000) }, other);
    const seen: string[] = [];
    const on = (e: Event) => seen.push(`${(e as CustomEvent).detail.from}:${(e as CustomEvent).detail.id}`);
    addEventListener(LIBRARY_EVENT, on);
    h.cookie = acct.cookie;
    startSync(acct.id);
    await settle();
    removeEventListener(LIBRARY_EVENT, on);
    expect([...h.local.keys()].sort()).toEqual(['from-phone', 'guest-made']);
    expect(h.local.get('from-phone').title).toBe('Class from-phone');
    expect(seen).toContain('sync:from-phone');
    const list = (await http2('GET', '/api/account/classes', undefined, other)).json.classes;
    expect(list.map((c: any) => c.id).sort()).toEqual(['from-phone', 'guest-made']);
    expect(getSyncStatus()).toMatchObject({ state: 'ok', pending: 0 });
    expect(getSyncStatus().lastAt).toBeGreaterThan(0);
  });

  it('pushes a delete made here, and drops a class deleted on another device', async () => {
    const acct = await newAccount();
    const other = await signInAgain(acct.email);
    h.cookie = acct.cookie;
    await saveSession(cls('a', 1000) as any);
    await saveSession(cls('b', 1000) as any);
    startSync(acct.id);
    await settle();
    await deleteSession('a');
    await syncNow();
    const list = (await http2('GET', '/api/account/classes', undefined, other)).json.classes;
    expect(list.find((c: any) => c.id === 'a').deletedAt).toBeGreaterThan(0);
    // deleted on the other device
    await http2('DELETE', '/api/account/classes/b', { deletedAt: Date.now() + 5 }, other);
    await syncNow();
    expect(h.local.has('b')).toBe(false);
  });

  it('keeps both copies when both devices changed a class', async () => {
    const acct = await newAccount();
    const other = await signInAgain(acct.email);
    h.cookie = acct.cookie;
    await saveSession(cls('c', 1000) as any);
    startSync(acct.id);
    await settle();
    await http2('PUT', '/api/account/classes/c', { session: cls('c', 3000, { title: 'Changed on phone' }) }, other);
    stopSync();
    await saveSession(cls('c', 2000, { title: 'Changed here' }) as any);
    startSync(acct.id);
    await settle();
    const titles = [...h.local.values()].map((s) => s.title).sort();
    expect(titles).toEqual(['Changed here (copy)', 'Changed on phone']);
    const remote = (await http2('GET', '/api/account/classes', undefined, other)).json.classes;
    expect(remote.filter((r: any) => !r.deletedAt)).toHaveLength(2);
  });

  it('never sends another account’s classes, and keeps local classes after sign-out', async () => {
    const a = await newAccount();
    const b = await newAccount();
    h.cookie = a.cookie;
    await saveSession(cls('of-a', 1000) as any);
    startSync(a.id);
    await settle();
    stopSync();
    expect(getSyncStatus().state).toBe('off');
    expect(h.local.has('of-a')).toBe(true);
    h.cookie = b.cookie;
    startSync(b.id);
    await settle();
    expect((await http2('GET', '/api/account/classes', undefined, b.cookie)).json.classes).toEqual([]);
    expect(__syncTest.readMeta().owners['of-a']).toBe(a.id);
  });

  it('says offline, loses nothing, and catches up when the network is back', async () => {
    const acct = await newAccount();
    h.cookie = acct.cookie;
    h.offline = true;
    await saveSession(cls('o', 1000) as any);
    startSync(acct.id);
    await settle('offline');
    expect(h.local.has('o')).toBe(true);
    h.offline = false;
    dispatchEvent(new Event('online'));
    await settle();
    expect((await http2('GET', '/api/account/classes', undefined, acct.cookie)).json.classes.map((c: any) => c.id)).toEqual(['o']);
  });
});
