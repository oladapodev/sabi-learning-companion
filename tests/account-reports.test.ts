// @vitest-environment node
// The thank-you for saying yes to usage and error reports: a few more classes a day. Run on the local store and
// on the cloud store (through the real Worker code, with faked bindings).
/// <reference types="node" />
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error server runtime JavaScript
import { accountRoutes, chargeForClass, __test, GUEST_DAILY, ACCOUNT_DAILY, REPORTS_BONUS } from '../server/accounts.mjs';
// @ts-expect-error server runtime JavaScript
import { openStore } from '../server/store.mjs';
// @ts-expect-error server runtime JavaScript
import { openRemoteStore } from '../server/remoteStore.mjs';
// @ts-expect-error server runtime JavaScript
import { __mailTest } from '../server/mail.mjs';
import { fakeCloud } from './fakeCloud';

const DAY = 86_400_000;
let now = Date.UTC(2026, 11, 6, 10, 0, 0);
let base = '';
let server: http.Server;
const quiet = () => {};

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', 'http://local');
  (async () => {
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    if (url.pathname === '/api/explore') { if (!(await chargeForClass(req, res, { topic: 'x' })).ok) return; res.writeHead(200); return res.end('{}'); }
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
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1)); }
    let json: any = null; try { json = await r.json(); } catch { json = null; }
    return { status: r.status, json };
  }
  return { jar, get: (p: string) => req('GET', p), post: (p: string, b?: unknown) => req('POST', p, b) };
}

beforeAll(async () => {
  __test.setClock(() => now);
  process.env.SABI_MAIL = 'off';
  server = http.createServer(handler);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { __test.setClock(null); __mailTest.use(null); delete process.env.SABI_MAIL; await new Promise((ok) => server.close(ok)); });

let n = 0;
describe.each(['local store', 'cloud store'] as const)('extra classes for a yes to reports (%s)', (kind) => {
  beforeAll(() => {
    if (kind === 'local store') { __mailTest.use({ cloud: null, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-reports-')) }); __test.useStore(openStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-reports-')), onFallback: quiet })); }
    else { const cloud = fakeCloud(); __mailTest.use({ cloud: null, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-reports-')) }); __test.useStore(openRemoteStore(cloud.cfg, { fetch: cloud.fetch, log: quiet })); }
  });
  beforeEach(() => { __test.resetLimits(); now += 3 * DAY; });
  const balance = async (c: ReturnType<typeof client>) => (await c.get('/api/account/me')).json.credits;

  it('a guest who says yes gets the extra classes at once, and every day after', async () => {
    const c = client();
    expect(await balance(c)).toMatchObject({ balance: GUEST_DAILY, dailyAllowance: GUEST_DAILY });
    await c.post('/api/explore');                                       // one class used before the yes
    const yes = await c.post('/api/account/reports', { on: true });
    expect(yes.status).toBe(200);
    expect(yes.json).toMatchObject({ on: true, bonus: REPORTS_BONUS, credits: { balance: GUEST_DAILY - 1 + REPORTS_BONUS, dailyAllowance: GUEST_DAILY + REPORTS_BONUS } });
    expect(await balance(c)).toMatchObject({ balance: GUEST_DAILY - 1 + REPORTS_BONUS, dailyAllowance: GUEST_DAILY + REPORTS_BONUS });
    now += DAY;
    expect(await balance(c)).toMatchObject({ balance: GUEST_DAILY + REPORTS_BONUS, dailyAllowance: GUEST_DAILY + REPORTS_BONUS });
    const ledger = (await c.get('/api/account/credits')).json.ledger.map((l: { reason: string; change: number }) => `${l.change} ${l.reason}`);
    expect(ledger).toContain(`${REPORTS_BONUS} Thank you for the reports`);
  });

  it('saying yes again and again gives the thank-you only once', async () => {
    const c = client();
    await balance(c);
    for (let i = 0; i < 3; i++) { await c.post('/api/account/reports', { on: true }); await c.post('/api/account/reports', { on: false }); }
    const r = await c.post('/api/account/reports', { on: true });
    expect(r.json.credits.balance).toBe(GUEST_DAILY + REPORTS_BONUS);
    // spend some, switch off and on: nothing more arrives today
    await c.post('/api/explore'); await c.post('/api/explore');
    await c.post('/api/account/reports', { on: false });
    expect((await c.post('/api/account/reports', { on: true })).json.credits.balance).toBe(GUEST_DAILY + REPORTS_BONUS - 2);
  });

  it('a no takes nothing away today and gives the plain allowance from the next day', async () => {
    const c = client();
    await balance(c);
    await c.post('/api/account/reports', { on: true });
    const no = await c.post('/api/account/reports', { on: false });
    expect(no.json).toMatchObject({ on: false, credits: { balance: GUEST_DAILY + REPORTS_BONUS, dailyAllowance: GUEST_DAILY } });
    now += DAY;
    expect(await balance(c)).toMatchObject({ balance: GUEST_DAILY, dailyAllowance: GUEST_DAILY });
  });

  it('an account gets the same extra on top of its own allowance, and two yeses at once give it once', async () => {
    const c = client();
    const up = await c.post('/api/account/signup', { name: 'Ada', email: `reports${++n}-${kind.replace(' ', '')}@example.com`, password: 'correct horse' });
    expect(up.status).toBe(201);
    expect(up.json.credits).toMatchObject({ balance: ACCOUNT_DAILY, dailyAllowance: ACCOUNT_DAILY });
    expect(up.json.reportsBonus).toBe(REPORTS_BONUS);
    const [a, b] = await Promise.all([c.post('/api/account/reports', { on: true }), c.post('/api/account/reports', { on: true })]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await balance(c)).toMatchObject({ balance: ACCOUNT_DAILY + REPORTS_BONUS, dailyAllowance: ACCOUNT_DAILY + REPORTS_BONUS });
  });

  it('wants a plain yes or no', async () => {
    const c = client();
    expect((await c.post('/api/account/reports', { on: 'yes' })).status).toBe(400);
    expect((await c.post('/api/account/reports', {})).status).toBe(400);
  });
});
