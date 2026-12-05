// Usage and error reports (lib/telemetry.cjs, docs/reference/TELEMETRY.md): the context, the scrubbing, the
// catalogue, batching and the disk queue, the off switch, native helpers' tracebacks, and that the engine reports
// fixed codes and never the person's words.
//
// The real app was also run once on a hidden display against a stub server (desktop/tests/telemetry-drive.cjs
// says how); that run is not part of `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../lib/telemetry.cjs');
const { createEngine } = require('../lib/engine.cjs');
const { fakeDesktop, calcBrain, memSettings, memHistory } = require('./fakes.cjs');

const DESKTOP = path.resolve(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-telemetry-'));
const LINUX = { platform: 'linux', release: '7.3.1-pikaos', arch: 'x64', osRelease: 'NAME="PikaOS"\nVERSION="4 (Nest)"\nID=pikaos\nVERSION_ID="4"\nPRETTY_NAME="PikaOS 4"\n' };

/** A fetch that records every request; `answer(n)` decides the status (or throws for "no answer"). */
function fakeFetch(answer = () => 204) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), headers: opts.headers, bytes: Buffer.byteLength(opts.body) });
    const st = answer(calls.length);
    if (st instanceof Error) throw st;
    return { ok: st >= 200 && st < 300, status: st };
  };
  fn.calls = calls;
  return fn;
}
function make(opts = {}) {
  const fetch = opts.fetch || fakeFetch();
  const logs = [];
  const t = T.createTelemetry({
    server: 'http://127.0.0.1:9999', version: '0.2.2', build: 'abc1234', packaged: false, dir: null, enabled: true,
    fetch, os: LINUX, log: (m) => logs.push(m), env: { XDG_CURRENT_DESKTOP: 'GNOME', XDG_SESSION_TYPE: 'wayland' },
    display: () => ({ bounds: { x: 0, y: 0, width: 1607, height: 904 }, scaleFactor: 0.797 }), locale: () => 'en-GB',
    electron: '45.5.0', timers: false, home: '/home/ada', ...opts,
  });
  return { t, fetch, logs };
}
const allEvents = (fetch) => fetch.calls.flatMap((c) => c.body.events);

// ---------------------------------------------------------------- context
test('ctx: the system, the screen in real pixels, an anonymous id kept on disk, a new session each start', () => {
  const dir = tmp();
  const a = make({ dir }).t.ctx();
  assert.equal(a.app, 'desktop-main');
  assert.equal(a.version, '0.2.2');
  assert.equal(a.build, 'abc1234');
  assert.equal(a.os, 'linux');
  assert.equal(a.osVersion, 'PikaOS 4');
  assert.equal(a.arch, 'x64');
  assert.equal(a.electron, '45.5.0');
  assert.equal(a.packaged, false);
  assert.equal(a.desktop, 'GNOME');
  assert.equal(a.sessionType, 'wayland');
  assert.equal(a.screen, '1281x720');   // 1607x904 at scale 0.797 is the real 1280x720 screen (rounded)
  assert.equal(a.scale, 0.797);
  assert.equal(a.lang, 'en-GB');
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.equal(fs.readFileSync(path.join(dir, 'telemetry-id'), 'utf8'), a.id);
  const b = make({ dir }).t.ctx();
  assert.equal(b.id, a.id, 'the same device keeps its id');
  assert.notEqual(b.session, a.session, 'each start is a new session');
  assert.ok(!JSON.stringify(a).includes(os.hostname()), 'never the computer\'s name');
  for (const v of Object.values(a)) if (typeof v === 'string') assert.ok(v.length <= 64);
});

test('ctx: Windows gives its build; mac and the other fields stay short', () => {
  assert.equal(T.osVersionOf({ platform: 'win32', release: '10.0.22631' }), '10.0.22631');
  assert.equal(T.osVersionOf({ platform: 'linux', osRelease: 'NAME=Ubuntu\nVERSION_ID=24.04\n' }), 'Ubuntu 24.04');
  assert.equal(T.osVersionOf({ platform: 'linux', osRelease: '' }), 'Linux');
  const c = make({ os: { platform: 'win32', release: '10.0.22631', arch: 'x64' }, env: {} }).t.ctx();
  assert.equal(c.os, 'windows');
  assert.equal(c.osVersion, '10.0.22631');
  assert.equal(c.desktop, undefined);
});

test('build: the checkout\'s commit, read from .git without starting git', () => {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(repo, '.git', 'refs', 'heads', 'main'), 'e006515aaaabbbbccccddddeeeeffff0000111122\n');
  assert.equal(T.gitCommit(repo), 'e006515');
  fs.rmSync(path.join(repo, '.git', 'refs', 'heads', 'main'));
  fs.writeFileSync(path.join(repo, '.git', 'packed-refs'), '# pack-refs\n1234567aaaabbbbccccddddeeeeffff000011112 refs/heads/main\n');
  assert.equal(T.gitCommit(repo), '1234567');
  assert.equal(T.gitCommit(tmp()), null);
});

// ---------------------------------------------------------------- scrubbing
test('scrub: home paths, e-mails and tokens go; Sabi\'s own frames stay, relative to desktop/', () => {
  const s = T.makeScrubber({ roots: [DESKTOP], home: '/home/ada' });
  const msg = s.message('Could not read /home/ada/Documents/Budget 2026.xlsx for ada@example.com with key sk-abcdefghijklmnop1234 and GROQ_API_KEY=gsk_secret');
  assert.ok(!/Documents|Budget|ada@|abcdefghijklmnop|gsk_secret/.test(msg), msg);
  assert.match(msg, /<path>/);
  assert.match(msg, /<email>/);
  const stack = [
    'TypeError: Cannot read properties of undefined (reading \'rect\')',
    `    at fitApp (${DESKTOP}/lib/engine.cjs:123:4)`,
    `    at async loop (${DESKTOP}/lib/engine.cjs:1378:20)`,
    '    at /home/ada/Projects/secret-plan/tool.js:1:2',
    '    at Object.<anonymous> (/tmp/.mount_SabiXy12/resources/app.asar/main.cjs:650:5)',
    '    at /opt/Sabi/resources/app.asar.unpacked/lib/native.cjs:10:1',
    '    at node:internal/process/task_queues:105:5',
  ].join('\n');
  const out = s.stack(stack);
  assert.match(out, /at fitApp \(desktop\/lib\/engine\.cjs:123:4\)/);
  assert.match(out, /at async loop \(desktop\/lib\/engine\.cjs:1378:20\)/);
  assert.match(out, /at <path>:1:2/);
  assert.match(out, /\(desktop\/main\.cjs:650:5\)/);
  assert.match(out, /at desktop\/lib\/native\.cjs:10:1/);
  assert.match(out, /node:internal\/process\/task_queues:105:5/);
  assert.ok(!/ada|secret-plan|mount_Sabi/.test(out), out);
  // system folders are not a person's files: kept
  assert.equal(s.path('/usr/lib/python3/dist-packages/gi/__init__.py'), '/usr/lib/python3/dist-packages/gi/__init__.py');
  assert.equal(s.path('/home/ada/.local/lib/python3/x.py'), '<path>');
  assert.equal(s.path('C:\\Users\\Ada\\AppData\\Local\\Programs\\Sabi\\resources\\app.asar\\lib\\engine.cjs'), 'desktop/lib/engine.cjs');
  assert.equal(s.path('C:\\Users\\Ada\\Desktop\\notes.txt'), '<path>');
});

// ---------------------------------------------------------------- the catalogue
test('catalogue: unknown events and props are dropped (a task sentence passed by mistake never leaves)', async () => {
  const { t, fetch, logs } = make();
  assert.equal(t.track('made_up_event', { a: 1 }), false);
  t.track('task_started', { mode: 'auto', lesson: false, text: 'Open my bank and pay Bola 5000 naira' });
  t.track('task_ended', { mode: 'auto', result: 'error', reason: 'Sabi stopped: it did "type 5000"', steps: 3, app: 'LibreOffice Calc' });
  t.track('step_failed', { kind: 'click', reason: 'no_change', app: '/home/ada/secret.AppImage' });
  t.track('open_app', { ok: 'yes', ms: 12, how: 'window', kind: 'gtk' });
  t.track('native_helper_exit', { helper: 'reader', code: 1, signal: 'SIGSEGV', upMs: 10 });
  t.track('native_helper_exit', { helper: 'reader', signal: 'not a signal' });
  await t.flush();
  const evs = allEvents(fetch);
  assert.deepEqual(evs.map((e) => e.name), ['task_started', 'task_ended', 'step_failed', 'open_app', 'native_helper_exit', 'native_helper_exit']);
  assert.deepEqual(evs[0].props, { mode: 'auto', lesson: false });
  assert.deepEqual(evs[1].props, { mode: 'auto', result: 'error', steps: 3, app: 'LibreOffice Calc' }, 'a sentence is not a reason code');
  assert.deepEqual(evs[2].props, { kind: 'click', reason: 'no_change' }, 'an app "name" that is a path is dropped');
  assert.deepEqual(evs[3].props, { ms: 12, how: 'window', kind: 'gtk' });
  assert.deepEqual(evs[5].props, { helper: 'reader' });
  const body = JSON.stringify(fetch.calls);
  assert.ok(!/bank|Bola|5000|secret/.test(body), body);
  assert.ok(logs.some((l) => /made_up_event/.test(l)) && logs.some((l) => /"text"/.test(l)), 'told once in a checkout');
  const again = logs.length; t.track('task_started', { mode: 'auto', text: 'x' });
  assert.equal(logs.length, again, 'only once');
  // every catalogue row of the main process is here, with exactly the documented props
  const doc = fs.readFileSync(path.join(DESKTOP, '..', 'docs', 'reference', 'TELEMETRY.md'), 'utf8');
  const section = doc.split('### Desktop app, main process')[1].split('###')[0];
  for (const row of section.split('\n').filter((l) => /^\| `[a-z_]+` \|/.test(l))) {
    const name = /^\| `([a-z_]+)`/.exec(row)[1];
    // the prop names: the backticked words outside the brackets (inside are their values)
    const props = [...row.split('|')[2].replace(/\([^)]*\)/g, '').matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1]);
    assert.ok(T.CATALOGUE[name], `${name} is in the catalogue`);
    for (const p of props) assert.ok(p in T.CATALOGUE[name], `${name}.${p}`);
    assert.equal(Object.keys(T.CATALOGUE[name]).length, new Set(props).size, `${name}: same props as the doc`);
  }
});

// ---------------------------------------------------------------- batching, bounds, retry, disk
test('batching: a request at 20 events, to <server>/api/t, JSON, no Origin', async () => {
  const fetch = fakeFetch();
  const { t } = make({ fetch, timers: true });
  for (let i = 0; i < 20; i++) t.track('app_ready', { ms: i });
  await until(() => fetch.calls.length >= 1, 3000);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, 'http://127.0.0.1:9999/api/t');
  assert.equal(fetch.calls[0].body.v, 1);
  assert.equal(fetch.calls[0].body.events.length, 20);
  assert.equal(fetch.calls[0].headers['content-type'], 'application/json');
  assert.ok(!('origin' in fetch.calls[0].headers) && !('Origin' in fetch.calls[0].headers));
  t.stop();
});

test('bounds: at most 200 waiting (the oldest go), at most 50 events and 64 KB per request', async () => {
  const { t, fetch } = make();
  for (let i = 0; i < 250; i++) t.track('app_ready', { ms: i });
  await t.flush();
  const evs = allEvents(fetch);
  assert.equal(evs.length, 200);
  assert.equal(evs[0].props.ms, 50);
  assert.ok(fetch.calls.every((c) => c.body.events.length <= 50 && c.bytes <= 64 * 1024));
  // big stacks: split by size
  const f2 = fakeFetch();
  const { t: t2 } = make({ fetch: f2 });
  for (let i = 0; i < 12; i++) t2.error({ type: `E${i}`, message: `m${i}`, stack: `E${i}: m\n${'    at x (node:internal/a:1:1)\n'.repeat(330)}` });
  await t2.flush();
  assert.equal(allEvents(f2).length, 12);
  assert.ok(f2.calls.length >= 2 && f2.calls.every((c) => c.bytes <= 64 * 1024));
});

test('retry once; an unreachable server is silent and the events wait on disk (at most 50) for the next start', async () => {
  const ok2 = fakeFetch((n) => (n === 1 ? new Error('ECONNREFUSED') : 204));
  const { t: a } = make({ fetch: ok2 });
  a.track('app_ready', { ms: 1 });
  assert.equal(await a.flush(), true);
  assert.equal(ok2.calls.length, 2, 'one retry');

  const dir = tmp();
  const down = fakeFetch(() => new Error('ECONNREFUSED'));
  const { t: b } = make({ fetch: down, dir });
  const ctxB = b.ctx();
  for (let i = 0; i < 60; i++) b.track('app_ready', { ms: i });
  b.error(new TypeError('boom'), { source: 'main', handled: false });
  let threw = false;
  try { assert.equal(await b.flush(), false); } catch { threw = true; }
  assert.equal(threw, false, 'never throws');
  assert.equal(down.calls.length, 4, 'two requests (50 + 11 events), each tried twice');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'telemetry-queue.json'), 'utf8'));
  const savedEvents = saved.batches.flatMap((x) => x.events);
  assert.equal(savedEvents.length, 50);
  assert.equal(savedEvents.at(-1).name, '$error', 'the crash report is kept');
  // the next start sends them with the context they were made in
  const up = fakeFetch();
  const { t: c } = make({ fetch: up, dir });
  assert.equal(c.pending(), 50);
  await c.flush();
  assert.equal(allEvents(up).length, 50);
  assert.equal(up.calls[0].body.ctx.session, ctxB.session);
  assert.equal(fs.existsSync(path.join(dir, 'telemetry-queue.json')), false, 'sent: the file goes');
});

test('a server that refuses for good (4xx) is not asked again', async () => {
  const f = fakeFetch(() => 400);
  const { t } = make({ fetch: f });
  t.track('app_ready', { ms: 1 });
  assert.equal(await t.flush(), true);
  assert.equal(f.calls.length, 1);
  assert.equal(t.pending(), 0);
});

// ---------------------------------------------------------------- the off switch
test('off: nothing is queued or sent, and what waited (memory and disk) is deleted', async () => {
  const dir = tmp();
  const down = fakeFetch(() => new Error('down'));
  const { t } = make({ fetch: down, dir });
  t.error(new Error('kept on disk'));
  assert.ok(fs.existsSync(path.join(dir, 'telemetry-queue.json')));
  t.setEnabled(false);
  assert.equal(fs.existsSync(path.join(dir, 'telemetry-queue.json')), false);
  assert.equal(t.track('app_ready', { ms: 1 }), false);
  assert.equal(t.error(new Error('x')), false);
  assert.equal(t.pending(), 0);
  const calls = down.calls.length;
  await t.flush();
  assert.equal(down.calls.length, calls);
  // off from the start: no id file is even made
  const dir2 = tmp();
  const { t: off } = make({ dir: dir2, enabled: false });
  off.track('app_ready', { ms: 1 });
  assert.equal(fs.existsSync(path.join(dir2, 'telemetry-id')), false);
});

test('environment: SABI_TELEMETRY=off wins; dry runs, the self-test and --drive send only with =test', () => {
  assert.equal(T.allowedByEnv({ env: {} }), true);
  assert.equal(T.allowedByEnv({ env: { SABI_TELEMETRY: 'off' } }), false);
  assert.equal(T.allowedByEnv({ env: { SABI_DRY: '1' } }), false);
  assert.equal(T.allowedByEnv({ env: { SABI_SIM: '1' } }), false);
  assert.equal(T.allowedByEnv({ env: {}, selfTest: true }), false);
  assert.equal(T.allowedByEnv({ env: {}, drive: true }), false);
  assert.equal(T.allowedByEnv({ env: { SABI_DRY: '1', SABI_TELEMETRY: 'test' }, drive: true }), true);
  assert.equal(T.serverKind('https://sabi.oladapo.dev'), 'website');
  assert.equal(T.serverKind('http://127.0.0.1:8787'), 'local');
  assert.equal(T.serverKind('https://example.org'), 'other');
});

// ---------------------------------------------------------------- native helpers
const PY_STDERR = [
  '(linux_atspi.py:4242): dbind-WARNING **: 09:12:01.123: Couldn\'t connect to accessibility bus',
  'Traceback (most recent call last):',
  `  File "${DESKTOP}/native/linux_atspi.py", line 812, in <module>`,
  '    main()',
  `  File "${DESKTOP}/native/linux_atspi.py", line 790, in main`,
  '    out = handle(msg)',
  '          ^^^^^^^^^^^',
  `  File "${DESKTOP}/native/linux_atspi.py", line 455, in snapshot`,
  '    win = find_window(params["window"])',
  '  File "/usr/lib/python3/dist-packages/gi/overrides/Atspi.py", line 20, in get_child_at_index',
  '    return fn(*args)',
  'gi.repository.GLib.GError: atspi_error: The application no longer exists (0)',
  '',
].join('\n');

test('Python: the last traceback from a realistic stderr, paths relative to desktop/', () => {
  const tb = T.pythonTraceback(PY_STDERR);
  assert.equal(tb.type, 'PythonError');
  assert.equal(tb.message, 'gi.repository.GLib.GError: atspi_error: The application no longer exists (0)');
  assert.ok(tb.stack.startsWith('Traceback (most recent call last):'));
  assert.ok(!tb.stack.includes('dbind-WARNING'));
  const s = T.makeScrubber({ roots: [DESKTOP], home: os.homedir() }).stack(tb.stack);
  assert.match(s, /File "desktop\/native\/linux_atspi\.py", line 812, in <module>/);
  assert.match(s, /File "\/usr\/lib\/python3\/dist-packages\/gi\/overrides\/Atspi\.py", line 20/);
  assert.match(s, /^ {4}win = find_window\(params\["window"\]\)$/m, 'our own code lines stay');
  assert.ok(!s.includes(DESKTOP));
  // not complete yet (no exception line): nothing
  assert.equal(T.pythonTraceback('Traceback (most recent call last):\n  File "x.py", line 1, in <module>\n'), null);
  assert.equal(T.pythonTraceback('just a warning\n'), null);
  // chained: the earlier frames stay, the last exception line is the message
  const chained = 'Traceback (most recent call last):\n  File "a.py", line 1, in f\nKeyError: \'w\'\n\nDuring handling of the above exception, another exception occurred:\n\nTraceback (most recent call last):\n  File "a.py", line 3, in g\nValueError: bad\n';
  const c = T.pythonTraceback(chained);
  assert.equal(c.message, 'ValueError: bad');
  assert.match(c.stack, /KeyError/);
});

test('PowerShell: the error record from a helper\'s stderr', () => {
  const err = [
    'Exception calling "FindFirst" with "2" argument(s): "Operation is not valid due to the current state of the object."',
    'At C:\\Users\\Ada\\AppData\\Local\\Programs\\Sabi\\resources\\app.asar.unpacked\\native\\win_uia.ps1:214 char:9',
    '+         $el = $root.FindFirst($scope, $cond)',
    '+         ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~',
    '    + CategoryInfo          : NotSpecified: (:) [], MethodInvocationException',
    '    + FullyQualifiedErrorId : InvalidOperationException',
    '',
  ].join('\r\n');
  const e = T.powershellError(err);
  assert.equal(e.type, 'PowerShellError');
  assert.match(e.message, /^MethodInvocationException: Exception calling "FindFirst"/);
  const s = T.makeScrubber({ roots: [DESKTOP], home: 'C:\\Users\\Ada' }).stack(e.stack);
  assert.match(s, /At desktop\/native\/win_uia\.ps1:214 char:9/);
  assert.ok(!/Ada/.test(s), s);
  assert.equal(T.powershellError('WARNING: something\n'), null);
});

test('helper watch: a traceback becomes $error (native:reader), an exit by itself native_helper_exit, a stop nothing', async () => {
  const { t, fetch } = make({ timers: true });
  const w = t.helperWatch('reader');
  w.started();
  w.stderr(PY_STDERR.slice(0, 300));        // arrives in pieces
  w.stderr(PY_STDERR.slice(300));
  await until(() => t.pending() >= 1, 3000);
  w.exit(1, null, false);
  // a library abort with no traceback: its error line says why
  const w3 = t.helperWatch('reader');
  w3.started();
  w3.stderr('(process:247337): atspi-WARNING **: 23:58:15.473: Couldn\'t connect to accessibility bus\n\n(process:247337): atspi-ERROR **: 23:58:15.474: AT-SPI: Couldn\'t connect to accessibility bus. Is at-spi-bus-launcher running?\n');
  w3.exit(null, 'SIGABRT', false);
  const w2 = t.helperWatch('control');
  w2.started(); w2.exit(null, 'SIGTERM', true);   // Sabi stopped it: not reported
  await t.flush();
  t.stop();
  const evs = allEvents(fetch);
  const err = evs.find((e) => e.name === '$error');
  assert.equal(err.error.type, 'PythonError');
  assert.equal(err.error.source, 'native:reader');
  assert.equal(err.error.handled, false);
  assert.match(err.error.stack, /desktop\/native\/linux_atspi\.py", line 455, in snapshot/);
  assert.deepEqual(err.props, { helper: 'reader' });
  const glib = evs.find((e) => e.name === '$error' && e.error.type === 'NativeHelperError');
  assert.equal(glib.error.message, 'atspi-ERROR: AT-SPI: Couldn\'t connect to accessibility bus. Is at-spi-bus-launcher running?');
  const exits = evs.filter((e) => e.name === 'native_helper_exit');
  assert.equal(exits.length, 2);
  assert.equal(exits[1].props.signal, 'SIGABRT');
  assert.equal(exits[0].props.helper, 'reader');
  assert.equal(exits[0].props.code, 1);
  assert.equal(typeof exits[0].props.upMs, 'number');
});

test('the same error (type + first line) is sent once per 10 minutes', async () => {
  let clock = 1_000_000;
  const { t, fetch } = make({ now: () => clock });
  const boom = () => { try { JSON.parse('{'); } catch (e) { return e; } };
  assert.equal(t.error(boom()), true);
  assert.equal(t.error(boom()), false);
  assert.equal(t.error(new Error('another one')), true);
  clock += 10 * 60_000 + 1;
  assert.equal(t.error(boom()), true);
  await t.flush();
  assert.equal(allEvents(fetch).filter((e) => e.name === '$error').length, 3);
  const e = allEvents(fetch)[0].error;
  assert.equal(e.type, 'SyntaxError');
  assert.equal(e.source, 'main');
  assert.equal(e.handled, true);
  assert.match(e.stack, /desktop\/tests\/telemetry\.test\.cjs:\d+:\d+/);
});

// ---------------------------------------------------------------- the engine
function engineWith({ brain, settings = {}, telemetry }) {
  const desk = fakeDesktop();
  const st = memSettings(settings);
  const engine = createEngine({
    platform: 'linux', settings: st, history: memHistory(), control: desk.control, reader: desk.reader, brain, telemetry, version: '0.2.2',
    ring: { send() {}, show() {}, hide() {}, canShow: () => true }, emit() {},
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  return { engine, desk, st };
}
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out'); };
/** A telemetry that records calls, checked against the catalogue like the real one. */
function recorder() {
  const calls = [];
  return {
    calls,
    track(name, props) { assert.ok(T.CATALOGUE[name], `unknown event ${name}`); calls.push({ name, props }); return true; },
    error(err, opts) { calls.push({ name: '$error', err, opts }); return true; },
  };
}

test('engine: a task that works reports task_started, open_app and task_ended with counts, no words', async () => {
  const rec = recorder();
  const { engine } = engineWith({ brain: calcBrain(), telemetry: rec });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => rec.calls.find((c) => c.name === 'task_ended'));
  const by = (n) => rec.calls.filter((c) => c.name === n).map((c) => c.props);
  assert.deepEqual(by('task_started'), [{ mode: 'auto', lesson: false }]);
  assert.equal(by('open_app')[0].ok, true);
  assert.equal(by('open_app')[0].how, 'window');
  assert.equal(by('open_app')[0].kind, 'gtk');
  const end = by('task_ended')[0];
  assert.equal(end.result, 'done');
  assert.equal(end.steps, 7);
  assert.equal(end.failedSteps, 0);
  assert.equal(end.app, 'Calculator');
  assert.equal(end.realInput, true);
  assert.equal(end.reason, undefined);
  assert.equal(typeof end.plannerMs, 'number');
  assert.ok(!JSON.stringify(rec.calls).includes('12 times'));
  const st = engine.state();
  assert.equal(st.version, '0.2.2');
  assert.equal(st.settings.telemetry, true);
});

test('engine: step_failed and task_ended carry fixed codes, never the sentence the person sees', async () => {
  const rec = recorder();
  const brain = { calls: [], async step() { return { say: 'I press Enter to send my secret note.', action: { type: 'key', key: 'Enter' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  const { engine } = engineWith({ brain, settings: { realInput: 'no' }, telemetry: rec });
  await engine.call('task.start', { text: 'Open Calculator and type my PIN 4321', mode: 'auto' });
  await until(() => rec.calls.find((c) => c.name === 'task_ended'));
  const failed = rec.calls.filter((c) => c.name === 'step_failed').map((c) => c.props);
  assert.ok(failed.length >= 1);
  assert.deepEqual(failed[0], { kind: 'key', reason: 'not_allowed', app: 'Calculator' });
  const end = rec.calls.find((c) => c.name === 'task_ended').props;
  assert.equal(end.result, 'error');
  assert.ok(T.REASON_CODES.includes(end.reason), end.reason);
  assert.equal(end.reason, 'no_change');
  for (const c of rec.calls) for (const v of Object.values(c.props || {})) if (typeof v === 'string') assert.ok(!/PIN|4321|secret|Enter/.test(v), v);
  // the same run through the real reporter: what would be posted holds no words of the task or the step
  const fetch = fakeFetch();
  const { t } = make({ fetch });
  for (const c of rec.calls) if (c.name !== '$error') t.track(c.name, c.props);
  await t.flush();
  assert.ok(!/PIN|4321|secret note/.test(JSON.stringify(fetch.calls)));
});

test('engine: a bug is reported as $error with its stage and the code "unexpected"; a setting change sends its name', async () => {
  const rec = recorder();
  const brain = { async step() { return null.action; }, async locate() { return { box: null }; } };
  const { engine } = engineWith({ brain, telemetry: rec });
  await engine.call('task.start', { text: 'Open Calculator and add my salary', mode: 'auto' });
  await until(() => rec.calls.find((c) => c.name === 'task_ended'));
  const err = rec.calls.find((c) => c.name === '$error');
  assert.ok(err.err instanceof TypeError);
  assert.deepEqual(err.opts, { source: 'main', handled: true, component: 'plan' });
  assert.equal(rec.calls.find((c) => c.name === 'task_ended').props.reason, 'unexpected');
  await engine.call('settings.set', { voice: true, neverApps: ['bank app'] });
  const keys = rec.calls.filter((c) => c.name === 'setting_changed').map((c) => c.props.key);
  assert.deepEqual(keys, ['voice', 'neverApps']);
  assert.ok(!JSON.stringify(rec.calls).includes('bank app'));
});

test('engine: every reason the engine can report is a known code', () => {
  const src = fs.readFileSync(path.join(DESKTOP, 'lib', 'engine.cjs'), 'utf8');
  const used = new Set([...src.matchAll(/\bR\.([a-z_]+)/g)].map((m) => m[1]));
  assert.ok(used.size >= 15);
  for (const c of used) assert.ok(T.REASON_CODES.includes(c), c);
});
