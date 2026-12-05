// The pretend desktop for dry runs (SABI_SIM=1, used with SABI_DRY=1 on a virtual display only).
// desktop/sim/desktop.html plays the apps. The dry control helper logs every input and reports it as an event;
// this module plays that input into the pretend desktop's own window (never into anything else), reads it like
// the accessibility service would, and keeps a picture of it in a file for the dry helper to serve.
const path = require('node:path');
const fs = require('node:fs');

const SIM_APPS = [
  { id: 'org.gnome.Calculator.desktop', name: 'Calculator', exec: 'gnome-calculator', keywords: ['calculation'] },
  { id: 'org.gnome.TextEditor.desktop', name: 'Text Editor', generic: 'Text Editor', exec: 'gnome-text-editor', keywords: ['write'] },
  { id: 'org.gnome.Nautilus.desktop', name: 'Files', exec: 'nautilus', keywords: ['folder'] },
  { id: 'sabi-mail.desktop', name: 'Mail', exec: 'sabi-mail', keywords: ['email'] },
];

function createSim({ BrowserWindow, display, shotFile, log = () => {} }) {
  const b = display.bounds;
  const win = new BrowserWindow({ x: b.x, y: b.y, width: b.width, height: b.height, frame: false, show: true, title: 'Sabi test desktop', webPreferences: { sandbox: true, backgroundThrottling: false } });
  const ready = win.loadFile(path.join(__dirname, '..', 'sim', 'desktop.html'));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  let timer = null;
  async function capture() {
    if (win.isDestroyed()) return;
    const img = await win.webContents.capturePage();
    const tmp = shotFile + '.tmp';
    fs.writeFileSync(tmp, img.toJPEG(95));
    fs.renameSync(tmp, shotFile);
  }
  const KEYCODES = { Enter: 'Enter', Escape: 'Escape', Backspace: 'Backspace', Tab: 'Tab' };
  async function play(a) {
    // dry input -> the pretend desktop (monitor pixels = page pixels on the virtual display at scale 1)
    const wc = win.webContents;
    if (a.type === 'launch') { await js(`simLaunch(${JSON.stringify(a.id)})`); }
    else if (a.type === 'click' || a.type === 'double') {
      const x = Math.round(a.x - 0), y = Math.round(a.y - 0);
      for (let i = 0; i < (a.type === 'double' ? 2 : 1); i++) {
        wc.sendInputEvent({ type: 'mouseMove', x, y });
        wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: i + 1 });
        wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: i + 1 });
      }
    } else if (a.type === 'type') {
      for (const ch of String(a.text || '')) { wc.sendInputEvent({ type: 'keyDown', keyCode: ch }); wc.sendInputEvent({ type: 'char', keyCode: ch }); wc.sendInputEvent({ type: 'keyUp', keyCode: ch }); }
    } else if (a.type === 'key') {
      const parts = String(a.key).split('+'); const main = parts.pop();
      const modifiers = parts.map((m) => m.toLowerCase()).map((m) => (m === 'ctrl' ? 'control' : m));
      const keyCode = KEYCODES[main] || main;
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (main.length === 1) wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    }
  }
  const reader = {
    start: async () => true,
    async list() {
      await ready;
      const l = await js('simList()');
      return { ok: true, windows: l.ok ? [{ window: l.window, app: l.app, pid: l.pid, title: l.title, active: true }] : [] };
    },
    async snapshot() {
      await ready;
      const l = await js('simList()');
      // SABI_SIM_COORDS=none: act like a toolkit that gives no places (GTK 4 on X11), so pictures must be used
      if (l.ok && process.env.SABI_SIM_COORDS === 'none') return { ...l, coords: 'none', frame: [0, 0, 0, 0], elements: l.elements.map((e) => ({ ...e, x: 0, y: 0 })) };
      return l;
    },
    async act(id, action, text) { return js(`simAct(${JSON.stringify(id)}, ${JSON.stringify(action)}, ${JSON.stringify(text ?? null)})`); },
    stop() {},
  };
  return {
    win, reader, play, capture, apps: SIM_APPS,
    async start() {
      await ready;
      for (let i = 0; i < 20; i++) { try { await new Promise((r) => setTimeout(r, 150)); await capture(); break; } catch (e) { if (i === 19) log('sim picture failed:', e.message); } }
    },
    stop() { clearInterval(timer); },
  };
}

module.exports = { createSim, SIM_APPS };
