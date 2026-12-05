// Usage and error reports from the desktop app's main process (docs/reference/TELEMETRY.md, `app: desktop-main`).
// Electron-free, so it is unit tested (desktop/tests/telemetry.test.cjs): main.cjs passes in what only Electron
// knows (the screen, the language) as functions.
//
// The promise: no content. Events are names from the catalogue below with only the props listed for them; values
// are booleans, numbers or words from fixed lists. The one free word is `app`, the display name of the app Sabi
// uses, from its desktop entry. Error messages and stacks go through the log's redaction (lib/logfile.cjs) plus a
// path pass: paths inside Sabi's own folder become `desktop/...` so frames stay useful, any other path under a home
// folder becomes `<path>`. Anonymous: a random id kept in <userData>/telemetry-id, a new session id each start.
//
// Transport: POST <server>/api/t, JSON { v: 1, ctx, events }, at most 50 events and 64 KB per request, batched
// (every 10 s, at 20 events, at quit), one retry, never throws, never waits in the caller. Events that could not be
// sent (the server did not answer) are kept on disk, at most 50, in <userData>/telemetry-queue.json and sent at the
// next start, so a crash report from a start that could not reach the server is not lost.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const nodeOs = require('node:os');
const { redact, PATTERNS } = require('./logfile.cjs');
const { toReal } = require('./units.cjs');

// ---------------------------------------------------------------- fixed lists
/**
 * Why a task or a step failed: FIXED codes, decided where the failure is decided (lib/engine.cjs). Never the
 * sentence the person sees. Keep this the one list: the engine reads its codes from here.
 */
const REASONS = Object.freeze({
  // a step
  no_place: 'Sabi does not know where the thing is on the screen',
  no_change: 'nothing changed after the step',
  not_allowed: 'no permission, real input off in settings, or the person said no to real input',
  not_found: 'the thing was not found (list, picture, or the app is not installed)',
  timeout: 'a helper or the launcher did not answer in time',
  refused_by_rule: 'a safety rule refused it (system bar, a second app, clicking in a lesson)',
  no_keyboard: 'the app did not have the keyboard, so keys were not sent',
  no_cursor: 'the cursor could not be put in the box, so nothing was typed',
  no_box: 'there was no text box to type into',
  action_failed: 'the control helper or the accessibility service answered with an error',
  not_supported: 'an action Sabi cannot do',
  launch_failed: 'the app could not be started',
  no_window: 'the app started but showed no window',
  never_list: 'the app is on the person\'s "never touch" list',
  // a whole task
  max_steps: 'the step limit was reached',
  no_permission: 'the computer or the person did not allow Sabi to see and act',
  needs_person: 'the planner needed the person to do or answer something Sabi may not ask',
  planner_error: 'the planner (server) answered with an error',
  server_unreachable: 'the Sabi server did not answer',
  out_of_credits: 'no classes left today',
  lesson_no_app: 'the lesson could not tell which app to teach',
  lesson_plan_failed: 'the lesson plan was empty or failed',
  other: 'a plain failure without a more precise code',
  unexpected: 'a bug: an error nobody expected (also sent as $error)',
});
const REASON_CODES = Object.keys(REASONS);
const MODES = ['auto', 'step', 'show', 'teach'];
const STEP_KINDS = ['open', 'click', 'type', 'key', 'scroll', 'wait', 'look', 'ask', 'done', 'explain', 'do'];
const STAGES = ['open', 'plan', 'act', 'judge', 'lesson', 'map', 'pick', 'preload'];
const RESULTS = ['done', 'stopped', 'error'];
/** The helper settings whose NAME may be reported (never their values). */
const SETTING_KEYS = ['mode', 'speed', 'theme', 'askWords', 'neverApps', 'stopKey', 'pointer', 'voice', 'onTop', 'startAs', 'useVision', 'realInput', 'hideOnTask', 'windowOnly', 'fitApp', 'server', 'telemetry'];
const SOURCES = ['main', 'main-promise', 'renderer-gone', 'child-gone', 'native:reader', 'native:control', 'window'];

const bool = 'bool', num = 'num', NAME = 'name';
/** docs/reference/TELEMETRY.md, "Desktop app, main process": event -> { prop: type | allowed values }. */
const CATALOGUE = Object.freeze({
  app_start: { startAs: ['app', 'bar'], firstRun: bool, serverKind: ['website', 'local', 'other'] },
  app_ready: { ms: num },
  server_unreachable: { why: ['no_answer', 'status', 'not_sabi'], tries: num },
  perm_result: { kind: ['see', 'control', 'point'], status: ['ok', 'refused', 'unavailable', 'timeout'], ms: num },
  task_started: { mode: MODES, lesson: bool },
  task_ended: { mode: MODES, result: RESULTS, steps: num, failedSteps: num, ms: num, app: NAME, pictures: num, plannerMs: num, realInput: bool, reason: REASON_CODES },
  step_failed: { kind: STEP_KINDS, reason: REASON_CODES, app: NAME },
  open_app: { ok: bool, ms: num, how: ['window', 'process', 'already_open'], kind: ['gtk', 'qt', 'electron', 'firefox', 'flatpak', 'other'] },
  fit_app: { ok: bool, how: ['already', 'button', 'super_up', 'none'], ms: num },
  screen_map: { reason: ['blind_band', 'empty_list', 'asked'], ms: num, words: num, boxes: num, ocrMs: num, visionMs: num },
  lesson_started: { app: NAME, parts: num, practice: num, mapUsed: bool, rings: bool },
  lesson_ended: { result: RESULTS, reached: num, of: num, picks: num, questions: num, seen: num, ms: num },
  native_helper_exit: { helper: ['reader', 'control'], code: num, signal: /^SIG[A-Z0-9]{2,10}$/, upMs: num },
  setting_changed: { key: SETTING_KEYS },
  $error: { helper: ['reader', 'control'] },
});

const LIMITS = { batch: 20, max: 200, disk: 50, perRequest: 50, bytes: 64 * 1024, everyMs: 10_000, retryMs: 1000, backoffMs: 60_000, sameErrorMs: 10 * 60_000, message: 500, stack: 12_000, ctx: 64, prop: 120 };

// ---------------------------------------------------------------- scrubbing
const DESKTOP = path.resolve(__dirname, '..');           // the app's own folder (a checkout's desktop/, or the packaged app)
const CODE_FILE = /^(?:(?:lib|native|tests|scripts|sim|node_modules|build|vendor)\/|[\w.-]+\.(?:cjs|mjs|js|py|ps1|html)(?::|$))/;
// inside an installed app: everything after these is Sabi's own code
const PACKAGED = /[\\/](?:resources[\\/]app\.asar\.unpacked|resources[\\/]app\.asar|resources[\\/]app)[\\/]/i;
// system folders hold no person's files: kept so frames from Python, Node and Electron stay readable
const SYSTEM = /^(?:\/usr\/|\/lib\/|\/lib64\/|\/opt\/|\/snap\/|\/nix\/store\/|\/app\/|\/System\/|\/Library\/|[A-Za-z]:\\(?:Windows|Program Files(?: \(x86\))?)\\)/i;
const HOME_PATH = /^(?:~|\/home\/|\/Users\/|\/root\b|\/var\/home\/|[A-Za-z]:\\Users\\)/i;

function makeScrubber({ roots = [DESKTOP], home = safeHome() } = {}) {
  const rootList = [...new Set(roots.filter(Boolean).map((r) => r.replace(/[\\/]+$/, '')))];
  /** One path (maybe with :line:col). Sabi's own -> desktop/...; system -> as is; anything else -> <path>. */
  function scrubPath(p) {
    const s = String(p);
    if (/^(?:node:|electron\/|internal\/|<anonymous>|native |sabi:\/\/app\/)/.test(s)) return s;
    if (/^https?:\/\//i.test(s)) { try { return new URL(s.replace(/:\d+:\d+$/, '')).origin + (s.match(/:\d+:\d+$/)?.[0] || ''); } catch { return '<path>'; } }
    const file = s.replace(/^file:\/\//, '');
    for (const root of rootList) {
      if (file === root) return 'desktop';
      if (file.startsWith(`${root}/`) || file.startsWith(`${root}\\`)) return `desktop/${file.slice(root.length + 1).replace(/\\/g, '/')}`;
    }
    const pk = PACKAGED.exec(file);
    if (pk) return `desktop/${file.slice(pk.index + pk[0].length).replace(/\\/g, '/')}`;
    // a checkout somewhere else (an older report, another folder name): from the last /desktop/ on, only for code
    const i = file.replace(/\\/g, '/').lastIndexOf('/desktop/');
    if (i >= 0) { const rest = file.replace(/\\/g, '/').slice(i + 9); if (CODE_FILE.test(rest)) return `desktop/${rest}`; }
    if (SYSTEM.test(file) && !(home && file.startsWith(home))) return file;
    return '<path>';
  }
  const PATH_TOKEN = /(?<=^|[\s"'(=[,])(?:file:\/\/)?(?:[A-Za-z]:\\|~\/|\/)[^\s"'()<>,\]]*/g;
  const pathsIn = (line) => String(line).replace(PATH_TOKEN, (m) => (/^\/[a-z]{1,12}$/i.test(m) || /^\/\d/.test(m) ? m : scrubPath(m)));
  /** Words that may hold content (a message, an exception line): the log's redaction, with Sabi's own paths kept. */
  function message(s) {
    const kept = [];
    const held = String(s ?? '').replace(PATH_TOKEN, (m) => {
      if (/^\/[a-z]{1,12}$/i.test(m) || /^\/\d/.test(m)) return m;
      const out = scrubPath(m);
      if (out === '<path>') return out;
      kept.push(out); return `\uE000${kept.length - 1}\uE001`;
    });
    return redact(held).replace(/\uE000(\d+)\uE001/g, (_, i) => kept[Number(i)]);
  }
  /** Our own code (a stack frame's function, a line of a Python traceback): only secrets, emails and paths go. */
  function code(s) {
    let out = pathsIn(String(s ?? ''));
    out = out.replace(PATTERNS.ENV_LINE, (m) => `${m.split(/[=:]/)[0]}=<secret>`).replace(PATTERNS.SECRET, '<secret>').replace(PATTERNS.EMAIL, '<email>');
    return out.replace(PATTERNS.LONG_QUOTE, '$1…$3');
  }
  /** A whole stack: JavaScript frames, Python frames and code lines, PowerShell "At" lines; the rest is a message. */
  function stack(s) {
    const lines = String(s ?? '').split(/\r?\n/);
    let inTrace = false;
    return lines.map((line) => {
      let m;
      if ((m = /^(\s*at (?:async )?)(.*?) \((.*)\)\s*$/.exec(line))) return `${m[1]}${code(m[2])} (${scrubFrame(m[3])})`;
      if ((m = /^(\s*at (?:async )?)(\S+:\d+:\d+)\s*$/.exec(line))) return `${m[1]}${scrubFrame(m[2])}`;
      if (/^Traceback \(most recent call last\):/.test(line)) { inTrace = true; return line; }
      if ((m = /^(\s*File ")(.*?)(", line \d+.*)$/.exec(line))) return `${m[1]}${scrubPath(m[2])}${code(m[3])}`;
      if ((m = /^(At )(.+?)(:\d+ char:\d+)\s*$/.exec(line))) return `${m[1]}${scrubPath(m[2])}${m[3]}`;
      if (inTrace && /^\s+\S/.test(line)) return code(line);            // the source line under a Python frame
      if (/^\s*\+ /.test(line)) return code(line);                     // PowerShell: the code and its error record
      if (line && !/^\s/.test(line)) inTrace = false;
      return message(line);
    }).join('\n');
  }
  const scrubFrame = (f) => { const m = /^(.*?)((?::\d+){1,2})$/.exec(f); return m ? `${scrubPath(m[1])}${m[2]}` : scrubPath(f); };
  return { path: scrubPath, message, stack, code };
}
function safeHome() { try { return nodeOs.homedir(); } catch { return ''; } }

// ---------------------------------------------------------------- native helpers' errors
/** The last Python traceback in a helper's stderr: { type: 'PythonError', message, stack } or null. */
function pythonTraceback(text) {
  const lines = String(text || '').split(/\r?\n/);
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^Traceback \(most recent call last\):\s*$/.test(lines[i])) { start = i; break; }
  if (start < 0) return null;
  // chained exceptions: the frames of the earlier ones stay in the stack ("During handling of ..." is not indented)
  let first = start;
  for (let i = start - 1; i >= 0; i--) {
    if (/^Traceback \(most recent call last\):\s*$/.test(lines[i])) { first = i; continue; }
    if (/^(During handling of the above exception|The above exception was the direct cause)/.test(lines[i]) || /^\s/.test(lines[i]) || /^\w[\w.]*(Error|Exception|Interrupt|Exit)\b/.test(lines[i]) || !lines[i].trim()) continue;
    break;
  }
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || /^\s/.test(l)) continue;
    // the exception line: "ValueError: bad thing", "gi.repository.GLib.GError: ...", "KeyboardInterrupt"
    return { type: 'PythonError', message: l.trim(), stack: lines.slice(first, i + 1).join('\n') };
  }
  return null;   // the traceback is not complete yet
}
/** A PowerShell error record in a helper's stderr: { type: 'PowerShellError', message, stack } or null. */
function powershellError(text) {
  const lines = String(text || '').split(/\r?\n/);
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*\+ FullyQualifiedErrorId\s*:/.test(lines[i])) { end = i; break; }
  if (end < 0) return null;
  let start = end;
  while (start > 0 && lines[start - 1].trim() && !/^\s*\+ FullyQualifiedErrorId\s*:/.test(lines[start - 1])) start--;
  const block = lines.slice(start, end + 1);
  // "C:\...\win_uia.ps1 : message" (Write-Error) or "Exception calling ... : message" then "At C:\...:12 char:5"
  const head = block[0].replace(/^.*?\.ps1\s*:\s*/, '').trim();
  const cat = block.find((l) => /^\s*\+ CategoryInfo\s*:/.test(l));
  const cls = cat && /\]\s*,\s*([\w.]+)\s*$/.exec(cat)?.[1];
  return { type: 'PowerShellError', message: cls ? `${cls}: ${head}` : head, stack: block.join('\n') };
}

// ---------------------------------------------------------------- the context
function osName(platform) { return platform === 'linux' ? 'linux' : platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'other'; }
/** "PikaOS 4", "Ubuntu 24.04", Windows "10.0.22631": the system and its version, never the computer's name. */
function osVersionOf({ platform, release = '', osRelease = '' }) {
  if (platform === 'linux') {
    const get = (k) => (new RegExp(`^${k}=(?:"([^"]*)"|'([^']*)'|(.*))$`, 'm').exec(osRelease) || []).slice(1).find((v) => v != null);
    const n = get('NAME'), v = get('VERSION_ID');
    return [n, v].filter(Boolean).join(' ').slice(0, 64) || 'Linux';
  }
  return String(release || '').slice(0, 64);
}
/** The git commit of a checkout (7 characters), read from .git without starting git; null when there is none. */
function gitCommit(repo) {
  try {
    let dir = path.join(repo, '.git');
    if (fs.statSync(dir).isFile()) dir = path.resolve(repo, /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dir, 'utf8'))[1].trim()); // a worktree
    const head = fs.readFileSync(path.join(dir, 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head.slice(0, 7);
    const ref = /^ref:\s*(.+)$/.exec(head)?.[1];
    if (!ref) return null;
    const common = fs.existsSync(path.join(dir, 'commondir')) ? path.resolve(dir, fs.readFileSync(path.join(dir, 'commondir'), 'utf8').trim()) : dir;
    for (const d of [dir, common]) { try { return fs.readFileSync(path.join(d, ref), 'utf8').trim().slice(0, 7); } catch { /* packed */ } }
    const packed = fs.readFileSync(path.join(common, 'packed-refs'), 'utf8');
    return new RegExp(`^([0-9a-f]{40}) ${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').exec(packed)?.[1].slice(0, 7) || null;
  } catch { return null; }
}
/** The anonymous device id: a uuid made once and kept in <dir>/telemetry-id. */
function deviceId(dir, fsImpl = fs) {
  const file = dir ? path.join(dir, 'telemetry-id') : null;
  try { const v = fsImpl.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f-]{36}$/.test(v)) return { id: v, made: false }; } catch { /* first time */ }
  const id = crypto.randomUUID();
  try { if (file) { fsImpl.mkdirSync(dir, { recursive: true }); fsImpl.writeFileSync(file, id); } } catch { /* in memory for this start */ }
  return { id, made: true };
}
/**
 * Whether reports may be sent at all, from the environment: SABI_TELEMETRY=off -> never; dry runs, the self-test
 * and --drive scripts -> only with SABI_TELEMETRY=test (then to the configured server, a stub in tests).
 */
function allowedByEnv({ env = process.env, selfTest = false, drive = false } = {}) {
  const v = String(env.SABI_TELEMETRY || '').toLowerCase();
  if (v === 'off' || v === '0' || v === 'false') return false;
  if (v === 'test') return true;
  return !(env.SABI_DRY === '1' || env.SABI_SIM === '1' || selfTest || drive);
}
/** The kind of Sabi server: the website, one on this computer, or another one. */
function serverKind(url) {
  try {
    const u = new URL(url);
    if (['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname)) return 'local';
    if (/(^|\.)sabi\.oladapo\.dev$/.test(u.hostname)) return 'website';
    return 'other';
  } catch { return 'other'; }
}
/** The toolkit family of an app from its desktop entry (a guess from its id and program; `other` when unsure). */
function appKind(app) {
  const id = String(app?.id || '').toLowerCase(), exe = String(app?.exec || '').toLowerCase().replace(/\.exe$/, '');
  if (exe === 'flatpak' || /flatpak/.test(String(app?.cmd || ''))) return 'flatpak';
  if (/^(firefox|firefox-esr|zen|zen-browser|librewolf|floorp|waterfox|icecat|thunderbird)$/.test(exe) || /firefox|mozilla/.test(id)) return 'firefox';
  if (/^(code|codium|code-oss|slack|discord|obsidian|signal-desktop|element-desktop|teams-for-linux|1password|bitwarden|electron\d*)$/.test(exe)) return 'electron';
  if (/^org\.kde\./.test(id) || /^(k[a-z]+|dolphin|okular|konsole|kate|gwenview|spectacle|vlc|qbittorrent|telegram-desktop|qterminal|lxqt-.*)$/.test(exe)) return 'qt';
  if (/^org\.gnome\./.test(id) || /^(gnome-.*|gedit|nautilus|evince|ptyxis|mousepad|thunar|xed|pluma|caja|nemo|gimp|inkscape|evolution|totem|eog|loupe|papers)$/.test(exe)) return 'gtk';
  return 'other';
}

// ---------------------------------------------------------------- the reporter
/**
 * createTelemetry({ server, version, build, packaged, dir, enabled, fetch, os, log, ... }) ->
 *   { track(name, props), error(err, { source, component, handled, props }), flush(), setEnabled(bool),
 *     setServer(url), ctx(), helperWatch(helper), pending(), stop() }
 * `os`: { platform, release, arch, osRelease } (tests); `display()`: Electron's primary display; `locale()`.
 */
function createTelemetry({
  server, version = '0.0.0', build = null, packaged = false, dir = null, enabled = true, fetch: fetchFn = globalThis.fetch,
  os = null, log = () => {}, env = process.env, display = null, locale = null, electron = process.versions?.electron || null,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, roots = [DESKTOP], home = safeHome(), fsImpl = fs, timers = true,
} = {}) {
  const scrub = makeScrubber({ roots, home });
  const queueFile = dir ? path.join(dir, 'telemetry-queue.json') : null;
  const sys = os || { platform: process.platform, release: nodeOs.release(), arch: process.arch, osRelease: readOsRelease(fsImpl) };
  let base = String(server || '').replace(/\/+$/, '');
  let on = !!enabled;
  let ident = null;                 // made on first use, only when reports are on
  const session = crypto.randomUUID();
  let queue = [];                   // events of this start, not sent yet
  let stored = [];                  // [{ ctx, events }] from earlier starts or failed sends
  let flushing = null, again = false, backoffUntil = 0, timer = null, soon = null;
  const warned = new Set();
  const lastError = new Map();      // same error (type + first line) -> when it was last queued
  const dev = (msg) => { if (!packaged && !warned.has(msg)) { warned.add(msg); log(`telemetry: ${msg}`); } };

  function ctx() {
    if (!ident) ident = deviceId(dir, fsImpl).id;
    const c = {
      app: 'desktop-main', version, build: build || version, id: ident, session,
      os: osName(sys.platform), osVersion: osVersionOf(sys), arch: sys.arch, electron, packaged: !!packaged,
    };
    if (sys.platform === 'linux') { if (env.XDG_CURRENT_DESKTOP) c.desktop = env.XDG_CURRENT_DESKTOP; if (env.XDG_SESSION_TYPE) c.sessionType = env.XDG_SESSION_TYPE; }
    try { const d = display?.(); if (d?.bounds) { const r = toReal(d); c.screen = `${r.bounds.width}x${r.bounds.height}`; c.scale = Math.round((d.scaleFactor || 1) * 1000) / 1000; } } catch { /* no screen yet */ }
    try { const l = locale?.(); if (l) c.lang = l; } catch { /* none */ }
    for (const [k, v] of Object.entries(c)) { if (v == null || v === '') delete c[k]; else if (typeof v === 'string') c[k] = v.slice(0, LIMITS.ctx); }
    return c;
  }

  /** Only the catalogue's props for this event, with values of the right kind. */
  function cleanProps(name, props) {
    const spec = CATALOGUE[name];
    const out = {};
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null) continue;
      const t = spec[k];
      if (!t) { dev(`prop "${k}" is not in the catalogue for ${name}: dropped`); continue; }
      if (t === bool) { if (typeof v === 'boolean') out[k] = v; else dev(`${name}.${k} must be true or false`); }
      else if (t === num) { if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000; else dev(`${name}.${k} must be a number`); }
      // an app's display name is short; a sentence or a file name is never sent as one (the server checks the same)
      else if (t === NAME) { const s = scrub.message(String(v)).replace(/\s+/g, ' ').trim(); if (s && s.length <= 48 && s.split(' ').length <= 5 && !/\.[A-Za-z0-9]{2,5}(?:\s|$)/.test(s) && !/<(path|file|email|secret)>/.test(s)) out[k] = s; }
      else if (Array.isArray(t)) { if (t.includes(v)) out[k] = v; else dev(`${name}.${k}: "${String(v).slice(0, 30)}" is not one of its values`); }
      else if (t instanceof RegExp) { if (typeof v === 'string' && t.test(v)) out[k] = v; }
    }
    return out;
  }
  function push(ev) {
    queue.push(ev);
    if (queue.length > LIMITS.max) queue.splice(0, queue.length - LIMITS.max);   // the oldest go first
    if (queue.length >= LIMITS.batch) flushSoon(0);
  }
  function track(name, props = {}) {
    try {
      if (!on) return false;
      if (!CATALOGUE[name] || name === '$error') { dev(`event "${name}" is not in the catalogue: dropped`); return false; }
      push({ t: now(), name, props: cleanProps(name, props) });
      return true;
    } catch (e) { log('telemetry: track failed', e.message); return false; }
  }
  /** An error with its stack. `err`: an Error, or { type, message, stack }. Same error at most once per 10 min. */
  function error(err, { source = 'main', component = null, handled = true, props = {} } = {}) {
    try {
      if (!on) return false;
      const type = String(err?.type || err?.name || err?.constructor?.name || 'Error').replace(/[^\w.$-]/g, '').slice(0, 60) || 'Error';
      const message = scrub.message(String(err?.message ?? err ?? '')).slice(0, LIMITS.message);
      const key = `${type}|${message.split('\n')[0]}`;
      const at = lastError.get(key);
      if (at != null && now() - at < LIMITS.sameErrorMs) return false;
      lastError.set(key, now());
      const e = { type, message, handled: !!handled, source: SOURCES.includes(source) ? source : 'main' };
      if (err?.stack) e.stack = scrub.stack(err.stack).slice(0, LIMITS.stack);
      if (component && STAGES.includes(component)) e.component = component;
      push({ t: now(), name: '$error', props: cleanProps('$error', props), error: e });
      persist();          // a crash may end the process before the next send: it is on disk now
      flushSoon(500);
      return true;
    } catch (x) { log('telemetry: error report failed', x.message); return false; }
  }

  // ------------------------------------------------ sending
  function readStored() {
    if (!queueFile) return [];
    try {
      const raw = JSON.parse(fsImpl.readFileSync(queueFile, 'utf8'));
      return (Array.isArray(raw?.batches) ? raw.batches : []).filter((b) => b && b.ctx && Array.isArray(b.events) && b.events.length);
    } catch { return []; }
  }
  /** The last 50 unsent events on disk (with the context they were made in), or no file at all. */
  function persist() {
    if (!queueFile) return;
    try {
      let batches = [...stored, ...(queue.length ? [{ ctx: ctx(), events: queue.slice() }] : [])];
      let n = batches.reduce((a, b) => a + b.events.length, 0);
      while (n > LIMITS.disk && batches.length) {
        const drop = Math.min(n - LIMITS.disk, batches[0].events.length);
        batches[0] = { ...batches[0], events: batches[0].events.slice(drop) };
        n -= drop;
        if (!batches[0].events.length) batches = batches.slice(1);
      }
      if (!batches.length) { try { fsImpl.unlinkSync(queueFile); } catch { /* none */ } return; }
      fsImpl.mkdirSync(dir, { recursive: true });
      fsImpl.writeFileSync(queueFile, JSON.stringify({ v: 1, batches }));
    } catch { /* reports never break the app */ }
  }
  /** Requests of at most 50 events and 64 KB. An event too big alone loses its stack's tail, then is dropped. */
  function chunks(c, events) {
    const out = [];
    let cur = [];
    const size = (evs) => Buffer.byteLength(JSON.stringify({ v: 1, ctx: c, events: evs }));
    for (let ev of events) {
      if (size([ev]) > LIMITS.bytes && ev.error?.stack) ev = { ...ev, error: { ...ev.error, stack: ev.error.stack.slice(0, 4000) } };
      if (size([ev]) > LIMITS.bytes) continue;
      if (cur.length && (cur.length >= LIMITS.perRequest || size([...cur, ev]) > LIMITS.bytes)) { out.push(cur); cur = []; }
      cur.push(ev);
    }
    if (cur.length) out.push(cur);
    return out;
  }
  async function post(c, events, deadline) {
    if (!base || typeof fetchFn !== 'function') return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = deadline ? deadline - now() : 8000;
      if (left <= 50) return false;
      const ac = new AbortController();
      const t = setTimer(() => ac.abort(), Math.min(8000, left));
      try {
        const res = await fetchFn(`${base}/api/t`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: 1, ctx: c, events }), signal: ac.signal });
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) return true; // refused for good: never sent again
      } catch { /* no answer */ } finally { clearTimer(t); }
      if (attempt === 0) await new Promise((r) => setTimer(r, deadline ? Math.min(LIMITS.retryMs, Math.max(0, deadline - now() - 100)) : LIMITS.retryMs));
    }
    return false;
  }
  /** Sends what is waiting. Never throws. `timeoutMs`: a hard deadline (at quit). Resolves true when all went. */
  function flush({ timeoutMs = 0 } = {}) {
    if (!on) return Promise.resolve(true);
    if (flushing) { again = true; return flushing; }
    flushing = (async () => {
      const deadline = timeoutMs ? now() + timeoutMs : 0;
      const batches = [...stored, ...(queue.length ? [{ ctx: ctx(), events: queue.splice(0) }] : [])];
      stored = [];
      const failed = [];
      for (const b of batches) {
        for (const evs of chunks(b.ctx, b.events)) {
          if (!on) return true;
          const ok = await post(b.ctx, evs, deadline);
          if (!ok) failed.push({ ctx: b.ctx, events: evs });
        }
      }
      if (!on) return true;
      stored = [...failed, ...stored];
      if (failed.length) backoffUntil = now() + LIMITS.backoffMs;
      persist();
      return !failed.length;
    })().catch(() => false).finally(() => { flushing = null; if (again && on) { again = false; flushSoon(0); } });
    return flushing;
  }
  function flushSoon(ms) {
    if (!on || !timers || soon) return;
    soon = setTimer(() => { soon = null; if (now() >= backoffUntil || queue.some((e) => e.name === '$error')) flush(); }, ms);
    soon?.unref?.();
  }
  function startTimer() {
    if (!timers || timer) return;
    const tick = () => { timer = setTimer(tick, LIMITS.everyMs); timer?.unref?.(); if ((queue.length || stored.length) && now() >= backoffUntil) flush(); };
    timer = setTimer(tick, LIMITS.everyMs); timer?.unref?.();
  }
  function stop() { if (timer) clearTimer(timer); if (soon) clearTimer(soon); timer = soon = null; }
  function setEnabled(v) {
    if (v && !on) { on = true; stored = readStored(); startTimer(); if (stored.length) flushSoon(3000); }
    else if (!v && on) {
      // off means nothing more leaves this device: the queue and the file go too
      on = false; queue = []; stored = []; stop();
      if (queueFile) { try { fsImpl.unlinkSync(queueFile); } catch { /* none */ } }
    }
    return on;
  }
  function setServer(url) { base = String(url || '').replace(/\/+$/, ''); backoffUntil = 0; }

  /**
   * Watches one native helper's stderr and exit (lib/native.cjs, lib/control.cjs). A Python traceback or a
   * PowerShell error record becomes a $error; a helper that stopped by itself sends native_helper_exit.
   */
  function helperWatch(helper) {
    let buf = '', t0 = now(), check = null;
    const source = `native:${helper}`;
    function scan() {
      check = null;
      const found = pythonTraceback(buf) || powershellError(buf);
      if (!found) return;
      buf = '';   // reported: the next error starts a new search
      error(found, { source, handled: false, props: { helper } });
    }
    return {
      started() { buf = ''; t0 = now(); },
      stderr(chunk) {
        buf = (buf + String(chunk)).slice(-16_000);
        if (check) clearTimer(check);
        // a traceback arrives in pieces: read it when stderr has been quiet for a moment
        check = setTimer(scan, 250); check?.unref?.();
      },
      exit(code, signal, expected = false) {
        if (check) { clearTimer(check); scan(); }
        if (expected) return;
        // no traceback, but a library aborted it (GLib "atspi-ERROR **: ..."): that line says why
        const glib = [...buf.matchAll(/^(?:\([^)]*\): )?([\w-]+-(?:ERROR|CRITICAL)) \*\*: (?:[\d:.]+: )?(.+)$/gm)].pop();
        if (glib) error({ type: 'NativeHelperError', message: `${glib[1]}: ${glib[2]}` }, { source, handled: false, props: { helper } });
        buf = '';
        track('native_helper_exit', { helper, code: typeof code === 'number' ? code : undefined, signal: signal || undefined, upMs: now() - t0 });
      },
    };
  }

  // reports kept from an earlier start (it could not reach the server, or it crashed) go a few seconds after this one starts
  if (on) { stored = readStored(); startTimer(); if (stored.length) flushSoon(3000); }
  return { track, error, flush, setEnabled, setServer, ctx, helperWatch, stop, get enabled() { return on; }, pending: () => queue.length + stored.reduce((a, b) => a + b.events.length, 0), scrub };
}
function readOsRelease(fsImpl = fs) {
  for (const f of ['/etc/os-release', '/usr/lib/os-release']) { try { return fsImpl.readFileSync(f, 'utf8'); } catch { /* next */ } }
  return '';
}
/** A telemetry that does nothing (tests, or before main.cjs made the real one). */
const NO_TELEMETRY = Object.freeze({ track() { return false; }, error() { return false; }, flush: async () => true, setEnabled() { return false; }, setServer() {}, ctx: () => ({}), helperWatch: () => ({ started() {}, stderr() {}, exit() {} }), stop() {}, pending: () => 0, enabled: false });

module.exports = {
  createTelemetry, NO_TELEMETRY, REASONS, REASON_CODES, CATALOGUE, STAGES, LIMITS,
  makeScrubber, pythonTraceback, powershellError, osVersionOf, gitCommit, deviceId, allowedByEnv, serverKind, appKind,
};
