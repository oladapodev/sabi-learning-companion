// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
// @ts-expect-error server runtime JavaScript
import { cleanBatch, cleanEvent, cleanCtx, CATALOGUE, LIMITS, ingest, telemetryRoutes, flush, track, captureError, routePattern, postHogEvent, sinkKind, __test } from '../server/telemetry.mjs';
// @ts-expect-error server runtime JavaScript
import { scrub, parseStack, resolveFrames, decodeMappings, parseMap, lookup, mapFileFor, clearMapCache } from '../server/stacks.mjs';
// @ts-expect-error server runtime JavaScript
import { summarise, format, readRecords, sinceMs } from '../scripts/telemetry-report.mjs';

type Rec = Record<string, any>;
const ID = '0b7c0f3e-6a1d-4c7e-9f00-1234567890ab';
const ctx = (extra: Rec = {}) => ({ app: 'web', version: '0.2.3', build: 'e006515', id: ID, session: '5f1a0000-aaaa-bbbb-cccc-000000000001', os: 'linux', browser: 'Chrome 130', screen: '1280x720', lang: 'en-GB', theme: 'dark', ...extra });
const body = (events: Rec[], extra: Rec = {}) => ({ v: 1, ctx: ctx(extra), events });
const NOW = 1_796_500_000_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-telemetry-'));

const ENV = ['POSTHOG_KEY', 'POSTHOG_HOST', 'SABI_TELEMETRY', 'SABI_TELEMETRY_FILE', 'SABI_TELEMETRY_ROTATE_BYTES', 'SABI_MAPS_DIR', 'VERCEL'];
let saved: Rec = {};
beforeEach(() => { saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]])); for (const k of ENV) delete process.env[k]; __test.reset(); clearMapCache(); });
afterEach(() => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } __test.reset(); vi.unstubAllGlobals(); });

// a minimal request/response pair for the route
function call(json: unknown, headers: Rec = {}, method = 'POST') {
  const raw = typeof json === 'string' ? json : JSON.stringify(json);
  const req: Rec = { method, headers: { host: 'sabi.test', ...headers }, socket: { remoteAddress: '203.0.113.9' }, async *[Symbol.asyncIterator]() { yield Buffer.from(raw); } };
  const res: Rec = { status: 0, headersSent: false, writableEnded: false, writeHead(s: number) { this.status = s; this.headersSent = true; }, end() { this.writableEnded = true; } };
  return { req, res, url: new URL('http://sabi.test/api/t') };
}
const post = async (json: unknown, headers: Rec = {}) => { const c = call(json, headers); const handled = await telemetryRoutes(c.req, c.res, c.url); return { handled, status: c.res.status }; };

describe('telemetry: validation and limits', () => {
  it('keeps catalogue events with allowed props and drops unknown events and props', () => {
    const b = cleanBatch(body([
      { t: NOW, name: 'class_started', props: { level: 'normal', field: 'business', planned: true, topic: 'How to fix my marriage' } },
      { t: NOW, name: 'made_up_event', props: {} },
      { t: NOW, name: 'explore_plan', props: { ok: true } }, // a server event cannot come from a client
      { t: NOW, name: 'page_view', props: { page: 'explore' } },
    ]), NOW);
    expect(b.events.map((e: Rec) => e.name)).toEqual(['class_started', 'page_view']);
    expect(b.events[0].props).toEqual({ level: 'normal', field: 'business', planned: true });
  });
  it('enforces the limits of the page: names, 50 events, 24 props, key shape, value types and lengths', () => {
    expect(cleanEvent({ name: 'Bad-Name', props: {} }, 'web', NOW)).toBeNull();
    expect(cleanEvent({ name: 'x', props: {} }, 'web', NOW)).toBeNull(); // too short for the name rule
    const many = Array.from({ length: 80 }, () => ({ t: NOW, name: 'page_view', props: { page: 'learn' } }));
    expect(cleanBatch(body(many), NOW).events).toHaveLength(LIMITS.events);
    const wide = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, 1]));
    expect(cleanEvent({ name: 'page_view', props: wide }, 'web', NOW)).toBeNull();
    const e = cleanEvent({ name: 'class_ended', props: { beats: 12, seconds: '40', reason: 'x'.repeat(121), checks: Infinity, correct: { a: 1 } } }, 'web', NOW);
    expect(e.props).toEqual({ beats: 12 });
    // a code prop cannot carry free text (spaces), so typed words never get through
    expect(cleanEvent({ name: 'page_view', props: { page: 'how do I learn excel' } }, 'web', NOW).props).toEqual({});
    // an app's display name is allowed where the page says so, scrubbed
    expect(cleanEvent({ name: 'step_failed', props: { app: 'LibreOffice Calc', reason: 'no_place' } }, 'desktop-main', NOW).props).toEqual({ app: 'LibreOffice Calc', reason: 'no_place' });
  });
  it('checks ctx: allowed fields only, strings up to 64, no "server" from outside, an id is needed', () => {
    expect(cleanCtx(ctx({ app: 'server' }))).toBeNull();
    expect(cleanCtx(ctx({ id: 'x' }))).toBeNull();
    const c = cleanCtx(ctx({ browser: 'x'.repeat(65), email: 'a@b.co', scale: 0.8, packaged: 'yes' }));
    expect(c.browser).toBeUndefined(); expect(c.email).toBeUndefined(); expect(c.scale).toBe(0.8); expect(c.packaged).toBeUndefined();
    expect(cleanBatch({ v: 2, ctx: ctx(), events: [] })).toBeNull();
  });
  it('cleans $error: type, message up to 500, stack up to 12,000, source from the list', () => {
    const e = cleanEvent({ name: '$error', props: { page: 'explore' }, error: { type: 'TypeError', message: 'm'.repeat(900), stack: 's'.repeat(20000), handled: 'no', source: 'somewhere' } }, 'web', NOW);
    expect(e.error.message).toHaveLength(LIMITS.message);
    expect(e.error.stack).toHaveLength(LIMITS.stack);
    expect(e.error.handled).toBe(false);
    expect(e.error.source).toBe('other');
    expect(cleanEvent({ name: '$error', error: { type: 'Error' } }, 'web', NOW)).toBeNull();
    expect(cleanEvent({ name: '$error', error: { type: 'bad type!', message: 'x', source: 'native:reader' } }, 'desktop-main', NOW).error).toMatchObject({ type: 'Error', source: 'native:reader' });
  });
  it('lists every event of the page in the catalogue, each with the programs that may send it', () => {
    for (const n of ['page_view', 'task_ended', 'native_helper_exit', 'server_start', 'http_error', 'rate_limited', '$error', 'telemetry_off']) expect(CATALOGUE[n]).toBeTruthy();
    expect(CATALOGUE.http_error.apps).toEqual(['server']);
  });
});

describe('telemetry: scrubbing', () => {
  it('removes e-mails, home folders, keys and long tokens, keeping the rest of a path', () => {
    expect(scrub('mail ada@example.com now')).toBe('mail <removed> now');
    expect(scrub('at f (/home/ada/Projects/sabi/src/app.ts:1:2)')).toBe('at f (<removed>/Projects/sabi/src/app.ts:1:2)');
    expect(scrub('at f (file:///home/ada/x.js:1:2)')).toBe('at f (<removed>/x.js:1:2)');
    expect(scrub('/Users/Ada Lovelace/x')).toContain('Lovelace/x'); // a space ends the name match: still no first name
    expect(scrub('/Users/ada/Library/x.py')).toBe('<removed>/Library/x.py');
    expect(scrub('C:\\Users\\Ada\\AppData\\Local\\Sabi\\main.js')).toBe('<removed>\\AppData\\Local\\Sabi\\main.js');
    expect(scrub('key sk-proj-abcdefghijklmnop1234')).toBe('key <removed>');
    expect(scrub('gsk_ABCDEFGHijklmnop12345678 and phc_ABCDEFGHijklmnop12345678')).toBe('<removed> and <removed>');
    expect(scrub('Authorization: Bearer abc.def-123')).toBe('Authorization: Bearer <removed>');
    expect(scrub('hash 3f786850e387550fdab836ed7e6dc881de23001b')).toBe('hash <removed>');
    expect(scrub('token Zm9vYmFyMTIzNDU2Nzg5MEFCQ0RFRkdISUpLTE1O')).toBe('token <removed>');
    expect(scrub('https://x.test/a?api_key=SECRET&page=2')).toBe('https://x.test/a?api_key=<removed>&page=2');
    // ordinary words, short names and asset file names stay
    expect(scrub('TypeError: x is undefined at https://sabi.test/assets/index-BxY12abc.js:1:2')).toBe('TypeError: x is undefined at https://sabi.test/assets/index-BxY12abc.js:1:2');
  });
  it('scrubs messages, stacks and labels on the way in', () => {
    const e = cleanEvent({ name: '$error', error: { type: 'Error', message: 'cannot open /home/ada/notes.txt for ada@example.com', stack: 'Error\n    at x (/home/ada/a.js:1:1)' } }, 'desktop-main', NOW);
    expect(e.error.message).toBe('cannot open <removed>/notes.txt for <removed>');
    expect(e.error.stack).not.toContain('ada');
  });
});

describe('telemetry: stack parsing', () => {
  it('reads V8 stacks, marking node_modules, node internals and extensions as not ours', () => {
    const f = parseStack(`TypeError: x is undefined
    at Board.draw (https://sabi.test/assets/index-AbC123.js:1:2345)
    at async run (https://sabi.test/assets/index-AbC123.js:3:10)
    at https://sabi.test/assets/vendor.js:9:8
    at Object.<anonymous> (/app/node_modules/react-dom/cjs/x.js:10:5)
    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)
    at chrome-extension://abcdef/content.js:1:1
    at new Promise (<anonymous>)`);
    expect(f.map((x: Rec) => [x.function, x.lineno, x.colno, x.in_app])).toEqual([
      ['Board.draw', 1, 2345, true], ['run', 3, 10, true], ['?', 9, 8, true], ['Object.<anonymous>', 10, 5, false],
      ['process.processTicksAndRejections', 95, 5, false], ['?', 1, 1, false], ['new Promise', undefined, undefined, false],
    ]);
    expect(f[0]).toMatchObject({ lang: 'javascript', filename: 'https://sabi.test/assets/index-AbC123.js', resolved: false });
  });
  it('reads Firefox and Safari stacks', () => {
    const f = parseStack(`draw@https://sabi.test/assets/index-AbC123.js:1:2345
Board/<@https://sabi.test/assets/index-AbC123.js:1:99
@https://sabi.test/assets/index-AbC123.js:2:3
promiseReactionJob@[native code]
handle@moz-extension://abc/x.js:4:5`);
    expect(f.map((x: Rec) => [x.function, x.lineno, x.colno, x.in_app])).toEqual([
      ['draw', 1, 2345, true], ['Board', 1, 99, true], ['?', 2, 3, true], ['handle', 4, 5, false],
    ]);
  });
  it('reads Python tracebacks, newest call first, site-packages not ours', () => {
    const f = parseStack(`Traceback (most recent call last):
  File "/opt/sabi/helpers/reader.py", line 120, in <module>
    main()
  File "/opt/sabi/helpers/reader.py", line 88, in main
    walk(root)
  File "/usr/lib/python3/dist-packages/pyatspi/registry.py", line 12, in walk
    raise RuntimeError("x")
RuntimeError: x`);
    expect(f.map((x: Rec) => [x.lang, x.function, x.lineno, x.in_app])).toEqual([
      ['python', 'walk', 12, false], ['python', 'main', 88, true], ['python', '<module>', 120, true],
    ]);
  });
});

describe('telemetry: source maps', () => {
  it('decodes VLQ mappings and looks up a hand-written map', () => {
    // generated line 1: col 0 → a.ts 1:0 name 0; col 9 → a.ts 2:2 name 1. line 2: col 4 → b.ts 0:0
    const map = parseMap({ version: 3, sources: ['../../src/a.ts', 'b.ts'], names: ['start', 'drawBoard'], mappings: 'AACAA,SACEC;ICFF' });
    expect(decodeMappings('AACAA,SACEC;ICFF')[0].length).toBe(10);
    expect(map.sources[0]).toBe('src/a.ts');
    expect(lookup(map, 1, 1)).toEqual({ source: 'src/a.ts', line: 2, column: 1, name: 'start' });
    expect(lookup(map, 1, 12)).toEqual({ source: 'src/a.ts', line: 3, column: 3, name: 'drawBoard' });
    expect(lookup(map, 2, 5)).toMatchObject({ source: 'b.ts', line: 1, column: 1 });
    expect(lookup(map, 3, 1)).toBeNull();
  });
  it('resolves a real minified frame (built here with the installed bundler) to the original line, column and name', async () => {
    const dir = tmp();
    const src = path.join(dir, 'board.js');
    fs.writeFileSync(src, 'export function outerFunction(value) {\n  return innerThrower(value + 1);\n}\nfunction innerThrower(n) {\n  if (n > 0) throw new TypeError("broken " + n);\n  return n;\n}\n');
    // @ts-ignore rolldown is the bundler inside vite
    const { rolldown } = await import('rolldown');
    const bundle = await rolldown({ input: src });
    const { output } = await bundle.generate({ format: 'esm', minify: true, sourcemap: true });
    fs.mkdirSync(path.join(dir, 'assets')); fs.mkdirSync(path.join(dir, 'maps'));
    const js = path.join(dir, 'assets', 'index-Fx12ab.js');
    fs.writeFileSync(js, output[0].code.replace(/\n\/\/# sourceMappingURL=.*$/, '\n')); // hidden, like the real build
    fs.writeFileSync(path.join(dir, 'maps', 'index-Fx12ab.js.map'), output[0].map!.toString());
    process.env.SABI_MAPS_DIR = path.join(dir, 'maps');
    expect(output[0].code).not.toContain('innerThrower'); // really minified
    const mod = await import(pathToFileURL(js).href);
    let stack = '';
    try { (Object.values(mod)[0] as (v: number) => void)(1); } catch (e) { stack = (e as Error).stack!; }
    // the browser sees the same file under /assets/ on the website
    const webStack = stack.replaceAll(pathToFileURL(js).href, 'https://sabi.test/assets/index-Fx12ab.js');
    const frames = resolveFrames(parseStack(webStack));
    expect(frames[0]).toMatchObject({ resolved: true, lineno: 5, colno: 24, function: 'innerThrower' });
    expect(frames[0].filename).toMatch(/board\.js$/);
    expect(frames[1]).toMatchObject({ resolved: true, lineno: 2, colno: 10 });
    // a frame whose map is missing is sent as it came
    const missing = resolveFrames(parseStack('Error\n    at f (https://sabi.test/assets/other-1.js:1:5)'));
    expect(missing[0]).toMatchObject({ resolved: false, filename: 'https://sabi.test/assets/other-1.js', lineno: 1, colno: 5 });
  });
  it('only maps files under /assets/, never a path that climbs out', () => {
    process.env.SABI_MAPS_DIR = '/srv/maps';
    expect(mapFileFor('https://sabi.test/assets/index-AbC.js')).toBe('/srv/maps/index-AbC.js.map');
    expect(mapFileFor('https://sabi.test/assets/../../etc/passwd.js')).toBeNull();
    expect(mapFileFor('https://sabi.test/src/app.js')).toBeNull();
    expect(mapFileFor('/home/x/main.js')).toBeNull();
  });
});

describe('telemetry: POST /api/t', () => {
  beforeEach(() => { process.env.SABI_TELEMETRY_FILE = path.join(tmp(), 't.jsonl'); });
  const ok = body([{ t: Date.now(), name: 'page_view', props: { page: 'learn' } }]);
  it('answers 204 to good, bad, huge and empty requests alike', async () => {
    expect(await post(ok)).toEqual({ handled: true, status: 204 });
    expect(await post('{not json')).toEqual({ handled: true, status: 204 });
    expect(await post('x'.repeat(70 * 1024))).toEqual({ handled: true, status: 204 });
    expect(await post({ v: 1 })).toEqual({ handled: true, status: 204 });
    const c = call(ok, {}, 'GET');
    await telemetryRoutes(c.req, c.res, c.url); expect(c.res.status).toBe(204);
    expect(await telemetryRoutes(c.req, c.res, new URL('http://sabi.test/api/other'))).toBe(false);
    expect(__test.queue()).toHaveLength(1);
  });
  it('refuses a body over 64 KB even when it is valid JSON', async () => {
    const big = body([{ t: Date.now(), name: '$error', error: { type: 'Error', message: 'x', stack: 'y'.repeat(66 * 1024) } }]);
    await post(big);
    expect(__test.queue()).toHaveLength(0);
  });
  it('drops a browser request from another site, accepts same-site and no Origin (desktop main process)', async () => {
    await post(ok, { origin: 'https://evil.test' });
    await post(ok, { origin: 'null' });
    expect(__test.queue()).toHaveLength(0);
    await post(ok, { origin: 'http://sabi.test' });
    await post(body([{ t: Date.now(), name: 'app_ready', props: { ms: 900 } }], { app: 'desktop-main' }));
    expect(__test.queue().map((r: Rec) => r.name)).toEqual(['page_view', 'app_ready']);
  });
  it('limits each sender by anonymous id and by address, and records one rate_limited event', async () => {
    for (let i = 0; i < __test.RATE.idPerMin + 5; i++) await post(ok);
    const names = __test.queue().map((r: Rec) => r.name);
    expect(names.filter((n: string) => n === 'page_view')).toHaveLength(__test.RATE.idPerMin);
    expect(names.filter((n: string) => n === 'rate_limited')).toHaveLength(1);
    // another device on the same address still gets through, until the address limit
    await post(body([{ t: Date.now(), name: 'page_view', props: { page: 'learn' } }], { id: '11111111-2222-3333-4444-555555555555' }));
    expect(__test.queue().filter((r: Rec) => r.ctx?.id === '11111111-2222-3333-4444-555555555555')).toHaveLength(1);
  });
  it('adds the country from the host, the receive time, and never the address', async () => {
    await post(ok, { 'x-vercel-ip-country': 'NG', 'x-forwarded-for': '198.51.100.7', 'x-vercel-forwarded-for': '198.51.100.7' });
    const r = __test.queue()[0];
    expect(r.ctx.country).toBe('NG');
    expect(typeof r.received).toBe('number');
    expect(JSON.stringify(r)).not.toMatch(/198\.51\.100\.7|203\.0\.113\.9/);
  });
  it('SABI_TELEMETRY=off: answers 204 and keeps nothing, not even the server’s own events', async () => {
    process.env.SABI_TELEMETRY = 'off';
    expect(sinkKind()).toBe('off');
    expect(await post(ok)).toEqual({ handled: true, status: 204 });
    track('server_start', { node: '24', host: 'local', providers: 2, accounts: true });
    captureError(new Error('x'));
    expect(__test.queue()).toHaveLength(0);
  });
});

describe('telemetry: sinks', () => {
  it('PostHog: one POST to /batch/ with the key, no person profiles, $exception with frames, and no address anywhere', async () => {
    process.env.POSTHOG_KEY = 'test-key-not-real';
    process.env.POSTHOG_HOST = 'https://ph.example.test';
    const calls: { url: string; body: Rec }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: Rec) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(null, { status: 200 }); }));
    await post(body([
      { t: Date.now(), name: 'task_ended', props: { mode: 'do', result: 'error', app: 'LibreOffice Calc', reason: 'no_place' } },
      { t: Date.now(), name: '$error', props: { page: 'explore' }, error: { type: 'TypeError', message: 'x is undefined', stack: 'TypeError: x is undefined\n    at draw (https://sabi.test/assets/index-AbC.js:1:20)\n    at run (https://sabi.test/assets/index-AbC.js:1:90)', handled: false, source: 'window' } },
    ], { app: 'desktop-main', osVersion: 'PikaOS 4', arch: 'x64', electron: '45.5.0', packaged: true, desktop: 'GNOME', sessionType: 'wayland', scale: 0.8 }), { 'x-vercel-ip-country': 'NG', 'x-forwarded-for': '198.51.100.7' });
    // desktop-main may not send $error with props it does not have; the page allows page on $error
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://ph.example.test/batch/');
    const { api_key, batch } = calls[0].body;
    expect(api_key).toBe('test-key-not-real');
    expect(batch).toHaveLength(2);
    for (const e of batch) {
      expect(e.distinct_id).toBe(ID);
      expect(e.properties.$process_person_profile).toBe(false);
      expect(e.properties.$lib).toBe('sabi');
      expect(e.properties.$session_id).toBe('5f1a0000-aaaa-bbbb-cccc-000000000001');
      expect(e.properties).toMatchObject({ app: 'desktop-main', app_version: '0.2.3', build: 'e006515', os: 'linux', os_version: 'PikaOS 4', arch: 'x64', electron: '45.5.0', packaged: true, desktop_env: 'GNOME', session_type: 'wayland', scale: 0.8, country: 'NG' });
      expect(new Date(e.timestamp).toISOString()).toBe(e.timestamp);
    }
    // an event prop with the same name as a ctx field keeps both
    expect(batch[0]).toMatchObject({ event: 'task_ended', properties: { event_app: 'LibreOffice Calc', mode: 'do', result: 'error', reason: 'no_place' } });
    const ex = batch[1];
    expect(ex.event).toBe('$exception');
    expect(ex.properties).toMatchObject({ error_source: 'window', page: 'explore' });
    expect(ex.properties.$exception_list).toEqual([{
      type: 'TypeError', value: 'x is undefined', mechanism: { handled: false, synthetic: false, type: 'generic' },
      stacktrace: { type: 'raw', frames: [
        { platform: 'custom', lang: 'javascript', function: 'run', filename: 'https://sabi.test/assets/index-AbC.js', lineno: 1, colno: 90, in_app: true, resolved: false },
        { platform: 'custom', lang: 'javascript', function: 'draw', filename: 'https://sabi.test/assets/index-AbC.js', lineno: 1, colno: 20, in_app: true, resolved: false },
      ] },
    }]);
    const all = JSON.stringify(calls);
    expect(all).not.toMatch(/198\.51\.100\.7|203\.0\.113\.9|\$ip/);
    expect(batch[0].properties.$geoip_disable).toBe(true);
  });
  it('PostHog: retries a failed batch once, then gives up', async () => {
    process.env.POSTHOG_KEY = 'test-key-not-real';
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    track('http_error', { route: '/api/explore', status: 502 });
    await flush(); expect(fetchMock).toHaveBeenCalledTimes(1); expect(__test.queue()).toHaveLength(1);
    await flush(); expect(fetchMock).toHaveBeenCalledTimes(2); expect(__test.queue()).toHaveLength(0);
  });
  it('server events carry ctx.app "server", the version and a build; errors keep paths relative to the repo', async () => {
    process.env.POSTHOG_KEY = 'test-key-not-real';
    const calls: Rec[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: Rec) => { calls.push(JSON.parse(init.body)); return new Response(null, { status: 200 }); }));
    track('explore_plan', { ok: true, ms: 1200, provider: 'Groq', topic: 'never sent' });
    track('page_view', { page: 'x' }); // not a server event: dropped
    captureError(new Error('boom'), { source: 'route', props: { route: '/api/explore' } });
    await flush();
    const [plan, err] = calls[0].batch;
    expect(plan.distinct_id).toBe('server');
    expect(plan.properties).toMatchObject({ app: 'server', ok: true, ms: 1200, provider: 'Groq' });
    expect(plan.properties.topic).toBeUndefined();
    expect(plan.properties.app_version).toMatch(/^\d+\.\d+\.\d+/);
    expect(plan.properties.build).toMatch(/^([0-9a-f]{7}|dev)$/);
    expect(err.event).toBe('$exception');
    const frames = err.properties.$exception_list[0].stacktrace.frames;
    expect(frames.at(-1).filename).toBe('tests/telemetry.test.ts');
    expect(JSON.stringify(err)).not.toContain(os.homedir());
    expect(calls[0].batch).toHaveLength(2);
  });
  it('local file: one JSON line per event, rotated at the size limit with one old file kept', async () => {
    const file = path.join(tmp(), 'telemetry.jsonl');
    process.env.SABI_TELEMETRY_FILE = file;
    process.env.SABI_TELEMETRY_ROTATE_BYTES = '2000';
    expect(sinkKind()).toBe('file');
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 5; i++) track('http_error', { route: '/api/explore', status: 500 + i });
      await flush();
    }
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.existsSync(`${file}.2`)).toBe(false);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ name: 'http_error', ctx: { app: 'server' }, props: { route: '/api/explore' } });
    expect(fs.statSync(file).size).toBeLessThanOrEqual(2000);
  });
  it('the queue is bounded', () => {
    process.env.SABI_TELEMETRY_FILE = path.join(tmp(), 't.jsonl');
    for (let i = 0; i < 1100; i++) ingest(body([{ t: Date.now(), name: 'page_view', props: { page: 'learn' } }]));
    expect(__test.queue().length).toBeLessThanOrEqual(1000);
    expect(__test.dropped()).toBeGreaterThan(0);
  });
  it('postHogEvent is the same shape for a record without error', () => {
    const e = postHogEvent({ t: NOW, name: 'page_view', ctx: { app: 'web', id: ID }, props: { page: 'learn' } });
    expect(e).toEqual({ event: 'page_view', distinct_id: ID, timestamp: new Date(NOW).toISOString(), properties: { $lib: 'sabi', $process_person_profile: false, $geoip_disable: true, app: 'web', page: 'learn' } });
  });
});

describe('telemetry: people who said yes to reports', () => {
  const USER = { id: 'usr_4f9a2c7e1b', name: 'Tolu Ade', email: 'tolu@example.org' };
  const view = [{ t: NOW, name: 'page_view', props: { page: 'learn' } }];
  const withEnv = async (vars: Rec, fn: () => unknown) => {
    const old: Rec = {};
    for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
    try { return await fn(); } finally { for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
  };

  it('a yes gets a person profile with the system and the app, and nothing else', () => {
    const [r] = ingest(body(view, { consent: 'yes', os: 'linux', version: '0.2.3', lang: 'en-GB' }), { now: NOW, country: 'NG' });
    const e = postHogEvent(r);
    expect(e.distinct_id).toBe(ID);
    expect(e.properties.$process_person_profile).toBe(true);
    expect(e.properties.$set).toMatchObject({ signed_in: false, app: 'web', app_version: '0.2.3', os: 'linux', lang: 'en-GB', country: 'NG' });
    for (const k of Object.keys(e.properties.$set)) expect(['signed_in', 'app', 'app_version', 'os', 'os_version', 'browser', 'lang', 'country']).toContain(k);
    expect(e.properties.$set_once).toEqual({ first_app: 'web', first_version: '0.2.3' });
  });
  it('no answer yet, or anything but "yes": no person profile, whatever the client claims', () => {
    for (const consent of [undefined, 'unset', 'no', true, 'YES']) {
      const [r] = ingest(body(view, { consent, user: 'usr_someone_else', person: { email: 'x@y.z' } }), { now: NOW, user: USER });
      const e = postHogEvent(r);
      expect(e.properties.$process_person_profile).toBe(false);
      expect(e.distinct_id).toBe(ID);
      expect(JSON.stringify(e)).not.toMatch(/usr_|@/);
    }
  });
  it('who is signed in comes from the server, never from the client', () => {
    const [r] = ingest(body(view, { consent: 'yes', user: 'usr_someone_else', person: { email: 'x@y.z' } }), { now: NOW, user: null });
    const e = postHogEvent(r);
    expect(e.distinct_id).toBe(ID);
    expect(JSON.stringify(e)).not.toMatch(/usr_someone_else|x@y\.z/);
  });
  it('a signed-in person who said yes is their account, without name or email unless the owner asks for them', async () => {
    await withEnv({ SABI_TELEMETRY_IDENTITY: undefined }, () => {
      const [r] = ingest(body(view, { consent: 'yes' }), { now: NOW, user: USER });
      const e = postHogEvent(r);
      expect(e.distinct_id).toBe(USER.id);
      expect(e.properties.$set.signed_in).toBe(true);
      expect(JSON.stringify(e)).not.toMatch(/Tolu|example\.org/);
    });
    await withEnv({ SABI_TELEMETRY_IDENTITY: 'email' }, () => {
      const [r] = ingest(body(view, { consent: 'yes' }), { now: NOW, user: USER });
      expect(postHogEvent(r).properties.$set).toMatchObject({ signed_in: true, name: 'Tolu Ade', email: 'tolu@example.org' });
    });
  });
  it('linking joins the device to the account once there is an account, and is dropped when there is none', () => {
    const link = [{ t: NOW, name: 'account_linked' }];
    const [r] = ingest(body(link, { consent: 'yes' }), { now: NOW, user: USER });
    const e = postHogEvent(r);
    expect(e.event).toBe('$identify');
    expect(e.distinct_id).toBe(USER.id);
    expect(e.properties.$anon_distinct_id).toBe(ID);
    expect(ingest(body(link, { consent: 'yes' }), { now: NOW, user: null })).toEqual([]);
    expect(ingest(body(link), { now: NOW, user: USER })).toEqual([]);
  });
  it('the route asks who is signed in only for a yes with a sign-in cookie, and at most once in a while', async () => {
    await withEnv({ SABI_TELEMETRY_FILE: path.join(tmp(), 't.jsonl'), SABI_TELEMETRY: undefined }, async () => {
      __test.reset();
      let asked = 0;
      const userOf = async () => { asked++; return USER; };
      const post = async (b: Rec, cookie?: string) => {
        const text = JSON.stringify(b);
        const req: Rec = { method: 'POST', headers: { host: 'sabi.test', origin: 'http://sabi.test', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, socket: { remoteAddress: '10.0.0.9' },
          on(ev: string, fn: (c?: Buffer) => void) { if (ev === 'data') fn(Buffer.from(text)); if (ev === 'end') fn(); return this; }, [Symbol.asyncIterator]: async function* () { yield Buffer.from(text); } };
        const res: Rec = { writeHead() { return this; }, end() {}, setHeader() {} };
        await telemetryRoutes(req, res, new URL('http://x/api/t'), { userOf });
      };
      await post(body(view));                                   // no yes
      await post(body(view, { consent: 'yes' }));               // yes, but not signed in
      expect(asked).toBe(0);
      await post(body(view, { consent: 'yes' }), 'sabi_session=abc');
      await post(body(view, { consent: 'yes' }), 'sabi_session=abc');
      expect(asked).toBe(1);
      const users = __test.queue().map((r: Rec) => r.ctx.user);
      expect(users).toEqual([undefined, undefined, USER.id, USER.id]);
    });
  });
});

describe('telemetry: route patterns', () => {
  it('never keeps ids or queries', () => {
    expect(routePattern('/api/explore')).toBe('/api/explore');
    expect(routePattern('/api/audio/abc123def')).toBe('/api/audio/:rid');
    expect(routePattern('/api/account/sessions/Zx9_aB-1')).toBe('/api/account/sessions/:id');
    expect(routePattern('/api/account/link/approve')).toBe('/api/account/link/approve');
    expect(routePattern('/api/unknown/thing')).toBe('/api/other');
    expect(routePattern('/learn/something')).toBe('static');
  });
});

describe('telemetry report', () => {
  it('groups errors by type, message and top in-app frame, with counts, versions and systems', () => {
    const dir = tmp();
    const file = path.join(dir, 't.jsonl');
    const err = (t: number, version: string, osv: string, line: number) => ({ t, received: t, name: '$error', ctx: { app: 'desktop-main', version, build: 'abc1234', id: ID, os: 'linux', osVersion: osv },
      props: {}, error: { type: 'TypeError', message: `cannot read ${line}`, handled: false, source: 'main', frames: [
        { lang: 'javascript', function: 'require', filename: 'node:internal/x', lineno: 1, in_app: false, resolved: false },
        { lang: 'javascript', function: 'startEngine', filename: 'engine/run.js', lineno: 40, colno: 3, in_app: true, resolved: false },
      ] } });
    const lines = [
      err(NOW, '0.2.3', 'PikaOS 4', 7), err(NOW + 1000, '0.2.4', 'Ubuntu 24.04', 9),
      { ...err(NOW + 2000, '0.2.4', 'Ubuntu 24.04', 1), error: { type: 'RangeError', message: 'bad', handled: true, source: 'main', frames: [] } },
      { t: NOW, received: NOW, name: 'task_ended', ctx: { app: 'desktop-main', id: ID, os: 'linux' }, props: { mode: 'do', result: 'error', reason: 'no_place' } },
      { t: NOW, received: NOW, name: 'task_ended', ctx: { app: 'desktop-main', id: ID, os: 'linux' }, props: { mode: 'do', result: 'done' } },
    ];
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
    const s = summarise(readRecords([file, path.join(dir, 'missing.jsonl')]));
    expect(s.events).toBe(5);
    expect(s.errors).toHaveLength(2);
    expect(s.errors[0]).toMatchObject({ type: 'TypeError', count: 2, versions: ['desktop-main 0.2.3 (abc1234)', 'desktop-main 0.2.4 (abc1234)'], systems: ['linux PikaOS 4', 'linux Ubuntu 24.04'] });
    expect(s.errors[0].top).toBe('startEngine (engine/run.js:40:3)');
    expect(s.tasks).toEqual([{ mode: 'do', results: [['error', 1], ['done', 1]] }]);
    expect(s.taskFailures).toEqual([['do: error (no_place)', 1]]);
    const text = format(s);
    expect(text).toContain('TypeError: cannot read 7  × 2, not caught');
    expect(text).toContain('at startEngine (engine/run.js:40:3)');
    expect(sinceMs('24h')).toBe(86400e3);
    expect(summarise(readRecords([file]), { since: 1000, now: NOW + 2500 }).events).toBe(1);
  });
});
