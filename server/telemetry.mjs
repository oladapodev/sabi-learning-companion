// Usage and error reports. The contract is docs/reference/TELEMETRY.md: one door (POST /api/t), a fixed catalogue,
// no content, no IP kept. Every path here is bounded and wrapped: telemetry must never break or slow the app.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scrub, parseStack, resolveFrames } from './stacks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- the catalogue (the one place; keep in step with docs/reference/TELEMETRY.md) ----------
// Value kinds: b boolean, n number, c code (a fixed word: letters, digits and _ . : / + -), t short label (an app's
// display name), x a number or a code. Anything else in a prop is dropped.
const W = ['web', 'desktop'], D = ['desktop-main'], S = ['server'];
const ev = (apps, props = {}) => ({ apps, props });
export const CATALOGUE = {
  // web app (app: web, and desktop for the web app inside the desktop window)
  page_view: ev(W, { page: 'c' }),
  landing_cta: ev(W, { cta: 'c', os: 'c' }),
  download_clicked: ev(W, { file: 'c', from: 'c' }),
  landing_tab: ev(W, { tab: 'c' }),
  film_played: ev(W, { seconds: 'n' }),
  onboarding_step: ev(W, { step: 'n', skipped: 'b' }),
  onboarding_done: ev(W, { skippedAll: 'b' }),
  class_plan_shown: ev(W, { ms: 'n' }),
  class_started: ev(W, { level: 'c', look: 'c', way: 'c', field: 'c', planned: 'b', changedPlan: 'b' }),
  class_first_beat: ev(W, { ms: 'n', provider: 'c' }),
  class_ended: ev(W, { beats: 'n', seconds: 'n', checks: 'n', correct: 'n', questions: 'n', field: 'c', reason: 'c' }),
  class_error: ev(W, { stage: 'c', status: 'x' }),
  class_question: ev(W, { kind: 'c' }),
  check_answered: ev(W, { correct: 'b', skipped: 'b' }),
  class_reopened: ev(W, { kind: 'c' }),
  credits_out: ev(W, { guest: 'b' }),
  live_started: ev(W, { model: 'c', mic: 'b', topic: 'b' }),
  live_ended: ev(W, { reason: 'c', model: 'c', seconds: 'n', turns: 'n', boards: 'n', interrupted: 'n', first_voice_ms: 'n', mic: 'b' }),
  live_refused: ev(W, { status: 'x' }),
  signup: ev(W, { method: 'c' }),
  login: ev(W, { method: 'c' }),
  logout: ev(W),
  setting_changed: ev([...W, ...D], { key: 'c' }),
  computer_task_sent: ev(W, { mode: 'c', from: 'c' }),
  bar_toggled: ev(W, { open: 'b' }),
  telemetry_off: ev([...W, ...D]),
  telemetry_on: ev(W),
  account_linked: ev(W),
  // desktop app, main process
  app_start: ev(D, { startAs: 'c', firstRun: 'b', serverKind: 'c' }),
  app_ready: ev(D, { ms: 'n' }),
  server_unreachable: ev(D, { why: 'c', tries: 'n' }),
  perm_result: ev(D, { kind: 'c', status: 'c', ms: 'n' }),
  task_started: ev(D, { mode: 'c', lesson: 'b' }),
  task_ended: ev(D, { mode: 'c', result: 'c', steps: 'n', failedSteps: 'n', ms: 'n', app: 't', pictures: 'n', plannerMs: 'n', realInput: 'b', reason: 'c' }),
  step_failed: ev(D, { kind: 'c', reason: 'c', app: 't' }),
  open_app: ev(D, { ok: 'b', ms: 'n', how: 'c', kind: 'c' }),
  fit_app: ev(D, { ok: 'b', how: 'c', ms: 'n' }),
  screen_map: ev(D, { reason: 'c', ms: 'n', words: 'n', boxes: 'n', ocrMs: 'n', visionMs: 'n' }),
  lesson_started: ev(D, { app: 't', parts: 'n', practice: 'n', mapUsed: 'b', rings: 'b' }),
  lesson_ended: ev(D, { result: 'c', reached: 'n', of: 'n', picks: 'n', questions: 'n', seen: 'n', ms: 'n' }),
  native_helper_exit: ev(D, { helper: 'c', code: 'x', signal: 'c', upMs: 'n' }),
  // server (only from the server itself, never accepted from /api/t)
  server_start: ev(S, { node: 'c', host: 'c', providers: 'n', accounts: 'b' }),
  explore_plan: ev(S, { ok: 'b', ms: 'n', provider: 'c' }),
  explore_class: ev(S, { ok: 'b', firstMs: 'n', ms: 'n', provider: 'c', fallback: 'b', beats: 'n' }),
  tts: ev(S, { ok: 'b', provider: 'c', fallback: 'b', firstMs: 'n', chars: 'n' }),
  helper_step: ev(S, { ok: 'b', ms: 'n', provider: 'c', steps: 'n' }),
  helper_lesson: ev(S, { ok: 'b', ms: 'n', provider: 'c', kind: 'c' }),
  helper_locate: ev(S, { ok: 'b', ms: 'n', provider: 'c' }),
  provider_error: ev(S, { provider: 'c', status: 'x', route: 'c' }),
  http_error: ev(S, { route: 'c', status: 'n' }),
  rate_limited: ev(S, { route: 'c' }),
  // errors, from every program
  $error: ev([...W, ...D, ...S], { page: 'c', stage: 'c', helper: 'c', route: 'c', kind: 'c' }),
};

export const LIMITS = { body: 64 * 1024, events: 50, props: 24, str: 120, ctxStr: 64, message: 500, stack: 12000, component: 2000 };
const NAME = /^[a-z][a-z0-9_]{1,39}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;
const CODE = /^[A-Za-z0-9_.:/+-]{1,120}$/;
const LABEL = /^[\p{L}\p{N} ._()+&'!,:\u2013\u2014-]{1,120}$/u;
const SOURCE = /^(?:window|promise|react|main|main-promise|renderer-gone|child-gone|native:[a-z0-9_-]{1,24}|server|server-promise|route)$/;
const CTX = {
  app: (v) => ['web', 'desktop', 'desktop-main'].includes(v) ? v : undefined, // "server" only from the server itself
  version: 'c', build: 'c', id: 'id', session: 'id', consent: (v) => (v === 'yes' ? 'yes' : undefined), os: (v) => ['linux', 'windows', 'mac', 'android', 'ios', 'other'].includes(v) ? v : undefined,
  osVersion: 's', arch: 'c', browser: 's', electron: 'c', packaged: 'b', desktop: 's', sessionType: 'c', screen: 'c', scale: 'n', lang: 'c', theme: 'c',
};
const ID = /^[A-Za-z0-9-]{8,64}$/;
/** An app's display name is short: "LibreOffice Calc", "Firefox Web Browser". A sentence or a file name is not one, and is dropped
 * even if a client sends it by mistake, so a task's words or a document's name can never arrive as an "app". */
export const looksLikeAppName = (s) => s.length <= 48 && s.trim().split(/\s+/).length <= 5 && !/\.[A-Za-z0-9]{2,5}(?:\s|$)/.test(s);

function value(kind, v) {
  if (kind === 'b') return typeof v === 'boolean' ? v : undefined;
  if (kind === 'n') return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  if (typeof v === 'number') return kind === 'x' && Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string' || !v || v.length > LIMITS.str) return undefined;
  if (kind === 'c' || kind === 'x') return CODE.test(v) ? v : undefined;
  if (kind === 't') { const s = scrub(v); return LABEL.test(s) && looksLikeAppName(s) ? s : undefined; }
  return undefined;
}

/** A client's ctx → the fields this page allows (strings up to 64), or null when it cannot be used. */
export function cleanCtx(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [k, rule] of Object.entries(CTX)) {
    const v = raw[k];
    if (v === undefined || v === null) continue;
    let ok;
    if (typeof rule === 'function') ok = rule(v);
    else if (rule === 'b') ok = typeof v === 'boolean' ? v : undefined;
    else if (rule === 'n') ok = typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    else if (typeof v === 'string' && v.length <= LIMITS.ctxStr) {
      if (rule === 'id') ok = ID.test(v) ? v : undefined;
      else if (rule === 'c') ok = CODE.test(v) ? v : undefined;
      else { const s = scrub(v); ok = /^[\p{L}\p{N} ._()/:;,+-]{1,64}$/u.test(s) ? s : undefined; }
    }
    if (ok !== undefined) out[k] = ok;
  }
  return out.app && out.id ? out : null;
}

/** One event → a clean event, or null to drop it. */
export function cleanEvent(raw, app, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const name = raw.name;
  if (typeof name !== 'string' || (name !== '$error' && !NAME.test(name))) return null;
  const spec = CATALOGUE[name];
  if (!spec || !spec.apps.includes(app)) return null;
  const t = typeof raw.t === 'number' && Number.isFinite(raw.t) && raw.t > now - 7 * 86400_000 && raw.t < now + 3600_000 ? Math.round(raw.t) : now;
  const props = {};
  const rp = raw.props && typeof raw.props === 'object' && !Array.isArray(raw.props) ? raw.props : {};
  const keys = Object.keys(rp);
  if (keys.length > LIMITS.props) return null;
  for (const k of keys) {
    if (!KEY.test(k) || !Object.hasOwn(spec.props, k)) continue;
    const v = value(spec.props[k], rp[k]);
    if (v !== undefined) props[k] = v;
  }
  const out = { t, name, props };
  if (name === '$error') {
    const e = cleanError(raw.error);
    if (!e) return null;
    out.error = e;
  }
  return out;
}

const clipText = (v, n) => (typeof v === 'string' ? scrub(v.length > n ? v.slice(0, n) : v).slice(0, n) : '');
export function cleanError(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = typeof raw.type === 'string' && /^[A-Za-z_$][\w$.:-]{0,79}$/.test(raw.type) ? raw.type : 'Error';
  const message = clipText(raw.message, LIMITS.message);
  const stack = clipText(raw.stack, LIMITS.stack);
  if (!message && !stack) return null;
  const e = { type, message, stack, handled: raw.handled === true, source: typeof raw.source === 'string' && SOURCE.test(raw.source) ? raw.source : 'other' };
  const component = clipText(raw.component, LIMITS.component);
  if (component) e.component = component;
  return e;
}

/** A whole request body → { ctx, events } or null. Bad events are dropped, the rest kept. */
export function cleanBatch(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || body.v !== 1 || !Array.isArray(body.events)) return null;
  const ctx = cleanCtx(body.ctx);
  if (!ctx) return null;
  const events = [];
  for (const raw of body.events.slice(0, LIMITS.events)) {
    try { const e = cleanEvent(raw, ctx.app, now); if (e) events.push(e); } catch { /* drop */ }
  }
  return events.length ? { ctx, events } : null;
}

// ---------- configuration (read at use, so tests and hosts can change it) ----------
const onVercel = () => Boolean(process.env.VERCEL);
const telemetryOff = () => /^(off|0|false|no)$/i.test(process.env.SABI_TELEMETRY || '');
export function sinkKind() {
  if (telemetryOff()) return 'off';
  if (process.env.POSTHOG_KEY) return 'posthog';
  if (onVercel()) return 'off'; // read-only disk
  if (process.env.VITEST && !process.env.SABI_TELEMETRY_FILE) return 'off'; // tests never write to data/
  return 'file';
}
export const telemetryFile = () => path.resolve(process.env.SABI_TELEMETRY_FILE || path.join(process.env.SABI_DATA_DIR || path.join(root, 'data'), 'telemetry.jsonl'));
const ROTATE_AT = () => Number(process.env.SABI_TELEMETRY_ROTATE_BYTES) || 5 * 1024 * 1024;

let pkgVersion = null;
export function serverVersion() {
  if (pkgVersion) return pkgVersion;
  try { pkgVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0.0.0'; } catch { pkgVersion = '0.0.0'; }
  return pkgVersion;
}
let buildId = null;
export function serverBuild() {
  if (buildId) return buildId;
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha && /^[0-9a-f]{7,40}$/i.test(sha)) return (buildId = sha.slice(0, 7));
  try { const s = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root, timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); buildId = /^[0-9a-f]{7,40}$/.test(s) ? s : 'dev'; } catch { buildId = 'dev'; }
  return buildId;
}
const OS = { linux: 'linux', win32: 'windows', darwin: 'mac', android: 'android' };
let serverCtxCache = null;
const serverCtx = () => (serverCtxCache ??= { app: 'server', version: serverVersion(), build: serverBuild(), id: 'server', session: randomUUID(), os: OS[process.platform] || 'other', arch: process.arch });

// ---------- the queue and the sinks ----------
const QUEUE_MAX = 1000, BATCH = 50, FLUSH_MS = 3000;
let queue = [];        // records: { t, name, props, error?, ctx, received, tries }
let timer = null;
let flushing = null;
let dropped = 0;

/** Turn one clean event into the record every sink uses. Frames are parsed and resolved here. */
function toRecord(ctx, e, received) {
  const r = { t: e.t, received, name: e.name, ctx, props: e.props };
  if (e.error) {
    let frames = [];
    try {
      const lang = e.error.source?.startsWith('native:') && /Traceback|File "/.test(e.error.stack) ? 'python' : undefined;
      frames = parseStack(e.error.stack, lang);
      if (ctx.app === 'web' || ctx.app === 'desktop') frames = resolveFrames(frames);
      frames = frames.map((f) => ({ ...f, function: scrub(f.function), filename: scrub(f.filename) }));
    } catch { frames = []; }
    r.error = { ...e.error, frames };
  }
  return r;
}

function enqueue(records) {
  if (sinkKind() === 'off') return;
  for (const r of records) {
    if (queue.length >= QUEUE_MAX) { queue.shift(); dropped++; }
    queue.push(r);
  }
  if (queue.length >= BATCH) void flush();
  else if (!timer) { timer = setTimeout(() => { timer = null; void flush(); }, FLUSH_MS); timer.unref?.(); }
}

/** Send what is queued. Never throws; at most one flush at a time; one retry for a batch that failed. */
export function flush() {
  if (flushing) return flushing.then(() => (queue.length ? flush() : undefined));
  if (!queue.length) return Promise.resolve();
  if (timer) { clearTimeout(timer); timer = null; }
  flushing = (async () => {
    while (queue.length) {
      const batch = queue.splice(0, BATCH);
      const kind = sinkKind();
      let ok = true;
      try {
        if (kind === 'posthog') ok = await sendPostHog(batch);
        else if (kind === 'file') ok = await writeFile(batch);
      } catch { ok = false; }
      if (!ok) {
        const again = batch.filter((r) => !r.tries).map((r) => ({ ...r, tries: 1 }));
        if (again.length) { queue.unshift(...again.slice(0, QUEUE_MAX - queue.length)); }
        break; // try again on the next timer, not in a tight loop
      }
    }
  })().catch(() => {}).finally(() => {
    flushing = null;
    if (queue.length && !timer) { timer = setTimeout(() => { timer = null; void flush(); }, FLUSH_MS); timer.unref?.(); }
  });
  return flushing;
}

// PostHog: names of our ctx fields as properties. Event props with the same name get "event_" in front.
const CTX_PROPS = { app: 'app', version: 'app_version', build: 'build', os: 'os', osVersion: 'os_version', arch: 'arch', browser: 'browser', electron: 'electron', packaged: 'packaged', desktop: 'desktop_env', sessionType: 'session_type', screen: 'screen', scale: 'scale', lang: 'lang', theme: 'theme', country: 'country' };
const RESERVED = new Set(Object.values(CTX_PROPS));
/** What PostHog keeps about a person who said yes: the system and the app, never content. With SABI_TELEMETRY_IDENTITY=email
 * the name and email of a signed-in person are added (see ingest). */
const PERSON_PROPS = ['app', 'version', 'os', 'osVersion', 'browser', 'lang', 'country'];
export function postHogEvent(r) {
  // A person profile only for someone who said yes to reports. Everyone else stays an event with no person.
  const agreed = r.ctx.consent === 'yes';
  const properties = { $lib: 'sabi', $process_person_profile: agreed, $geoip_disable: true };
  if (agreed) {
    properties.$set = { signed_in: Boolean(r.ctx.user), ...(r.ctx.person || {}) };
    for (const k of PERSON_PROPS) if (r.ctx[k] !== undefined) properties.$set[CTX_PROPS[k] || k] = r.ctx[k];
    properties.$set_once = { first_app: r.ctx.app, first_version: r.ctx.version };
  }
  for (const [k, p] of Object.entries(CTX_PROPS)) if (r.ctx[k] !== undefined) properties[p] = r.ctx[k];
  if (r.ctx.session) properties.$session_id = r.ctx.session;
  for (const [k, v] of Object.entries(r.props || {})) properties[RESERVED.has(k) ? `event_${k}` : k] = v;
  let event = r.name;
  if (r.error) {
    event = '$exception';
    properties.error_source = r.error.source;
    if (r.error.component) properties.component = r.error.component;
    properties.$exception_list = [{
      type: r.error.type,
      value: r.error.message || r.error.type,
      mechanism: { handled: r.error.handled, synthetic: false, type: 'generic' },
      stacktrace: {
        type: 'raw',
        // PostHog (like Sentry) wants the oldest call first and the frame that failed last
        frames: [...(r.error.frames || [])].reverse().map((f) => ({
          platform: 'custom', lang: f.lang === 'python' ? 'python' : 'javascript', function: f.function || '?', filename: f.filename,
          ...(Number.isFinite(f.lineno) ? { lineno: f.lineno } : {}), ...(Number.isFinite(f.colno) ? { colno: f.colno } : {}),
          in_app: f.in_app, resolved: f.resolved,
        })),
      },
    }];
  }
  // A signed-in person who said yes is one person on every device: their account id, not the device id.
  const who = agreed && r.ctx.user ? r.ctx.user : r.ctx.id;
  if (r.name === 'account_linked') { event = '$identify'; properties.$anon_distinct_id = r.ctx.id; }
  return { event, distinct_id: who, properties, timestamp: new Date(r.t).toISOString() };
}
async function sendPostHog(batch) {
  const host = /^https?:\/\/[A-Za-z0-9.:-]+\/?$/.test(process.env.POSTHOG_HOST || '') ? process.env.POSTHOG_HOST.replace(/\/$/, '') : 'https://us.i.posthog.com';
  const r = await fetch(`${host}/batch/`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ api_key: process.env.POSTHOG_KEY, batch: batch.map(postHogEvent) }),
  });
  await r.arrayBuffer().catch(() => {});
  return r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429); // a refused batch is not sent again
}

const fileLine = (r) => JSON.stringify({ t: r.t, received: r.received, name: r.name, ctx: r.ctx, props: r.props, ...(r.error ? { error: r.error } : {}) }) + '\n';
function rotate(file, adding) {
  try { const st = fs.statSync(file); if (st.size + adding > ROTATE_AT()) fs.renameSync(file, `${file}.1`); } catch { /* no file yet */ }
}
async function writeFile(batch) {
  const file = telemetryFile();
  const text = batch.map(fileLine).join('');
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  rotate(file, Buffer.byteLength(text));
  await fs.promises.appendFile(file, text);
  return true;
}
/** Last chance before the process ends: write what is queued to the file, synchronously. */
function writeFileNow(extra = []) {
  if (sinkKind() !== 'file') return;
  try {
    const all = [...queue, ...extra]; queue = [];
    if (!all.length) return;
    const file = telemetryFile();
    const text = all.map(fileLine).join('');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    rotate(file, Buffer.byteLength(text));
    fs.appendFileSync(file, text);
  } catch { /* nothing more to do */ }
}

// On Vercel the function may be frozen as soon as it answers: hand the flush to the platform when it offers
// waitUntil (the same hook @vercel/functions reads), else wait for it a short, bounded time.
export function flushForRequest(maxMs = 1500) {
  try {
    if (!queue.length && !flushing) return Promise.resolve();
    if (!onVercel()) return Promise.resolve();
    const p = flush();
    const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
    if (typeof ctx?.waitUntil === 'function') { ctx.waitUntil(p); return Promise.resolve(); }
    return Promise.race([p, new Promise((ok) => { const t = setTimeout(ok, maxMs); t.unref?.(); })]);
  } catch { return Promise.resolve(); }
}

// ---------- the server's own events ----------
const rel = (s) => (typeof s === 'string' ? s.split(root + path.sep).join('').split(`file://${root}/`).join('') : s);
/** Record a server event from the catalogue. Never throws. */
export function track(name, props = {}) {
  try {
    if (sinkKind() === 'off') return;
    const e = cleanEvent({ name, props, t: Date.now() }, 'server');
    if (!e) return;
    enqueue([toRecord(serverCtx(), e, Date.now())]);
  } catch { /* never */ }
}
/** Record an error the server caught (or did not). Never throws. */
export function captureError(err, { source = 'server', component, props = {}, handled = true, now = false } = {}) {
  try {
    if (sinkKind() === 'off') return;
    const e = cleanEvent({ name: '$error', t: Date.now(), props, error: {
      type: errorType(err), message: rel(String(err?.message ?? err ?? '')), stack: rel(typeof err?.stack === 'string' ? err.stack : ''), handled, source, component,
    } }, 'server');
    if (!e) return;
    const r = toRecord(serverCtx(), e, Date.now());
    if (now) writeFileNow([r]); else enqueue([r]);
  } catch { /* never */ }
}
const errorType = (err) => { const n = err?.name || err?.constructor?.name; return typeof n === 'string' && n ? n : typeof err; };

let watching = false;
/** Crashes nobody caught. A monitor only watches: Node's own behaviour (print and exit) stays the same. */
export function watchProcess() {
  if (watching) return; watching = true;
  try {
    process.on('uncaughtExceptionMonitor', (err, origin) => {
      captureError(err, { source: origin === 'unhandledRejection' ? 'server-promise' : 'server', handled: false, now: true });
    });
    process.on('exit', () => writeFileNow()); // a normal end: what is still queued goes to the file (PostHog cannot wait)
  } catch { /* never */ }
}

// ---------- route pattern (never the URL with ids or a query) ----------
const KNOWN = new Set(['/api/t', '/api/explore/plan', '/api/explore', '/api/status', '/api/tutor', '/api/languages', '/api/yarn-health', '/api/tts-yarn', '/api/warm', '/api/tts-eleven', '/api/tts-stream', '/api/tts', '/api/tts-info', '/api/media/image', '/api/media/summary', '/api/helper/step', '/api/helper/locate', '/api/helper/lesson', '/voice-sample.mp3']);
export function routePattern(pathname) {
  const p = String(pathname || '').replace(/\/+$/, '') || '/';
  if (KNOWN.has(p)) return p;
  if (p.startsWith('/api/audio/')) return '/api/audio/:rid';
  if (p === '/api/account' || p.startsWith('/api/account/')) return p.split('/').slice(0, 7).map((s, i) => (i < 3 || /^[a-z][a-z-]{0,30}$/.test(s) ? s : ':id')).join('/');
  if (p.startsWith('/api/')) return '/api/other';
  return 'static';
}

// ---------- POST /api/t ----------
const RATE = { idPerMin: 20, ipPerMin: 240 };
const byId = new Map(), byIp = new Map();
let lastLimitedEvent = 0;
function overLimit(map, key, max, now) {
  if (map.size > 5000) for (const [k, v] of map) if (v.until <= now) map.delete(k);
  let w = map.get(key);
  if (!w || w.until <= now) { w = { until: now + 60_000, n: 0 }; map.set(key, w); }
  w.n++;
  return w.n > max;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true; // the desktop main process sends none
  try { return new URL(String(origin)).host === String(req.headers.host || ''); } catch { return false; }
}
async function readBody(req) {
  if (req.body !== undefined) {
    const b = req.body;
    if (typeof b === 'string') return b.length > LIMITS.body ? null : JSON.parse(b);
    if (Buffer.isBuffer(b)) return b.length > LIMITS.body ? null : JSON.parse(b.toString('utf8'));
    return b && typeof b === 'object' ? (JSON.stringify(b).length > LIMITS.body ? null : b) : null;
  }
  if (Number(req.headers['content-length'] || 0) > LIMITS.body) return null;
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > LIMITS.body) return null; chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}
const noContent = (res) => { try { if (!res.headersSent) res.writeHead(204, { 'cache-control': 'no-store' }); if (!res.writableEnded) res.end(); } catch { /* gone */ } };

/** Ingest one parsed body (also used by tests). Returns the records kept. */
export function ingest(body, { country, now = Date.now(), user = null } = {}) {
  const b = cleanBatch(body, now);
  if (!b) return [];
  const ctx = { ...b.ctx };
  if (country && /^[A-Z]{2}$/.test(country) && country !== 'XX') ctx.country = country;
  // Who it is comes from the sign-in cookie (the caller looked it up), never from what the client says, and only
  // for someone who said yes to reports. The name and email go along only when the owner asked for that.
  if (ctx.consent === 'yes' && user && typeof user.id === 'string' && /^[\w:.-]{6,80}$/.test(user.id)) {
    ctx.user = user.id;
    if (/^email$/i.test(process.env.SABI_TELEMETRY_IDENTITY || '')) ctx.person = { ...(user.name ? { name: String(user.name).slice(0, 60) } : {}), ...(user.email ? { email: String(user.email).slice(0, 120) } : {}) };
  }
  const events = b.events.filter((e) => e.name !== 'account_linked' || ctx.user);   // nobody to link: drop it
  const records = events.map((e) => toRecord(ctx, e, now));
  enqueue(records);
  return records;
}

/** POST /api/t. Answers 204 every time; returns true when the request was for this route. */
/** Who is signed in, for a batch from someone who said yes. Looked up at most once in ten minutes per sign-in. */
const whoCache = new Map();
async function signedIn(req, body, userOf, now) {
  const cookie = req.headers.cookie;
  if (!userOf || !cookie || body?.ctx?.consent !== 'yes') return null;
  const key = createHash('sha256').update(String(cookie)).digest('base64url');
  const hit = whoCache.get(key);
  if (hit && hit.until > now) return hit.user;
  let user = null;
  try { const u = await userOf(req); user = u && u.id ? { id: u.id, name: u.name, email: u.email } : null; } catch { user = null; }
  if (whoCache.size > 500) whoCache.clear();
  whoCache.set(key, { user, until: now + 600_000 });
  return user;
}

/** POST /api/t. `userOf(req)` (optional) says which account the sign-in cookie belongs to. */
export async function telemetryRoutes(req, res, url, { userOf = null } = {}) {
  if (url.pathname !== '/api/t') return false;
  try {
    if (req.method !== 'POST' || telemetryOff()) {
      // nothing to record; do not read a body we will not use
      noContent(res); return true;
    }
    if (!sameOrigin(req)) { noContent(res); return true; }
    const now = Date.now();
    const ip = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '-').split(',')[0].trim();
    if (overLimit(byIp, ip, RATE.ipPerMin, now)) { limited(now); noContent(res); return true; }
    let body = null;
    try { body = await readBody(req); } catch { body = null; }
    const id = body?.ctx?.id;
    if (typeof id === 'string' && overLimit(byId, id.slice(0, 64), RATE.idPerMin, now)) { limited(now); noContent(res); return true; }
    const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
    let kept = [];
    try { kept = ingest(body, { country, now, user: await signedIn(req, body, userOf, now) }); } catch { kept = []; }
    if (kept.length && onVercel()) await flushForRequest();
    noContent(res);
  } catch { noContent(res); }
  return true;
}
function limited(now) {
  if (now - lastLimitedEvent < 60_000) return; // one event a minute, so a flood cannot become a flood of events
  lastLimitedEvent = now;
  track('rate_limited', { route: '/api/t' });
}

export const __test = {
  reset() { queue = []; if (timer) clearTimeout(timer); timer = null; flushing = null; dropped = 0; byId.clear(); byIp.clear(); whoCache.clear(); lastLimitedEvent = 0; serverCtxCache = null; },
  queue: () => queue,
  dropped: () => dropped,
  RATE,
};
