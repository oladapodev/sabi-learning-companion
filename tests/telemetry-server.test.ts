// @vitest-environment node
// The server's own reports, through the real request handler, and source maps that are never served.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';

type Rec = Record<string, any>;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-telemetry-server-'));
const file = path.join(dir, 'telemetry.jsonl');
// keys blanked before the server loads .env (it never overrides what is already set), so nothing here reaches a provider
const ENV: Rec = { SABI_TELEMETRY_FILE: file, SABI_DATA_DIR: dir, SABI_HELPER_RATE: '1', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '', YARNGPT_API_KEY: '', SABI_YARNGPT: '', SABI_MEDIA: 'off', SABI_PUBLIC_DEMO: '', POSTHOG_KEY: '', SABI_TELEMETRY: '', VERCEL: '' };
const saved: Rec = {};
let handler: (req: Rec, res: Rec) => Promise<void>;
let flush: () => Promise<void>;

function fakeRes() {
  const res: Rec = { status: 0, headersSent: false, writableEnded: false, body: '', on() {}, setHeader() {}, getHeader() {},
    writeHead(s: number) { this.status = s; this.headersSent = true; return this; }, write(c: string) { this.body += c; return true; }, end(c?: string) { if (c) this.body += c; this.writableEnded = true; } };
  return res;
}
const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
  // @ts-expect-error server runtime JavaScript
  ({ requestHandler: handler } = await import('../server/index.mjs'));
  // @ts-expect-error server runtime JavaScript
  ({ flush } = await import('../server/telemetry.mjs'));
});
afterAll(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

describe('server reports through the request handler', () => {
  it('a route that fails with 500 sends $error (source route, the route pattern) and http_error; never the URL', async () => {
    const req: Rec = { method: 'POST', url: '/api/explore?topic=secret-topic', headers: { host: 'sabi.test' }, socket: {} };
    Object.defineProperty(req, 'body', { get() { throw new Error('broken body for ada@example.com'); } });
    const res = fakeRes();
    await handler(req, res);
    expect(res.status).toBe(500);
    await flush();
    const all = lines();
    const err = all.find((l: Rec) => l.name === '$error');
    expect(err).toMatchObject({ ctx: { app: 'server', id: 'server' }, props: { route: '/api/explore' }, error: { type: 'Error', message: 'broken body for <removed>', source: 'route', handled: true } });
    expect(err.error.frames.length).toBeGreaterThan(0);
    expect(err.error.frames.some((f: Rec) => f.filename === 'server/index.mjs' && f.in_app)).toBe(true);
    expect(all.find((l: Rec) => l.name === 'http_error')).toMatchObject({ props: { route: '/api/explore', status: 500 } });
    expect(all.some((l: Rec) => l.name === 'server_start')).toBe(true);
    expect(JSON.stringify(all)).not.toContain('secret-topic');
  });
  it('a 429 sends rate_limited with the route', async () => {
    const call = async () => { const res = fakeRes(); await handler({ method: 'POST', url: '/api/helper/step', headers: { host: 'sabi.test' }, socket: { remoteAddress: '192.0.2.1' }, body: {} }, res); return res.status; };
    expect(await call()).toBe(400);
    expect(await call()).toBe(429);
    await flush();
    expect(lines().find((l: Rec) => l.name === 'rate_limited')).toMatchObject({ props: { route: '/api/helper/step' } });
    expect(fs.readFileSync(file, 'utf8')).not.toContain('192.0.2.1');
  });
  it('POST /api/t through the handler: 204, and the event lands in the file', async () => {
    const res = fakeRes();
    await handler({ method: 'POST', url: '/api/t', headers: { host: 'sabi.test', origin: 'http://sabi.test' }, socket: { remoteAddress: '192.0.2.1' },
      body: JSON.stringify({ v: 1, ctx: { app: 'web', id: '0b7c0f3e-6a1d-4c7e-9f00-1234567890ab', version: '0.2.3' }, events: [{ t: Date.now(), name: 'page_view', props: { page: 'learn' } }] }) }, res);
    expect(res.status).toBe(204);
    await flush();
    expect(lines().find((l: Rec) => l.name === 'page_view')).toMatchObject({ ctx: { app: 'web' }, props: { page: 'learn' } });
  });
});

const freePort = () => new Promise<number>((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
describe('source maps are never served', () => {
  let child: ChildProcess | null = null;
  afterAll(() => { child?.kill(); });
  it('the local static server answers 404 for any .map, even one that exists in dist/', async () => {
    const port = await freePort();
    child = spawn(process.execPath, ['server/index.mjs', '--serve-dist'], { env: { ...process.env, ...ENV, SABI_TELEMETRY: 'off', PORT: String(port) }, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) { try { await fetch(`${base}/api/status`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    for (const p of ['/assets/index-AbC123.js.map', '/assets/index.css.map', '/x.map', '/assets/INDEX.JS.MAP']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(404);
    }
    const t = await fetch(`${base}/api/t`, { method: 'POST', body: '{}' });
    expect(t.status).toBe(204);
  });
  it('a built dist/ holds no .map files (the build moves them to maps/)', () => {
    const dist = path.resolve('dist');
    if (!fs.existsSync(dist)) return; // nothing built in this checkout
    const found: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.map')) found.push(p); } };
    walk(dist);
    expect(found).toEqual([]);
    for (const f of fs.readdirSync(path.join(dist, 'assets')).filter((n) => n.endsWith('.js'))) expect(fs.readFileSync(path.join(dist, 'assets', f), 'utf8')).not.toContain('sourceMappingURL');
  });
});
