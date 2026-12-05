// Sabi desktop app (desktop/APP_CONTRACT.md "Version 2", docs/design/COMPUTER_HELPER_PLAN.md).
// Windows: the main window shows the Sabi web app from the server (`<server>/#/computer`, same pages and sign-in as
// the browser), the small bar is its own window (`<server>/#/bar`), the pointer layer (ring.html, bundled) and
// Sabi's own browser. Every call from a page goes through one bridge (`sabi:call`), checked against the server's
// origin, to the engine (lib/engine.cjs). The engine reads apps through the accessibility service and sees and
// acts through ONE system session (native/linux_control.py).
const { app, BrowserWindow, ipcMain, screen, globalShortcut, protocol, net, shell, Menu, Tray, nativeImage, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { createReplay } = require('./replay.cjs');
// An installed app has no keys and no local server: it opens Sabi from the website. (A saved address or SABI_SERVER wins.)
if (app.isPackaged && !process.env.SABI_DEFAULT_SERVER) process.env.SABI_DEFAULT_SERVER = 'https://sabi.oladapo.dev';
const { createSettings, STOP_KEYS, cleanServer } = require('./lib/settings.cjs');
const { createHistory } = require('./lib/history.cjs');
const { createBrain } = require('./lib/brain.cjs');
const { locate: frameLocate, watchWindows } = require('./lib/window-info.cjs');
const { createReader } = require('./lib/native.cjs');
const { createControl } = require('./lib/control.cjs');
const { createEngine } = require('./lib/engine.cjs');
const { createBrowser } = require('./lib/browser.cjs');
const { browserSurface } = require('./lib/surfaces.cjs');
const { findBrowsers, publicList, readProfile } = require('./lib/cookie-import.cjs');
const { displayForStream } = require('./lib/look.cjs');
const { toReal, rectToReal, toDip, pointToReal, displayAt } = require('./lib/units.cjs');
const { layout: layoutBar, dragged: barDragged, anchorOf: barAnchorOf, createBarStore } = require('./lib/bar-layout.cjs');
const { createTelemetry, allowedByEnv, gitCommit, serverKind } = require('./lib/telemetry.cjs');

// On GNOME Wayland, Wayland windows cannot stay above other apps or let clicks pass through; XWayland can.
const wantX11 = process.env.XDG_SESSION_TYPE === 'wayland' && !process.argv.includes('--native-wayland');
if (wantX11 && !process.argv.some((a) => a.startsWith('--ozone-platform'))) {
  app.relaunch({ args: [...process.argv.slice(1), '--ozone-platform=x11'] });
  app.exit(0);
}
// ---------- app identity: name, launcher match, icon, settings folder (desktop/README.md "Install and build") ----------
app.setName('Sabi'); // also the windows' WM_CLASS on Linux, which the launcher's StartupWMClass matches
if (process.platform === 'linux') app.setDesktopName('dev.sabi.app.desktop');
// settings, history, sign-in and the permission token stay in the folder the app always used, packaged or not
app.setPath('userData', path.join(app.getPath('appData'), 'sabi-overlay'));
const APP_ICON = path.join(__dirname, 'build', 'icons', '256x256.png');
app.on('browser-window-created', (_e, w) => { if (process.platform !== 'darwin' && fs.existsSync(APP_ICON)) w.setIcon(APP_ICON); });
if (!process.argv.includes('--gpu')) app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // the voice reads steps without a click
const DRIVE = process.argv.find((a) => a.startsWith('--drive='))?.slice(8) || (process.argv.includes('--self-test') ? path.join(__dirname, 'scripts', 'app-selftest.cjs') : null);
if (!DRIVE && !app.requestSingleInstanceLock()) { app.exit(0); }

const HERE = __dirname;
const SHARED = path.join(HERE, '..', 'shared');
// the self-test never touches the person's own settings and history
const USER = process.env.SABI_HELPER_HOME || (process.argv.includes('--self-test') ? fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sabi-selftest-')) : app.getPath('userData'));
if (process.env.SABI_HELPER_HOME) app.setPath('userData', USER); // the window session (sign-in cookies) lives there too
const DRY = process.env.SABI_DRY === '1';
const SIM = process.env.SABI_SIM === '1';
// G7: every log line also goes to <userData>/helper.log (made safe by lib/logfile.cjs redact; rotates at 1 MB)
const logFile = require('./lib/logfile.cjs').createLogFile({ dir: USER });
const log = (...a) => { console.log('[sabi-helper]', ...a); logFile.write(...a); };
const APP_SIZE = { width: 1100, height: 720 }, APP_MIN = { width: 820, height: 560 } /* wider than the web app's phone layout (760) */;
const BAR_H = 72; // the bar's other sizes live in lib/bar-layout.cjs
const PARTITION = 'persist:sabi'; // main window and bar: one session, so both are signed in, and it survives restarts
const TOKEN_FILE = path.join(USER, 'portal-restore-token');

protocol.registerSchemesAsPrivileged([{ scheme: 'sabi', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const FIRST_RUN = !fs.existsSync(path.join(USER, 'helper-settings.json'));
const settings = createSettings(USER);
if (process.env.SABI_SERVER) settings.set({ server: process.env.SABI_SERVER });
// usage and error reports (docs/reference/TELEMETRY.md, lib/telemetry.cjs): names, counts, timings, fixed codes and
// stacks, never content. Off: Settings.telemetry, SABI_TELEMETRY=off; dry runs and scripts only with SABI_TELEMETRY=test.
const VERSION = require('./package.json').version;
const TELEMETRY_ENV = allowedByEnv({ selfTest: process.argv.includes('--self-test'), drive: !!DRIVE });
const telemetry = createTelemetry({
  server: settings.get().server, version: VERSION, build: app.isPackaged ? VERSION : gitCommit(path.join(HERE, '..')) || VERSION,
  packaged: app.isPackaged, dir: USER, log, enabled: settings.get().telemetry && TELEMETRY_ENV,
  display: () => (app.isReady() ? screen.getPrimaryDisplay() : null), locale: () => (app.isReady() ? app.getLocale() : null),
});
// a crash in the main process: reported with its stack, then Electron does what it always did (its error window)
process.on('uncaughtExceptionMonitor', (err, origin) => telemetry.error(err, { source: origin === 'unhandledRejection' ? 'main-promise' : 'main', handled: false }));
process.on('unhandledRejection', (reason) => {
  telemetry.error(reason instanceof Error ? reason : { type: 'UnhandledRejection', message: String(reason) }, { source: 'main-promise', handled: false });
  console.warn('[sabi-helper] unhandled promise rejection:', reason); // as before: a warning, and the app goes on
});
const history = createHistory(USER);
const replay = createReplay(path.join(USER, 'replays'));
const control = createControl({ log, watch: telemetry.helperWatch('control') });
let reader = createReader({ log, onFocus: (w) => engine?.focusChanged(w), watch: telemetry.helperWatch('reader') });
let mainWin = null, barWin = null, ringWin = null, browser = null, tray = null, sim = null;
let shape = 'app', ringReady = false, quitting = false, offline = { main: null, bar: null };
let engine = null;

const server = () => settings.get().server;
const serverOrigin = () => new URL(server()).origin;
function webSession() { return session.fromPartition(PARTITION); }
// the brain is called from here, as the account signed in in the Sabi window
const brain = createBrain({
  dir: USER, log, base: () => server(),
  signedIn: async () => Object.fromEntries((await webSession().cookies.get({ url: server() })).filter((c) => /^sabi_/.test(c.name)).map((c) => [c.name, c.value])),
});

// ---------- the sabi:// scheme: the helper's own pages (ring, offline), plus the shared Sabi character ----------
function serveFiles() {
  const handler = (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const base = rel.startsWith('shared/') ? SHARED : HERE;
    if (rel.startsWith('shared/')) rel = rel.slice(7);
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base) || /[\\/](node_modules|native|lib|tests|proofs|scripts|sim)[\\/]/.test(file.slice(base.length))) return new Response('no', { status: 403 });
    return net.fetch(pathToFileURL(file).href).then((r) => {
      const h = new Headers(r.headers);
      const type = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[path.extname(file)];
      if (type) h.set('content-type', type);
      // the voice plays from the Sabi server (media-src); nothing else leaves the bundled pages
      h.set('content-security-policy', `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src ${serverOrigin()}; connect-src 'none'`);
      return new Response(r.body, { status: r.status, headers: h });
    });
  };
  protocol.handle('sabi', handler);
  webSession().protocol.handle('sabi', handler);
}
const page = (name) => `sabi://app/${name}`;
const isBundled = (url) => String(url || '').startsWith('sabi://app/');
function sameServer(url) { try { return new URL(url).origin === serverOrigin(); } catch { return false; } }
function openOutside(url) {
  try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.href); } catch { /* not a link */ }
}

// ---------- places ----------
function workArea(b) { return screen.getDisplayMatching(b || { x: 0, y: 0, width: 1, height: 1 }).workArea; }
function fit(b, min) {
  if (!b) return null;
  const wa = workArea(b);
  const width = Math.min(Math.max(b.width, min.width), wa.width), height = Math.min(Math.max(b.height, min.height), wa.height);
  return { x: Math.max(wa.x, Math.min(b.x, wa.x + wa.width - width)), y: Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height)), width, height };
}
function appBounds() {
  const saved = fit(settings.get().appBounds, APP_MIN);
  if (saved) return saved;
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(APP_SIZE.width, wa.width), height = Math.min(APP_SIZE.height, wa.height);
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height };
}
// The small bar is anchored at Sabi's circle and is never resized by the window manager: its place, width and
// open/closed are kept in bar.json, and the window rectangle is worked out from them (lib/bar-layout.cjs).
const barStore = createBarStore(USER);
if (!Number.isInteger(barStore.get().x) && settings.get().barBounds) { const o = settings.get().barBounds; barStore.set({ x: o.x, y: o.y }); } // the old bar's place, not its (stretched) width
let barBubble = 0, barLayout = null, barDrag = null, barApplying = 0;
function barArea(at) { const s = at || barStore.get(); return Number.isInteger(s.x) && Number.isInteger(s.y) ? workArea({ x: s.x, y: s.y, width: BAR_H, height: BAR_H }) : screen.getPrimaryDisplay().workArea; }
function barInfo() { const l = barLayout; return l ? { open: l.open, side: l.side, up: l.up, width: l.width, bubble: l.bubble } : null; }
/** Change the bar (place, width, open, bubble height), move its window, and tell its page which way things go. */
function applyBar(patch = {}) {
  const { bubble, ...keep } = patch;
  if (bubble !== undefined) barBubble = bubble;
  const l = layoutBar({ ...barStore.set(keep), bubble: barBubble }, barArea());
  barStore.set({ x: l.x, y: l.y, width: l.width, open: l.open });
  const o = barLayout;
  const changed = !o || l.side !== o.side || l.up !== o.up || l.open !== o.open || l.bubble !== o.bubble || l.width !== o.width;
  barLayout = l;
  if (barWin && !barWin.isDestroyed()) { barApplying = Date.now(); barWin.setBounds(l.bounds); }
  if (changed) send(barWin, 'bar', barInfo());
  return barInfo();
}
const saveTimers = {};
function remember(win, key) {
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isMinimized() || (key === 'appBounds' && win.isMaximized())) return;
    settings.set({ [key]: win.getBounds() });
  }, 300);
}

// ---------- loading the web app (with the offline fallback) ----------
/** How long the server gets to answer: a local one is instant; a website on a slow line can take several seconds. */
const serverWaitMs = (url) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname) ? 3000 : 15000; } catch { return 3000; } };
async function serverUp(tries = 2) {
  let why = 'it does not answer';
  for (let i = 0; i < tries; i++) {
    try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), serverWaitMs(server()));
      const r = await net.fetch(server() + '/', { signal: ac.signal, bypassCustomProtocolHandlers: true }).finally(() => clearTimeout(t));
      const html = /text\/html/.test(r.headers.get('content-type') || '');
      if (r.ok && html) return { ok: true };
      return { ok: false, why: r.ok ? 'it does not serve the Sabi pages (start it with --serve-dist)' : `it answered ${r.status}`, code: r.ok ? 'not_sabi' : 'status', tries: i + 1 };
    } catch (e) { why = 'it does not answer'; }
  }
  return { ok: false, why, code: 'no_answer', tries };
}
let appReadySent = false;
async function loadWeb(win, which) {
  if (!win || win.isDestroyed()) return;
  const up = await serverUp();
  if (!win || win.isDestroyed()) return;
  if (!up.ok) {
    offline[which] = up.why;
    log(`server ${server()} not usable: ${up.why}; showing the fallback`);
    if (which === 'main') telemetry.track('server_unreachable', { why: up.code, tries: up.tries });
    await win.loadURL(page(`offline.html?which=${which}&server=${encodeURIComponent(server())}&why=${encodeURIComponent(up.why)}`)).catch(() => {});
    return;
  }
  offline[which] = null;
  await win.loadURL(`${server()}/#/${which === 'bar' ? 'bar' : 'computer'}`).then(() => {
    if (!appReadySent) { appReadySent = true; telemetry.track('app_ready', { ms: Math.round(process.uptime() * 1000) }); }
  }, (e) => log(`${which} load failed:`, e.message));
}
/** Links in the Sabi pages: the server's own pages stay inside; anything else opens in the person's browser. */
function guardNavigation(win, which) {
  const wc = win.webContents;
  const allowed = (url) => sameServer(url) || isBundled(url);
  wc.on('will-navigate', (e, url) => { if (!allowed(url)) { e.preventDefault(); openOutside(url); } });
  wc.on('will-redirect', (e, url) => { if (!allowed(url)) { e.preventDefault(); openOutside(url); } });
  wc.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || isBundled(url)) return; // -3: aborted by a newer load
    log(`${which} failed to load ${url}: ${desc}`);
    if (which === 'main' && sameServer(url)) telemetry.track('server_unreachable', { why: 'no_answer', tries: 1 });
    win.loadURL(page(`offline.html?which=${which}&server=${encodeURIComponent(server())}&why=${encodeURIComponent('it does not answer')}`)).catch(() => {});
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.on('preload-error', (_e, _file, err) => telemetry.error(err, { source: 'window', component: 'preload', handled: false }));
}
const webPrefs = () => ({
  preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, partition: PARTITION,
  additionalArguments: [`--sabi-origin=${serverOrigin()}`], spellcheck: false,
});

// ---------- the main window ----------
function createMainWindow({ show = true } = {}) {
  const dark = settings.get().theme !== 'light';
  mainWin = new BrowserWindow({
    ...appBounds(), title: 'Sabi', frame: false, transparent: false, backgroundColor: dark ? '#101114' : '#f6f4ef',
    resizable: true, maximizable: true, fullscreenable: false, show: false, minWidth: APP_MIN.width, minHeight: APP_MIN.height,
    webPreferences: webPrefs(),
  });
  mainWin.setAlwaysOnTop(settings.get().onTop, 'floating');
  guardNavigation(mainWin, 'main');
  loadWeb(mainWin, 'main');
  mainWin.once('ready-to-show', () => { if (show && shape === 'app') mainWin.show(); });
  mainWin.on('move', () => remember(mainWin, 'appBounds'));
  mainWin.on('resize', () => remember(mainWin, 'appBounds'));
  mainWin.on('close', (e) => {
    if (quitting) return;
    // closing while Sabi works keeps the task alive in the small bar
    if (engine?.running) { e.preventDefault(); setShape('bar'); }
  });
  mainWin.on('closed', () => { mainWin = null; if (!quitting) app.quit(); });
  // the menu of a frameless window: F10 (right-click stays the page's own)
  mainWin.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F10') { e.preventDefault(); Menu.getApplicationMenu()?.popup({ window: mainWin }); } });
}

// ---------- the small bar: its own pill window ----------
let barTyping = false; // the person clicked into the bar's box: it may take the keyboard
function createBar() {
  applyBar(); // works out barLayout before there is a window
  barWin = new BrowserWindow({
    ...barLayout.bounds, title: 'Sabi bar', frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, show: false,
    webPreferences: webPrefs(),
  });
  barWin.setAlwaysOnTop(true, 'floating');
  barWin.setVisibleOnAllWorkspaces(true);
  guardNavigation(barWin, 'bar');
  loadWeb(barWin, 'bar');
  // Moved by the window manager (Super + drag), not by us: keep Sabi's circle where the person put it.
  barWin.on('move', () => { if (barDrag || Date.now() - barApplying < 400 || !barLayout) return; applyBar(barAnchorOf(barWin.getBounds(), barLayout)); });
  barWin.on('blur', () => { barTyping = false; updateBarFocus(); });
  barWin.on('close', (e) => { if (!quitting) { e.preventDefault(); setShape('app', { focus: true }); } });
  barWin.on('closed', () => { barWin = null; });
}
/** While Sabi works by itself the bar never takes the keyboard from the app; a click into its box makes it able to. */
function updateBarFocus() {
  if (!barWin || barWin.isDestroyed()) return;
  const t = engine?.task;
  const working = !!t && t.mode !== 'show' && !['done', 'stopped', 'error', 'asking'].includes(t.status);
  barWin.setFocusable(!working || barTyping);
}

function setShape(next, { focus = false } = {}) {
  if (next !== 'app' && next !== 'bar') return;
  const changed = shape !== next;
  shape = next;
  if (shape === 'bar') {
    if (!barWin) createBar();
    updateBarFocus();
    if (focus) { barWin.setFocusable(true); barWin.show(); barWin.focus(); } else barWin.showInactive();
    barWin.setAlwaysOnTop(true, 'floating');
    if (mainWin?.isVisible()) mainWin.hide();
  } else {
    if (!mainWin) createMainWindow({ show: false });
    if (mainWin.isMinimized()) mainWin.restore();
    if (focus) { mainWin.show(); mainWin.focus(); } else mainWin.showInactive();
    mainWin.setAlwaysOnTop(settings.get().onTop, 'floating');
    barWin?.hide();
  }
  if (changed) { broadcast('shape', shape); engineState(); buildMenu(); }
}

// ---------- the system's permission window: no Sabi window above it (E1) ----------
let asideState = null;
function stepAsideForSystem() {
  if (asideState) return;
  asideState = {
    main: !!mainWin && mainWin.isVisible() && !mainWin.isMinimized(),
    bar: !!barWin && barWin.isVisible(),
    browser: !!browser?.win && !browser.win.isDestroyed() && browser.win.isVisible(),
  };
  for (const w of [mainWin, barWin, ringWin, browser?.win]) if (w && !w.isDestroyed()) w.setAlwaysOnTop(false);
  ringWin?.hide();
  if (asideState.bar) barWin.hide();
  if (asideState.main) mainWin.minimize();
  if (asideState.browser) browser.win.minimize();
  log('Sabi windows stepped aside for the system window');
}
function backFromSystem() {
  const a = asideState; asideState = null;
  if (!a) return;
  ringWin?.setAlwaysOnTop(true, 'screen-saver');
  if (barWin && !barWin.isDestroyed()) { barWin.setAlwaysOnTop(true, 'floating'); if (a.bar) barWin.showInactive(); }
  if (mainWin && !mainWin.isDestroyed()) { mainWin.setAlwaysOnTop(settings.get().onTop, 'floating'); if (a.main) { mainWin.restore(); mainWin.show(); } }
  if (a.browser && browser?.win && !browser.win.isDestroyed()) browser.win.restore();
  log('Sabi windows back');
}

// ---------- the pointer layer ----------
function createRing() {
  const { bounds } = screen.getPrimaryDisplay();
  ringWin = new BrowserWindow({
    ...bounds, title: 'Sabi pointer', transparent: true, frame: false, type: process.platform === 'linux' ? 'dock' : undefined, resizable: false, movable: false,
    skipTaskbar: true, focusable: false, hasShadow: false, show: false, alwaysOnTop: true, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false, additionalArguments: [`--sabi-origin=${serverOrigin()}`] },
  });
  ringWin.setIgnoreMouseEvents(true);   // always click-through: Sabi never catches the person's clicks
  ringWin.setAlwaysOnTop(true, 'screen-saver');
  ringWin.setVisibleOnAllWorkspaces(true);
  ringWin.loadURL(page('ring.html'));
  ringWin.on('closed', () => { ringWin = null; });
}
/** The bar must never lie over the thing Sabi rings: if it does, Sabi's circle goes to the other half of the screen. */
function barAwayFrom(r) {
  if (!barWin || barWin.isDestroyed() || !barWin.isVisible() || !barLayout || barDrag) return;
  const b = barWin.getBounds(), m = 16;
  const over = r.x < b.x + b.width + m && r.x + r.width > b.x - m && r.y < b.y + b.height + m && r.y + r.height > b.y - m;
  if (!over) return;
  const wa = workArea(b), mid = r.y + r.height / 2;
  applyBar({ y: mid > wa.y + wa.height / 2 ? wa.y + 12 : wa.y + wa.height - BAR_H - 12 });
}
/** The screen in real units (lib/units.cjs): the engine never sees Electron's scaled units. Primary first. */
function realDisplays() { const pid = screen.getPrimaryDisplay().id; return screen.getAllDisplays().sort((a, b) => (b.id === pid) - (a.id === pid)).map(toReal); }
let ringReal = null;      // the real display the pointer layer covers now: its page is in Electron's units
let pickEscape = false;   // Teach me: Esc registered while the ring window catches a click
const ring = {
  canShow: () => !!ringWin,
  ready: () => { ringReady = true; const p = settings.get().pointer; send(ringWin, 'style', { color: p.color, size: p.size, ring: p.ring }); },
  show(disp) {
    if (!ringWin || asideState) return;
    ringReal = disp;
    const b = disp.dip?.bounds || disp.bounds, cur = ringWin.getBounds();
    if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) ringWin.setBounds(b);
    if (!ringWin.isVisible()) { ringWin.showInactive(); ringWin.setAlwaysOnTop(true, 'screen-saver'); }
  },
  hide() { ringWin?.hide(); },
  /**
   * Teach me, "What is this?" (APP_CONTRACT.md v4): on = the ring window takes ONE click (crosshair; the page calls
   * ring.picked); off = click-through again. The engine (lib/pick.cjs) turns it off before anything else, on Esc,
   * right-click, Stop, errors and after 20 s. Esc also through a global key while on, when no other task holds it.
   */
  pick(on, disp) {
    if (!ringWin || ringWin.isDestroyed()) return;
    if (on) {
      if (disp?.bounds) { ringReal = disp; const b = disp.dip?.bounds || disp.bounds, cur = ringWin.getBounds(); if (cur.x !== b.x || cur.y !== b.y || cur.width !== b.width || cur.height !== b.height) ringWin.setBounds(b); }
      ringWin.setIgnoreMouseEvents(false);
      ringWin.setFocusable(true);
      ringWin.show(); ringWin.setAlwaysOnTop(true, 'screen-saver'); ringWin.focus();
      if (!globalShortcut.isRegistered('Escape')) { pickEscape = globalShortcut.register('Escape', () => engine?.call('ring.picked', { cancel: true }).catch(() => {})); }
    } else {
      ringWin.setIgnoreMouseEvents(true);
      ringWin.setFocusable(false);
      if (pickEscape) { globalShortcut.unregister('Escape'); pickEscape = false; }
    }
    send(ringWin, 'pick', { on: !!on });
  },
  send(ev, data) {
    if (!ringWin) return;
    // rectangles and points arrive in real units; the page draws in Electron's
    const page = (ev === 'ring' || ev === 'press') && data ? toDip(data, ringReal) : data;
    send(ringWin, ev, page);
    if (ev === 'ring' && page) barAwayFrom({ x: page.x + (ringReal?.dip?.bounds.x || 0), y: page.y + (ringReal?.dip?.bounds.y || 0), width: page.w || 0, height: page.h || 0 });
    if (ev === 'clear') ringWin.hide(); // hidden at once: the next picture of the app must not show it
  },
};
/** The voice: the server's /api/tts, played in the pointer layer (it stays loaded and never takes focus). */
function speak(text) {
  if (!ringWin || ringWin.isDestroyed()) return;
  const url = `${server()}/api/tts?text=${encodeURIComponent(String(text).slice(0, 400))}`;
  return ringWin.webContents.executeJavaScript(`(() => { const a = window.__sabiVoice || (window.__sabiVoice = new Audio()); a.pause(); a.src = ${JSON.stringify(url)}; return a.play().then(() => true, () => false); })()`, true)
    .then((ok) => { if (!ok) log('voice: the sound did not play'); });
}

function send(win, ev, data) { if (win && !win.isDestroyed()) win.webContents.send('sabi:event', ev, data); }
function broadcast(ev, data) { send(mainWin, ev, data); send(barWin, ev, data); }
function engineState() { const s = engine?.state(); if (s) broadcast('state', s); }

// ---------- Sabi's own browser ----------
function ensureBrowser() {
  if (browser && browser.isAlive()) return browser;
  browser = createBrowser({
    bounds: screen.getPrimaryDisplay().workArea, preload: path.join(HERE, 'browserbar-preload.cjs'), toolbarUrl: page('browserbar.html'), theme: settings.get().theme, log,
    ask: async () => false, // permission prompts and downloads from pages are refused
  });
  browser.win.on('closed', () => { browser = null; });
  return browser;
}
const browserApi = {
  'browser.find': async () => publicList(findBrowsers()),
  async 'browser.import'(p) {
    const what = Array.isArray(p?.what) && p.what.length ? p.what.filter((w) => ['signins', 'bookmarks'].includes(w)) : ['signins', 'bookmarks'];
    const r = await readProfile({ browser: String(p?.browser || ''), profile: String(p?.profile || ''), what });
    const ses = session.fromPartition('persist:sabi-browser');
    let set = 0, failed = 0;
    for (const c of r.cookies) { try { await ses.cookies.set(c); set++; } catch { failed++; } }
    await ses.cookies.flushStore().catch(() => {});
    r.cookies.length = 0; // values leave memory with this function
    if (r.bookmarks.length) {
      const file = path.join(USER, 'browser-bookmarks.json');
      let old = []; try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { old = []; }
      const seen = new Set(old.map((b) => b.url));
      fs.mkdirSync(USER, { recursive: true });
      fs.writeFileSync(file, JSON.stringify([...old, ...r.bookmarks.filter((b) => !seen.has(b.url))], null, 1));
    }
    const counts = { signins: set, bookmarks: r.counts.bookmarks };
    log(`browser import from ${r.browser}: ${set} sign-ins (${failed} refused by the browser, ${r.counts.expired} expired, ${r.counts.locked} locked, ${r.counts.unreadable} unreadable), ${counts.bookmarks} bookmarks`);
    replay.record('import', { browser: r.browser, ...counts, expired: r.counts.expired, locked: r.counts.locked });
    if (r.note && !set && !counts.bookmarks) throw new Error(r.note);
    settings.set({ imported: counts });
    engineState();
    return counts;
  },
  'browser.open': async () => { ensureBrowser().show(); },
};

// ---------- the GNOME add-on: where windows are (only when the person installed it) ----------
let geometry = null, stopGeometry = null;
const gnome = process.env.XDG_SESSION_TYPE === 'wayland' && /GNOME/i.test(process.env.XDG_CURRENT_DESKTOP || '');
function windowFrame(snap) {
  if (!geometry || !snap?.frame) return null;
  const [, , w, h] = snap.frame;
  const r = frameLocate({ pid: snap.pid, title: snap.title, app: snap.app, frame: snap.frame, rect: { x: snap.frame[0], y: snap.frame[1], w, h } }, geometry.filter((g) => g.pid !== process.pid));
  return r ? { x: r.x, y: r.y, w, h } : null;
}

// ---------- the menu ----------
function buildMenu() {
  const s = settings.get();
  const mode = (m) => ({ type: 'radio', checked: s.mode === m, click: () => engine.call('settings.set', { mode: m }) });
  const template = [
    { label: 'Sabi', submenu: [
      { label: 'About Sabi', click: () => app.showAboutPanel() },
      { label: 'Settings', accelerator: 'CommandOrControl+,', click: () => { setShape('app', { focus: true }); } },
      { label: 'Reload', accelerator: 'CommandOrControl+R', click: () => { loadWeb(mainWin, 'main'); if (barWin) loadWeb(barWin, 'bar'); } },
      { type: 'separator' },
      { label: 'Quit', accelerator: 'CommandOrControl+Q', click: () => { quitting = true; engine?.stop('quit'); app.quit(); } },
    ] },
    { label: 'Task', submenu: [
      { label: 'New task', accelerator: 'CommandOrControl+N', click: () => { engine.stop('new task'); setShape('app', { focus: true }); } },
      { label: 'Stop', accelerator: STOP_KEYS[s.stopKey]?.accel, registerAccelerator: false, click: () => engine.stop('menu') },
      { type: 'separator' },
      { label: 'Do it for me', ...mode('auto') }, { label: 'Do one step', ...mode('step') }, { label: 'Show me', ...mode('show') },
    ] },
    { label: 'View', submenu: [
      { label: 'Sabi window', type: 'radio', checked: shape === 'app', click: () => setShape('app', { focus: true }) },
      { label: 'Small bar', type: 'radio', checked: shape === 'bar', click: () => setShape('bar', { focus: true }) },
      { type: 'separator' },
      { label: 'Keep above other windows', type: 'checkbox', checked: s.onTop, click: (i) => engine.call('settings.set', { onTop: i.checked }) },
    ] },
    { label: 'Help', submenu: [
      { label: 'How Sabi works', click: () => shell.openPath(path.join(HERE, 'README.md')) },
      { label: 'Open the replay folder', click: () => { fs.mkdirSync(path.dirname(replay.file), { recursive: true }); shell.openPath(path.dirname(replay.file)); } },
      { label: 'Open the log folder', click: () => shell.openPath(USER) },
    ] },
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  tray?.setContextMenu(menu);
  return menu;
}

// ---------- the stop key ----------
let stopAccel = null, escapeOn = false;
function registerStopKey() {
  if (stopAccel) globalShortcut.unregister(stopAccel);
  const accel = STOP_KEYS[settings.get().stopKey]?.accel;
  stopAccel = accel && globalShortcut.register(accel, () => engine.stop(`stop key ${accel}`)) ? accel : null;
  log(`stop key ${accel}: ${stopAccel ? 'registered' : 'NOT available'}`);
}
function watchEscape(task) {
  // while Sabi works by itself, Escape from the person pauses it (only seen when an X11 window has the keyboard)
  const want = !!task && task.mode === 'auto' && !['done', 'stopped', 'error', 'asking', 'waiting'].includes(task.status);
  if (want === escapeOn) return;
  escapeOn = want;
  if (want) globalShortcut.register('Escape', () => engine.personKey('Escape'));
  else globalShortcut.unregister('Escape');
}

function trayIcon() {
  const drawn = nativeImage.createFromPath(path.join(HERE, 'build', 'tray.png')); // tray@2x.png is picked up on its own
  if (!drawn.isEmpty()) return drawn;
  const n = 22, buf = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - 10.5, y - 10.5), i = (y * n + x) * 4;
    if (d <= 10) { buf[i] = 0x3d; buf[i + 1] = 0xc8; buf[i + 2] = 0xff; buf[i + 3] = 255; } // BGRA: Sabi yellow
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n });
}

// ---------- the bridge: only the Sabi server's pages and the bundled pages, top frame only ----------
function senderAllowed(e) {
  const from = e.sender, frame = e.senderFrame;
  if (!frame || frame !== from.mainFrame) return false;
  const url = frame.url;
  if (from === ringWin?.webContents) return isBundled(url);
  if (from === mainWin?.webContents || from === barWin?.webContents) return sameServer(url) || isBundled(url);
  return false;
}
ipcMain.handle('sabi:call', async (e, name, payload) => {
  if (!senderAllowed(e)) { log(`refused a call from ${e.senderFrame?.url || 'an unknown page'}`); return { ok: false, error: 'Not allowed.' }; }
  const fromBar = e.sender === barWin?.webContents;
  try {
    switch (name) {
      case 'window.shape': setShape(payload?.shape === 'bar' ? 'bar' : 'app', { focus: true }); return { ok: true };
      case 'window.min': (fromBar ? barWin : mainWin)?.minimize(); return { ok: true };
      case 'window.max': if (mainWin) { if (mainWin.isMaximized()) mainWin.unmaximize(); else mainWin.maximize(); } return { ok: true };
      case 'window.menu': Menu.getApplicationMenu()?.popup({ window: fromBar ? barWin : mainWin }); return { ok: true };
      case 'window.close': if (fromBar) setShape('app', { focus: true }); else mainWin?.close(); return { ok: true };
      case 'link.open': {
        const u = new URL(String(payload?.url || ''));
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Sabi only opens web links.');
        await shell.openExternal(u.href); return { ok: true };
      }
      case 'bar.layout': {
        if (!fromBar) return { ok: true, value: barInfo() };
        const p = payload || {}, patch = {};
        if (typeof p.open === 'boolean') patch.open = p.open;
        if (Number.isFinite(p.width)) patch.width = p.width;
        if (Number.isFinite(p.bubble)) patch.bubble = p.bubble;
        return { ok: true, value: applyBar(patch) };
      }
      case 'bar.drag': { // the page moves the window itself, so a press on Sabi can be a click (open/close) or a drag
        if (!fromBar || !barLayout) return { ok: true, value: barInfo() };
        const p = payload || {};
        if (p.phase === 'start') barDrag = { x: barLayout.x, y: barLayout.y };
        else if (p.phase === 'move' && barDrag) {
          const to = { x: barDrag.x + Math.round(Number(p.dx) || 0), y: barDrag.y + Math.round(Number(p.dy) || 0) };
          applyBar(barDragged(barDrag, p.dx, p.dy, barArea(to)));
        } else if (p.phase === 'end') barDrag = null;
        return { ok: true, value: barInfo() };
      }
      case 'bar.focus': if (barWin) { barTyping = true; barWin.setFocusable(true); barWin.focus(); } return { ok: true };
      case 'app.retry': await loadWeb(mainWin, 'main'); if (barWin) await loadWeb(barWin, 'bar'); return { ok: true };
      case 'log.open': await shell.openPath(USER); return { ok: true, value: { file: logFile.file } };
      case 'task.start': {
        const value = await engine.call(name, payload);
        // the main window gets out of the way of the app Sabi uses
        const t = engine.task;
        if (t && t.mode !== 'show' && settings.get().hideOnTask && shape === 'app') setShape('bar');
        return { ok: true, value };
      }
      case 'settings.set': {
        const before = settings.get().server;
        const value = await engine.call(name, payload);
        if (settings.get().server !== before) reloadForServer();
        return { ok: true, value };
      }
      // a click on the pointer layer ("What is this?") comes in Electron's units: the engine gets real ones
      case 'ring.picked': return { ok: true, value: await engine.call(name, payload && Number.isFinite(payload.x) ? pointToReal(payload, ringReal) : payload) };
      default: return { ok: true, value: await engine.call(name, payload) };
    }
  } catch (err) {
    if (!err?.message || /^[a-z]/.test(err.message)) log(`${name} failed:`, err?.stack || err);
    return { ok: false, error: err?.message && /^[A-Z]/.test(err.message) ? err.message : 'That did not work. Try again.' };
  }
});
/** The server changed: the windows get the new origin in their preload, so they are made again. */
function reloadForServer() {
  log('server is now', server());
  const wasBar = shape === 'bar';
  for (const w of [mainWin, barWin, ringWin]) if (w && !w.isDestroyed()) { w.removeAllListeners('close'); w.removeAllListeners('closed'); }
  const old = [mainWin, barWin, ringWin];
  mainWin = barWin = ringWin = null; ringReady = false;
  createRing(); createMainWindow({ show: !wasBar });
  if (wasBar) { shape = 'app'; setShape('bar'); }
  for (const w of old) if (w && !w.isDestroyed()) w.destroy();
}
ipcMain.on('browser-nav', (e, { cmd, arg }) => { if (browser && e.sender === browser.bar.webContents) browser.nav(cmd, arg); });
ipcMain.handle('browser-info', (e) => (browser && e.sender === browser.bar.webContents ? browser.info() : null));
ipcMain.handle('browser-state', () => ({ settings: { theme: settings.get().theme } }));

app.setAboutPanelOptions({ applicationName: 'Sabi', applicationVersion: require('./package.json').version, version: require('./package.json').version, copyright: 'Sabi teaches you anything and helps you use your computer.', ...(fs.existsSync(APP_ICON) ? { iconPath: APP_ICON } : {}) });
app.whenReady().then(async () => {
  serveFiles();
  telemetry.track('app_start', { startAs: process.argv.includes('--bar') ? 'bar' : settings.get().startAs, firstRun: FIRST_RUN, serverKind: serverKind(server()) });
  const primary = screen.getPrimaryDisplay();
  if (SIM) {
    const { createSim } = require('./lib/sim.cjs');
    sim = createSim({ BrowserWindow, display: primary, shotFile: process.env.SABI_DRY_SHOT || path.join(USER, 'sim-shot.png'), log });
    await sim.start();
    reader = sim.reader;
    control.events.on('dry', (m) => sim.play(m.action).catch((e) => log('sim', e.message)));
    const realShot = control.shot;
    control.shot = async (opts) => { if (!opts?.reuse) await sim.capture().catch(() => {}); return realShot(opts); }; // a fresh picture of the pretend desktop
    const realApps = control.apps;
    control.apps = async () => ({ ok: true, apps: sim.apps, real: (await realApps().catch(() => ({}))).apps?.length || 0 });
  }
  createRing();
  shape = process.argv.includes('--bar') ? 'bar' : settings.get().startAs; // `--bar`: start as the small bar
  createMainWindow({ show: shape === 'app' });
  createBar();
  if (shape === 'bar') { shape = 'app'; setShape('bar', { focus: true }); }
  try { tray = new Tray(trayIcon()); tray.setToolTip('Sabi'); tray.on('click', () => setShape('app', { focus: true })); } catch { tray = null; }
  engine = createEngine({
    platform: process.platform, settings, history, control, reader, brain, ring, replay, log, ocr: require('./lib/ocr.cjs').createOcr({ log }),
    tokenFile: TOKEN_FILE, telemetry, version: VERSION,
    hasToken: () => { try { return fs.statSync(TOKEN_FILE).size > 0; } catch { return false; } },
    browserApi,
    shape: () => shape,
    emit: (ev, data) => { broadcast(ev, data); if (ev === 'task') { watchEscape(data); updateBarFocus(); } },
    beforePermission: stepAsideForSystem,
    afterPermission: backFromSystem,
    speak,
    displayFor: (p) => {
      const all = realDisplays();
      const st = control.info.stream;
      return displayForStream(all, { position: st?.position, size: st?.size, monitor: control.info.monitor }) || displayAt(all, p);
    },
    cursor: () => { const c = screen.getCursorScreenPoint(); return pointToReal(c, toReal(screen.getDisplayNearestPoint(c))); },
    selfWindows: () => [mainWin, barWin, browser?.win].filter((w) => w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()).map((w) => { const b = w.getBounds(); return rectToReal(b, screen.getDisplayMatching(b)); }),
    stepAside: (p) => {
      // Sabi's window covers the thing: the main window becomes the bar, and the bar moves away from it
      if (shape === 'app') setShape('bar');
      if (!barWin || !barLayout) return;
      // `p` is in real units; the bar is one of Sabi's windows, in Electron's. If the bar lies over the thing,
      // Sabi's circle goes to the other half of the screen (top or bottom); the bar keeps its width and side.
      const q = toDip(p, displayAt(realDisplays(), p));
      barAwayFrom({ x: q.x, y: q.y, width: 0, height: 0 });
    },
    isSelf: (w) => w && (w.pid === process.pid || /^(Sabi|Sabi bar|Sabi pointer|Sabi's browser|Sabi test desktop)$/.test(w.title || '') || /^(sabi|sabi-overlay|sabi-desktop|dev\.sabi\.app|electron)$/i.test(w.app || '')),
    windowFrame,
    selfFocused: () => [mainWin, barWin].some((w) => w && !w.isDestroyed() && w.isFocused()),
    unfocusSelf: () => {
      if (shape === 'app') setShape('bar');
      if (!barWin) return;
      // B5d: hide the bar for a moment instead of blur(): on X11 blur() leaves NO window with the keyboard (the
      // owner's Ctrl+L went nowhere); hiding it makes the window manager give the keyboard to the app below
      barTyping = false; updateBarFocus();
      if (barWin.isFocused() || barWin.isVisible()) { barWin.hide(); setTimeout(() => barWin && !barWin.isDestroyed() && shape === 'bar' && barWin.showInactive(), 300); }
    },
    browserSurface: async () => { const b = ensureBrowser(); b.show(); await b.ensure(); return browserSurface(b); },
    onSettings: (s, before) => {
      if (s.stopKey !== before.stopKey) registerStopKey();
      if (s.telemetry !== before.telemetry) telemetry.setEnabled(s.telemetry && TELEMETRY_ENV); // off: the queue goes too
      if (s.server !== before.server) telemetry.setServer(s.server);
      if (s.theme !== before.theme) browser?.setTheme(s.theme);
      if (s.onTop !== before.onTop) mainWin?.setAlwaysOnTop(s.onTop, 'floating');
      if (JSON.stringify(s.pointer) !== JSON.stringify(before.pointer)) send(ringWin, 'style', { color: s.pointer.color, size: s.pointer.size, ring: s.pointer.ring });
      buildMenu();
    },
  });
  buildMenu();
  registerStopKey();
  const ping = await engine.init({ restore: !DRY && !SIM && !process.argv.includes('--self-test') });
  log(`control: ${ping.ok ? (ping.dry ? 'DRY (input is logged, not sent)' : `portal ${ping.portal ? 'available' : 'missing'}, ydotool ${ping.ydotool ? 'available' : 'missing'}`) : ping.error}; see ${engine.perms.see}, control ${engine.perms.control}`);
  if (!SIM) reader.start().catch((e) => log('reader not available:', e.message));
  if (gnome && !SIM) stopGeometry = watchWindows((rows) => { geometry = Array.isArray(rows) ? rows : null; });
  replay.record('session', { started: new Date().toISOString(), session: process.env.XDG_SESSION_TYPE || 'unknown', dry: DRY });
  log('server:', server(), '| replay log:', replay.file, '| settings:', settings.file);
  console.log('[sabi-helper] log file:', logFile.file);
  screen.on('display-metrics-changed', () => { if (barWin) applyBar(); });
  if (DRIVE) require(path.resolve(DRIVE))({ app, ring, realDisplays, get appWin() { return mainWin; }, get mainWin() { return mainWin; }, get barWin() { return barWin; }, get ringWin() { return ringWin; }, get browser() { return browser; }, get sim() { return sim; }, get reader() { return reader; }, get shape() { return shape; }, get offline() { return offline; }, engine, control, brain, settings, history, replay, log, setShape, buildMenu, ensureBrowser, stepAsideForSystem, backFromSystem, get ringReady() { return ringReady; }, Menu, screen, session: webSession });
});
// a second launch focuses this one (`--bar` from the launcher's "Small bar" action switches to the bar)
app.on('second-instance', (_e, argv) => setShape(argv.includes('--bar') ? 'bar' : 'app', { focus: true }));
app.on('before-quit', () => { quitting = true; });
// reports still waiting go before Sabi closes (at most 1.5 s); what cannot go stays on disk for the next start
let reportsSent = false;
app.on('before-quit', (e) => {
  if (reportsSent || !telemetry.pending()) return;
  reportsSent = true; e.preventDefault();
  telemetry.flush({ timeoutMs: 1500 }).finally(() => app.quit());
});
// a page or a helper process of Electron that died (not a clean exit): reported, no stack
app.on('render-process-gone', (_e, _wc, d) => { if (d?.reason !== 'clean-exit') telemetry.error({ type: 'RenderProcessGone', message: `${d?.reason} (exit code ${d?.exitCode})` }, { source: 'renderer-gone', handled: false }); });
app.on('child-process-gone', (_e, d) => { if (d?.reason !== 'clean-exit') telemetry.error({ type: 'ChildProcessGone', message: `${d?.type} ${d?.reason} (exit code ${d?.exitCode})` }, { source: 'child-gone', handled: false }); });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { globalShortcut.unregisterAll(); stopGeometry?.(); reader.stop?.(); control.releaseAll().catch(() => {}); setTimeout(() => control.stop(), 50); sim?.stop(); });
