// Where the small bar's window goes. Pure maths, so it is unit tested (tests/bar-layout.test.cjs).
//
// The bar is anchored at Sabi's circle: `x, y` is the top-left of that circle on the screen. Everything else is
// laid out from it, so the circle never jumps when the pill opens, closes, or shows a speech bubble:
//   closed            -> the window is only the circle (H x H)
//   open              -> the pill grows from the circle to the right, or to the left when there is no room
//   open with bubble  -> Sabi's words sit above the pill, or below it when there is no room above
// The window is never resizable by the window manager: its size only changes here. (Dragging the old, resizable
// bar near its edge stretched it instead of moving it.)
const fs = require('node:fs');
const path = require('node:path');

const H = 72, MIN_W = 340, MAX_W = 1100, DEFAULT_W = 560, GAP = 8, MAX_BUBBLE = 360;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const int = (v, d) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);

/** A saved or sent bar state made safe. `wa` is the work area of the screen the bar is on. */
function clean(s = {}, wa) {
  return {
    x: clamp(int(s.x, wa.x + Math.round((wa.width - DEFAULT_W) / 2)), wa.x, wa.x + wa.width - H),
    y: clamp(int(s.y, wa.y + wa.height - H - 24), wa.y, wa.y + wa.height - H),
    width: clamp(int(s.width, DEFAULT_W), MIN_W, MAX_W),
    open: s.open !== false,
    bubble: clamp(int(s.bubble, 0), 0, MAX_BUBBLE),
  };
}

/** The window rectangle for a bar state, and which way the pill and the bubble go. */
function layout(state, wa) {
  const s = clean(state, wa);
  const right = wa.x + wa.width, bottom = wa.y + wa.height;
  let width = H, side = 'right', up = true, bubble = 0;
  if (s.open) {
    const roomRight = right - s.x, roomLeft = s.x + H - wa.x;
    width = Math.min(s.width, wa.width);
    if (width <= roomRight) side = 'right';
    else if (width <= roomLeft) side = 'left';
    else { side = roomRight >= roomLeft ? 'right' : 'left'; width = Math.max(H, Math.min(width, Math.max(roomRight, roomLeft))); }
    if (s.bubble > 0) {
      const roomUp = s.y - GAP - wa.y, roomDown = bottom - (s.y + H) - GAP;
      up = s.bubble <= roomUp || roomUp >= roomDown;
      bubble = Math.max(0, Math.min(s.bubble, up ? roomUp : roomDown));
    }
  }
  const extra = bubble ? bubble + GAP : 0;
  return {
    bounds: { x: side === 'right' ? s.x : s.x + H - width, y: up ? s.y - extra : s.y, width, height: H + extra },
    side, up, bubble, width: s.width, open: s.open, x: s.x, y: s.y,
  };
}

/** The anchor after the person dragged by (dx, dy) from `from`, kept on the screen. */
function dragged(from, dx, dy, wa) {
  return { x: clamp(from.x + int(dx, 0), wa.x, wa.x + wa.width - H), y: clamp(from.y + int(dy, 0), wa.y, wa.y + wa.height - H) };
}

/** The anchor that matches a window rectangle the window manager moved (Super + drag), for the same side/up. */
function anchorOf(bounds, l) {
  return { x: l.side === 'right' ? bounds.x : bounds.x + bounds.width - H, y: l.up ? bounds.y + bounds.height - H : bounds.y };
}

/** Saved place, width and open/closed of the bar (bar.json in the app's data folder). */
function createBarStore(dir) {
  const file = path.join(dir, 'bar.json');
  let value = {};
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { value = {}; }
  let timer = null;
  return {
    get: () => value,
    set(patch) {
      value = { ...value, ...patch };
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { x, y, width, open } = value;
        try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ x, y, width, open })); } catch { /* kept in memory */ }
      }, 250);
      return value;
    },
  };
}

module.exports = { H, MIN_W, MAX_W, DEFAULT_W, GAP, MAX_BUBBLE, clean, layout, dragged, anchorOf, createBarStore };
