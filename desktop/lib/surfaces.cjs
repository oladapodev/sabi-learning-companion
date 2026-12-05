// The two places Sabi can work: its own browser, and a desktop app window read through the system's
// accessibility service. Both give the task runner the same small interface:
//   snapshot() -> screen for the brain;  spotFor(el) -> where to point;  act(action);  settle();  canAct(action)
const { expectedChange } = require('./expected-change.cjs');
const { appOnList } = require('./settings.cjs');

const MAX = 150;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** In-view things first (in reading order), then things further down the page. */
function rank(elements) {
  const inView = elements.filter((e) => !e.offscreen), off = elements.filter((e) => e.offscreen);
  return [...inView, ...off].slice(0, MAX);
}

function browserSurface(browser) {
  return {
    kind: 'browser',
    name: "Sabi's browser",
    async snapshot() {
      const s = await browser.snapshot();
      return { title: s.title, url: s.url, w: s.vw, h: s.vh, elements: rank(s.elements) };
    },
    async spotFor(el) {
      const at = await browser.page.locate(el.id).catch(() => null);
      if (!at || at.error) return null;
      const o = browser.origin();
      return { kind: 'screen', rect: { x: o.x + at.rect.x, y: o.y + at.rect.y, w: at.rect.w, h: at.rect.h } };
    },
    canAct: () => true,
    async act(action, { charMs = 60, shouldStop } = {}) {
      const p = browser.page;
      switch (action.type) {
        case 'click': return p.click(action.target);
        case 'type': return p.type(action.target, action.text, { delay: charMs, shouldStop });
        case 'key': return p.key(action.key);
        case 'scroll': return p.scroll(action.direction);
        case 'open': return { ok: await browser.open(action.url) };
        default: return { ok: false, error: 'not supported' };
      }
    },
    async settle(action) { if (action?.type === 'type') return sleep(120); return browser.settle(); },
  };
}

/** A desktop window. `toDip` turns screen pixels into the overlay's units. */
function desktopSurface(reader, win, { getSettings, toDip = (r) => r, getPicture = () => null }) {
  let last = null; // { coords, frame, abs: Map(id -> element in screen pixels) }
  return {
    kind: 'desktop',
    name: win.app,
    window: win,
    async snapshot() {
      if (appOnList(getSettings().neverApps, win.app)) throw new Error('app blocked');
      const r = win.visual ? { ok: false } : await reader.snapshot(win.window, { pid: win.pid, title: win.title });
      const picture = getPicture();
      if ((!r.ok || !r.elements.some((el) => !['label', 'status', 'heading'].includes(el.role))) && picture) {
        last = null;
        return { app: win.app, title: win.title, w: picture.w, h: picture.h, image: picture.image, elements: [] };
      }
      if (!r.ok) throw new Error(r.error || 'read failed');
      const [fx, fy, fw, fh] = r.frame || [0, 0, 0, 0];
      const abs = new Map();
      const elements = [];
      for (const e of r.elements) {
        if (elements.length >= MAX) break;
        const { actions, ...rest } = e;
        abs.set(e.id, rest);
        // the brain gets positions inside the window, so "top right" means the top right of this window
        elements.push(r.coords === 'screen' ? { ...rest, x: e.x - fx, y: e.y - fy } : rest);
      }
      last = { identity: { pid: r.pid, title: r.title, app: r.app, frame: r.frame }, coords: r.coords, frame: { x: fx, y: fy, w: fw, h: fh }, abs, elements };
      return { title: r.title, popup: r.popup, app: r.app, w: fw || undefined, h: fh || undefined, positions: r.coords !== 'none', elements };
    },
    async observe(before, action, target, previousSpot) {
      const after = await this.snapshot();
      const difference = expectedChange(before, after, action, target);
      if (difference) return { kind: 'observed', difference };
      if (!previousSpot?.anchor || !target) return null;
      const controls = after.elements.filter((el) => el.role === target.role && el.name === target.name);
      if (controls.length !== 1) return null;
      const spot = await this.spotFor(controls[0]);
      return spot?.anchor ? { spot } : null;
    },
    async spotFor(el) {
      if (!last || el.w <= 0 || el.h <= 0) return null;
      if (last.coords === 'screen') { const a = last.abs.get(el.id); return a ? { kind: 'screen', rect: toDip({ x: a.x, y: a.y, w: a.w, h: a.h }) } : null; }
      if (last.coords === 'window') {
        // Native Wayland apps only say where things are inside their window. Draw a small map of the window in the panel.
        return { kind: 'map', anchor: { ...last.identity, rect: { x: el.x, y: el.y, w: el.w, h: el.h } }, app: win.app, frame: { w: last.frame.w, h: last.frame.h }, rect: { x: el.x, y: el.y, w: el.w, h: el.h },
          boxes: last.elements.filter((e) => e.w > 4 && e.h > 4 && e.w < last.frame.w * 0.95).slice(0, 80).map((e) => [e.x, e.y, e.w, e.h]) };
      }
      return null;
    },
    canAct(action) {
      if (action.approximate || action.type === 'key' || action.type === 'scroll' || action.type === 'open') return 'person'; // no keyboard or mouse in this round
      return appOnList(getSettings().allowApps, win.app) ? true : 'ask-app';
    },
    async act(action, { charMs = 60, shouldStop } = {}) {
      if (action.type === 'click') return reader.act(action.target, 'press');
      if (action.type === 'type') {
        // no key presses: the text is set through the app's own text box, one more letter each time, so it reads like typing
        const text = String(action.text);
        for (let i = 1; i <= text.length; i++) {
          if (shouldStop?.()) return { ok: false, error: 'stopped' };
          const r = await reader.act(action.target, 'set_text', text.slice(0, i));
          if (!r.ok) return r;
          if (charMs) await sleep(charMs);
        }
        return { ok: true };
      }
      return { ok: false, error: 'not supported' };
    },
    settle: () => sleep(450),
  };
}

module.exports = { browserSurface, desktopSurface, rank };
