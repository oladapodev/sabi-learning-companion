// Sabi Desktop Helper: a permissioned overlay that draws guidance ON TOP of real software.
// It never clicks or types into other apps. The learner does all actions; Sabi only points and checks.
const { app, BrowserWindow, ipcMain, screen, session, desktopCapturer, globalShortcut, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { checkYamSheet, templateCSV } = require('./calc-check.cjs');
const { createReplay } = require('./replay.cjs');

// On GNOME Wayland, normal Wayland windows cannot stay above other apps. Running through
// XWayland lets the overlay request "always on top" and an input-transparent (click-through) region.
// The platform must be chosen on the command line before Chromium starts, so relaunch if needed.
const wantX11 = process.env.XDG_SESSION_TYPE === 'wayland' && !process.argv.includes('--native-wayland');
if (wantX11 && !process.argv.some((a) => a.startsWith('--ozone-platform'))) {
  app.relaunch({ args: [...process.argv.slice(1), '--ozone-platform=x11'] });
  app.exit(0);
}
const OZONE = (process.argv.find((a) => a.startsWith('--ozone-platform=')) || '=wayland/default').split('=')[1];
// The Haswell GPU process crashes here (observed); software compositing still supports ARGB transparency on X11.
if (!process.argv.includes('--gpu')) app.disableHardwareAcceleration();
// XWayland reported a fractional scale here; pin 1:1 so overlay pixels match screen pixels.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// Screen capture on Wayland goes through the desktop portal (GNOME shows its own permission dialog).
app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');

const SHEET_DIR = path.join(os.homedir(), 'Documents', 'Sabi');
const SHEET = path.join(SHEET_DIR, 'sales-book.csv');
const replay = createReplay(path.join(SHEET_DIR, 'replays'));
const PANEL_W = 320, BUBBLE = 72;
const WEB_APP = 'http://127.0.0.1:5173/';
let panel, overlay;
let state = { overlay: false, clickThrough: true, mode: 'idle', capturing: false };
const log = (...a) => console.log('[sabi-overlay]', ...a);

function broadcast() {
  replay.record('mode', { overlay: state.overlay, clickThrough: state.clickThrough, mode: state.mode, capturing: state.capturing });
  for (const w of [panel, overlay]) if (w && !w.isDestroyed()) w.webContents.send('state', state);
}

function createOverlay() {
  const { bounds } = screen.getPrimaryDisplay();
  overlay = new BrowserWindow({
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    transparent: true, frame: false, type: process.platform === 'linux' ? 'dock' : undefined, resizable: false, movable: false, skipTaskbar: true,
    focusable: false, hasShadow: false, show: false, alwaysOnTop: true, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true);
  overlay.loadFile(path.join(__dirname, 'overlay.html'));
  overlay.on('closed', () => { overlay = null; });
}

function raise() {
  if (!overlay) return;
  const { bounds } = screen.getPrimaryDisplay();
  overlay.setBounds(bounds);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.moveTop();
}

function applyClickThrough() {
  if (!overlay) return;
  const through = state.clickThrough && state.mode === 'idle';
  overlay.setIgnoreMouseEvents(through, { forward: true });
  overlay.setFocusable(!through);
  if (!through) overlay.focus();
}

function emergencyStop(reason) {
  log('EMERGENCY STOP', reason || '');
  replay.record('stop', { reason: reason || '' });
  state = { overlay: false, clickThrough: true, mode: 'idle', capturing: false };
  if (overlay) { overlay.webContents.send('clear'); overlay.hide(); }
  if (panel) panel.webContents.send('stop-capture');
  broadcast();
  if (panel) { panel.show(); panel.focus(); }
}

app.whenReady().then(() => {
  // Visible, user-chosen screen sharing only: the OS picker decides what (if anything) is shared.
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      cb(sources[0] ? { video: sources[0] } : {});
    } catch (e) { log('capture refused', e.message); cb({}); }
  }, { useSystemPicker: true });

  const wa = screen.getPrimaryDisplay().workArea;
  panel = new BrowserWindow({
    width: PANEL_W, height: 560, x: wa.x + wa.width - PANEL_W - 24, y: wa.y + 24,
    title: 'Sabi Desktop Helper', alwaysOnTop: true, frame: false, transparent: true, resizable: false,
    backgroundColor: '#00000000', hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  panel.setAlwaysOnTop(true, 'floating');
  panel.loadFile(path.join(__dirname, 'panel.html'));
  panel.on('closed', () => app.quit());
  createOverlay();
  replay.record('session', { started: new Date().toISOString(), session: process.env.XDG_SESSION_TYPE || 'unknown', video: false });
  log('replay log:', replay.file);

  for (const acc of ['CommandOrControl+Alt+Escape', 'CommandOrControl+Shift+F12']) {
    const ok = globalShortcut.register(acc, () => emergencyStop(`shortcut ${acc}`));
    log(`global shortcut ${acc}: ${ok ? 'registered' : 'NOT available'}`);
  }
  if (process.argv.includes('--self-test')) selfTest();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

ipcMain.handle('get-state', () => ({ ...state, sheet: SHEET, session: process.env.XDG_SESSION_TYPE || 'unknown', ozone: OZONE }));
ipcMain.handle('overlay', (_e, show) => {
  state.overlay = !!show;
  if (show) { overlay.showInactive(); raise(); } else overlay.hide();
  applyClickThrough(); broadcast(); return state;
});
ipcMain.handle('click-through', (_e, on) => { state.clickThrough = !!on; if (on) state.mode = 'idle'; applyClickThrough(); broadcast(); return state; });
ipcMain.handle('mode', (_e, mode) => {
  if (!['idle', 'draw', 'point'].includes(mode)) return state;
  state.mode = mode;
  if (mode !== 'idle' && !state.overlay) { state.overlay = true; overlay.showInactive(); raise(); }
  applyClickThrough(); broadcast(); return state;
});
ipcMain.handle('callout', (_e, c) => { replay.record('annotation', c); overlay?.webContents.send('callout', c); return true; });
// Panel fits its content; collapsed it becomes a small round bubble. Clamped so it can never cover the screen.
ipcMain.handle('panel-size', (_e, { height, collapsed }) => {
  if (!panel) return;
  const b = panel.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const w = collapsed ? BUBBLE : PANEL_W;
  const h = collapsed ? BUBBLE : Math.max(200, Math.min(Math.ceil(Number(height) || 560), wa.height - 16));
  const right = b.x + b.width; // keep the right edge anchored so the bubble stays where the panel was
  const x = Math.max(wa.x, Math.min(right - w, wa.x + wa.width - w));
  const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - h));
  panel.setBounds({ x, y, width: w, height: h });
});
ipcMain.on('record', (_e, ev) => { if (ev && typeof ev.kind === 'string') replay.record(ev.kind, ev.payload); });
// "Talk" opens Sabi's own tutor page in the browser. Fixed URL only; nothing else is launched.
ipcMain.handle('open-tutor', () => shell.openExternal(WEB_APP));
ipcMain.handle('replay-file', () => replay.file);
ipcMain.handle('clear', () => { overlay?.webContents.send('clear'); return true; });
ipcMain.handle('emergency-stop', () => { emergencyStop('button'); return state; });
ipcMain.handle('capturing', (_e, on) => { state.capturing = !!on; broadcast(); return state; });
ipcMain.on('pointed', (_e, p) => { state.mode = 'idle'; applyClickThrough(); panel?.webContents.send('pointed', p); broadcast(); });
ipcMain.on('overlay-escape', () => emergencyStop('Escape key on overlay'));

ipcMain.handle('open-sheet', async () => {
  fs.mkdirSync(SHEET_DIR, { recursive: true });
  if (!fs.existsSync(SHEET)) fs.writeFileSync(SHEET, templateCSV());
  const p = spawn('localc', ['--calc', SHEET], { detached: true, stdio: 'ignore' });
  p.on('error', () => shell.openPath(SHEET));
  p.unref();
  return SHEET;
});
ipcMain.handle('check-sheet', () => {
  if (!fs.existsSync(SHEET)) return { ok: false, messages: [{ cell: '-', ok: false, say: 'The sales book file does not exist yet. Press "Open my sales book" first.' }] };
  const st = fs.statSync(SHEET);
  const res = { ...checkYamSheet(fs.readFileSync(SHEET, 'utf8')), savedAt: st.mtime.toLocaleTimeString() };
  replay.record('check', { ok: res.ok, messages: res.messages });
  return res;
});

// Automated smoke test: windows exist, overlay is on top + click-through, IPC works, then quit.
async function selfTest() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(1500);
  const out = {};
  overlay.showInactive(); raise(); state.overlay = true; applyClickThrough();
  await wait(800);
  out.overlayVisible = overlay.isVisible();
  out.overlayAlwaysOnTop = overlay.isAlwaysOnTop();
  out.overlayBounds = overlay.getBounds();
  out.display = screen.getPrimaryDisplay().bounds;
  out.ozone = OZONE;
  out.overlayTitle = overlay.getTitle();
  overlay.webContents.send('callout', { x: 300, y: 200, text: 'Self-test callout' });
  await wait(500);
  out.calloutRendered = await overlay.webContents.executeJavaScript("document.querySelectorAll('.callout').length");
  emergencyStop('self-test');
  await wait(300);
  out.afterStopVisible = overlay.isVisible();
  out.afterStopCallouts = await overlay.webContents.executeJavaScript("document.querySelectorAll('.callout').length");
  console.log('SELFTEST ' + JSON.stringify(out));
  if (!process.argv.includes('--keep')) app.quit();
  else { overlay.showInactive(); raise(); state.overlay = true; applyClickThrough(); }
}
