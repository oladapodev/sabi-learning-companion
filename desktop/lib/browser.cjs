// Sabi's own browser: a window that is clearly Sabi's (a slim flat toolbar) with the page in a WebContentsView.
// Rules: only http and https; no new windows (links open in the same view); downloads and permission prompts
// (camera, microphone, location, notifications...) are refused unless the person says yes in the panel;
// its sign-ins are kept apart from the person's own browser (separate session).
const { BaseWindow, WebContentsView, session } = require('electron');
const path = require('node:path');
const { createPage } = require('./page.cjs');

const TOOLBAR_H = 60;
const okUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };
/** What the person typed in the address box, as a URL (a search on DuckDuckGo when it is not an address). */
function toUrl(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return okUrl(t) ? t : null;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(t)) return 'http://' + t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t)) return 'https://' + t;
  return 'https://duckduckgo.com/?q=' + encodeURIComponent(t);
}

function createBrowser({ bounds, preload, toolbarUrl, ask, log = () => {}, onChange = () => {}, theme = 'dark' }) {
  const ses = session.fromPartition('persist:sabi-browser');
  // Permission prompts: refused unless the person says yes in the panel.
  const NAMES = { media: 'use your camera or microphone', geolocation: 'know where you are', notifications: 'show notifications', midi: 'use music devices', 'clipboard-read': 'read your clipboard', 'display-capture': 'see your screen', fullscreen: null, 'pointerLock': 'take over your mouse' };
  ses.setPermissionRequestHandler(async (wc, permission, cb, details) => {
    if (permission === 'fullscreen') return cb(true);
    const what = NAMES[permission] || `use "${permission}"`;
    let host = ''; try { host = new URL(details.requestingUrl || wc.getURL()).host; } catch { /* none */ }
    cb(await ask({ kind: 'permission', say: `The page ${host} wants to ${what}. Allow it this time?` }));
  });
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (event, item) => {
    item.pause();
    ask({ kind: 'download', say: `The page wants to save a file on your computer: ${item.getFilename()}. Save it in your Downloads folder?` }).then((yes) => {
      if (yes && !item.isDone()) { item.setSavePath(path.join(require('electron').app.getPath('downloads'), path.basename(item.getFilename()))); item.resume(); }
      else item.cancel();
    });
  });

  const win = new BaseWindow({ ...bounds, title: "Sabi's browser", backgroundColor: theme === 'light' ? '#FFFFFF' : '#0A0A0B', show: false, autoHideMenuBar: true });
  const bar = new WebContentsView({ webPreferences: { preload, contextIsolation: true, sandbox: true } });
  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
  bar.setBackgroundColor(theme === 'light' ? '#FFFFFF' : '#0A0A0B');
  win.contentView.addChildView(view);
  win.contentView.addChildView(bar);
  const layout = () => { const b = win.getContentBounds(); bar.setBounds({ x: 0, y: 0, width: b.width, height: TOOLBAR_H }); view.setBounds({ x: 0, y: TOOLBAR_H, width: b.width, height: Math.max(0, b.height - TOOLBAR_H) }); };
  win.on('resize', layout); layout();
  bar.webContents.loadURL(toolbarUrl);

  const wc = view.webContents;
  const page = createPage(wc);
  // Navigation: http and https only. New windows open in the same view.
  const guard = (e, legacyUrl) => { const url = String(e?.url ?? legacyUrl ?? ''); if (!okUrl(url)) { e.preventDefault(); log('blocked navigation to', url.slice(0, 80)); } };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.setWindowOpenHandler(({ url }) => { if (okUrl(url)) wc.loadURL(url); return { action: 'deny' }; });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  const info = () => ({ url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward() });
  for (const ev of ['did-start-loading', 'did-stop-loading', 'page-title-updated', 'did-navigate', 'did-navigate-in-page']) wc.on(ev, () => { const i = info(); bar.webContents.send('browser', i); onChange(i); });

  let attached = null;
  const ensure = () => (attached ||= page.attach().catch((e) => { attached = null; throw e; }));

  /** Waits until the page has finished loading (or ms passed), so the next read sees the new page. */
  async function settle(ms = 4000) {
    await new Promise((r) => setTimeout(r, 250));
    if (!wc.isLoading()) return;
    await new Promise((r) => { const t = setTimeout(r, ms); wc.once('did-stop-loading', () => { clearTimeout(t); setTimeout(r, 150); }); });
  }
  return {
    win, view, bar, page, wc,
    show() { if (!win.isVisible()) win.show(); win.focus(); },
    async open(url) { if (!okUrl(url)) return false; await ensure(); await wc.loadURL(url).catch((e) => log('load failed', e.message)); return true; },
    nav(cmd, arg) {
      if (cmd === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (cmd === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (cmd === 'reload') wc.reload();
      else if (cmd === 'go') { const u = toUrl(arg); if (u) wc.loadURL(u).catch(() => {}); }
    },
    info,
    async snapshot() { await ensure(); return page.snapshot(); },
    /** The page area's top-left on screen, in DIP. */
    origin() { const b = win.getContentBounds(); const v = view.getBounds(); return { x: b.x + v.x, y: b.y + v.y }; },
    settle,
    ensure,
    setTheme(t) { const c = t === 'light' ? '#FFFFFF' : '#0A0A0B'; win.setBackgroundColor(c); bar.setBackgroundColor(c); bar.webContents.send('theme', t); },
    isAlive: () => !win.isDestroyed(),
  };
}

module.exports = { createBrowser, toUrl, okUrl, TOOLBAR_H };
