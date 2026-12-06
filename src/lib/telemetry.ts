// Usage and error reports from the web app (and from the same app inside the desktop window).
// The contract is docs/reference/TELEMETRY.md: fixed event names, no content, an anonymous id, one switch,
// and one door (the Sabi server at /api/t). Nothing here may ever break or slow the app.

declare const __SABI_VERSION__: string | undefined;
declare const __SABI_BUILD__: string | undefined;

type Props = Record<string, string | number | boolean | null | undefined>;
interface ErrorReport { type: string; message: string; stack: string; handled: boolean; source: string; component?: string }
interface Item { t: number; name: string; props?: Props; error?: ErrorReport }

const ID = 'sabi.tid', OFF = 'sabi.telemetry';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  drop: (k: string) => { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const uuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

/** Linux, Windows, Mac, Android or iOS, from what the browser says about itself. */
export function osOf(ua: string): string {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'mac';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return 'other';
}
/** "Chrome 130", "Firefox 132", "Safari 17", "Edge 130": the name and the major version only. */
export function browserOf(ua: string): string {
  for (const [name, re] of [['Edge', /Edg\/(\d+)/], ['Firefox', /Firefox\/(\d+)/], ['Chrome', /Chrome\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]] as Array<[string, RegExp]>) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]}`;
  }
  return 'other';
}

let transport: ((body: string) => void) | null = null;
let queue: Item[] = [];
let timer = 0;
let started = false;
const session = uuid();
const seenErrors = new Map<string, number>();
let errorCount = 0;

const isTest = () => { try { return (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === 'test'; } catch { return false; } };

/** What the person answered when Sabi asked about reports: yes, no, or not answered yet. */
export type Consent = 'yes' | 'no' | 'unset';
export const consent = (): Consent => { const v = store.get(OFF); return v === 'on' ? 'yes' : v === 'off' ? 'no' : 'unset'; };
/** Are reports on for this device? Off when the person said no (the question, Account, or Computer → Settings). */
export const telemetryOn = () => store.get(OFF) !== 'off';
/** The switch, and the answer to the question. No: one last event (so we can count how many say no), then nothing.
 * Yes: from now on the device keeps one id, and the reports of a signed-in person are linked to their account. */
export function setTelemetry(on: boolean) {
  const before = consent();
  if (!on && before !== 'no') { track('telemetry_off'); flush(); }
  store.set(OFF, on ? 'on' : 'off');
  if (!on) { queue = []; store.drop(ID); linked = false; }
  else if (before !== 'yes') { track('telemetry_on'); for (const fn of onYes) { try { fn(); } catch { /* never break the app */ } } }
}
const onYes = new Set<() => void>();
/** Run something when the person says yes to reports (used to link the account that is already signed in). */
export function onConsent(fn: () => void) { onYes.add(fn); return () => { onYes.delete(fn); }; }
let linked = false;
/** A person is signed in: tell the server once per visit, so their reports are linked to the account.
 * Only after a yes. The server reads who it is from the sign-in cookie; nothing about the person is sent from here. */
export function linkAccount() {
  if (linked || consent() !== 'yes') return;
  linked = true;
  track('account_linked'); flush();
}
/** The person signed out: the next sign-in is linked again. */
export function unlinkAccount() { linked = false; }

function ctx() {
  const ua = navigator.userAgent, desktop = !!(window as unknown as { sabi?: unknown }).sabi;
  // Before a yes nothing is kept on the device: the id lasts for this visit only.
  const agreed = consent() === 'yes';
  let id = agreed ? store.get(ID) : null;
  if (agreed && !id) { id = uuid(); store.set(ID, id); }
  if (!agreed) { if (store.get(ID)) store.drop(ID); id = session; }
  const dpr = window.devicePixelRatio || 1;
  return {
    app: desktop ? 'desktop' : 'web',
    version: typeof __SABI_VERSION__ === 'string' ? __SABI_VERSION__ : 'dev',
    build: typeof __SABI_BUILD__ === 'string' ? __SABI_BUILD__ : 'dev',
    id, session, ...(agreed ? { consent: 'yes' } : {}), os: osOf(ua), browser: browserOf(ua),
    ...(/Electron\/([\d.]+)/.exec(ua) ? { electron: /Electron\/([\d.]+)/.exec(ua)![1] } : {}),
    screen: `${Math.round(screen.width * dpr)}x${Math.round(screen.height * dpr)}`,
    lang: navigator.language || '', theme: document.documentElement.dataset.theme || '',
  };
}

function send(body: string) {
  if (transport) { transport(body); return; }
  try {
    // a beacon survives the page being closed and never shows in the console when it fails
    if (navigator.sendBeacon?.('/api/t', new Blob([body], { type: 'application/json' }))) return;
  } catch { /* fall through */ }
  void fetch('/api/t', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
}

/** Send what is waiting now. Called on a timer, when the queue is long, and when the page is hidden. */
export function flush() {
  clearTimeout(timer); timer = 0;
  if (!queue.length) return;
  const events = queue.splice(0, 50);
  try { send(JSON.stringify({ v: 1, ctx: ctx(), events })); } catch { /* never break the app */ }
  if (queue.length) schedule();
}
function schedule() { if (!timer) timer = window.setTimeout(flush, 10_000); }
function push(item: Item) {
  if (typeof window === 'undefined' || !telemetryOn() || (isTest() && !transport)) return;
  queue.push(item);
  if (queue.length > 200) queue.splice(0, queue.length - 200);
  if (queue.length >= 20) flush(); else schedule();
}

const clean = (props?: Props): Props | undefined => {
  if (!props) return undefined;
  const out: Props = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 120) : typeof v === 'number' ? (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0) : v;
  }
  return out;
};

/** One thing that happened. The name and the props must be in docs/reference/TELEMETRY.md; never pass content. */
export function track(name: string, props?: Props) {
  try { push({ t: Date.now(), name, props: clean(props) }); } catch { /* never break the app */ }
}

/** A crash or a caught failure, with its stack. The same error is sent at most once a minute, 30 per visit. */
export function reportError(err: unknown, opt: { source: string; handled?: boolean; component?: string; props?: Props } = { source: 'window' }) {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : (() => { try { return JSON.stringify(err); } catch { return String(err); } })());
    const stack = String(e.stack || '').slice(0, 12_000);
    const key = `${e.name}:${e.message}:${stack.split('\n')[1] ?? ''}`;
    const now = Date.now(), last = seenErrors.get(key) ?? 0;
    if (now - last < 60_000 || errorCount >= 30) return;
    seenErrors.set(key, now); errorCount++;
    push({ t: now, name: '$error', props: clean(opt.props), error: { type: e.name || 'Error', message: String(e.message || '').slice(0, 500), stack, handled: opt.handled ?? false, source: opt.source, ...(opt.component ? { component: opt.component.slice(0, 2000) } : {}) } });
    if (!opt.handled) flush();
  } catch { /* never break the app */ }
}

/** Start once: catch every error nobody caught, and send what is waiting when the page is hidden or closed. */
export function initTelemetry() {
  if (started || typeof window === 'undefined') return;
  started = true;
  addEventListener('error', (ev) => {
    // errors from other origins arrive as "Script error." with nothing useful: skip them
    if (!ev.error && (!ev.message || ev.message === 'Script error.')) return;
    reportError(ev.error ?? ev.message, { source: 'window' });
  });
  addEventListener('unhandledrejection', (ev) => reportError(ev.reason, { source: 'promise' }));
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}

/** For tests only: catch what would be sent, and start from nothing. */
export function __testTransport(fn: ((body: string) => void) | null) { transport = fn; queue = []; seenErrors.clear(); errorCount = 0; clearTimeout(timer); timer = 0; linked = false; }
