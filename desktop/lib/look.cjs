// How Sabi looks at an app (docs/design/COMPUTER_HELPER_PLAN.md "How it sees", APP_CONTRACT.md v2). Pure, tested in
// desktop/tests/look.test.cjs. Spaces as in locate.cjs: L = logical screen pixels (Electron DIP), M = pixels of the
// monitor picture.
//
// Order of looking: the accessibility list first, no picture. A picture only when the list is empty or poor, the
// wanted thing is not in it, a place is needed and the list has none, or the planner says it must see. A picture
// is always cut to the window of the app Sabi uses (never the whole screen, never the top bar or dock).
const { spaces } = require('./locate.cjs');

const PRESSABLE = new Set(['button', 'link', 'menuitem', 'tab', 'option', 'switch', 'checkbox', 'radio', 'cell', 'textbox', 'combobox', 'spinbutton', 'password']);
/** At least three named things the person could press or fill: the list is good enough to work from. */
const goodList = (snap) => !!snap?.ok && (snap.elements || []).filter((e) => PRESSABLE.has(e.role) && e.name).length >= 3;

const area = (r) => (r ? Math.max(0, r.w) * Math.max(0, r.h) : 0);
function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
}
const fromBounds = (b) => (b ? { x: b.x, y: b.y, w: b.width ?? b.w, h: b.height ?? b.h } : null);

/**
 * Has the app's window been made to fill the work area? Compares the window size the accessibility service gives
 * (frame w,h; positions inside the window) with the work area size, both logical pixels. `tol` covers rounding
 * and a 1 px border; client-side shadows disappear when a window is maximised.
 */
function fillsWorkArea(snap, workArea, tol = 6) {
  if (!snap?.ok || !Array.isArray(snap.frame) || !workArea) return false;
  const [, , w, h] = snap.frame;
  const wa = fromBounds(workArea);
  return Math.abs(w - wa.w) <= tol && Math.abs(h - wa.h) <= tol;
}

/**
 * Where the app's window is on the screen (L), and how Sabi knows:
 *  'list'  the app gives screen positions (XWayland/X11 apps): its frame is the window
 *  'addon' the GNOME add-on's rectangle (only when the person installed it)
 *  'fit'   Sabi made the window fill the work area, and checked it: the window IS the work area
 * null when Sabi does not know.
 */
function appWindowRect({ snap, addonFrame = null, fitted = null }) {
  if (snap?.ok && snap.coords === 'screen' && Array.isArray(snap.frame) && snap.frame[2] > 0 && snap.frame[3] > 0) {
    const [x, y, w, h] = snap.frame;
    return { rect: { x, y, w, h }, how: 'list' };
  }
  if (addonFrame && addonFrame.w > 0 && addonFrame.h > 0) return { rect: { x: addonFrame.x, y: addonFrame.y, w: addonFrame.w, h: addonFrame.h }, how: 'addon' };
  if (fitted && snap?.ok && fillsWorkArea(snap, fitted)) return { rect: fromBounds(fitted), how: 'fit' };
  return null;
}

/**
 * An accessibility element -> logical screen rect, given the app's window rect. Element positions are screen
 * positions ('screen') or positions inside the window ('window'); in the second case the window's own place in
 * window coordinates (snap.frame x,y; a client-side shadow makes it negative) is taken off.
 */
function elementOnScreen(el, snap, win) {
  if (!el || !(el.w > 0) || !(el.h > 0) || !snap?.ok) return null;
  if (snap.coords === 'screen') return { x: el.x, y: el.y, w: el.w, h: el.h };
  if (snap.coords === 'window' && win?.rect) {
    const fx = snap.frame?.[0] || 0, fy = snap.frame?.[1] || 0;
    return { x: win.rect.x + el.x - fx, y: win.rect.y + el.y - fy, w: el.w, h: el.h };
  }
  return null;
}

/**
 * The part of the monitor picture to send (M, whole pixels): the app's window, cut to the display's work area
 * (so the top bar and a fixed dock are never in it) and to the monitor. null when nothing useful is left.
 * display: Electron Display ({ bounds, workArea, scaleFactor }); monitor: { w, h } of the picture.
 */
function cropFor(rectL, display, monitor, { min = 24 } = {}) {
  if (!rectL || !display || !monitor?.w) return null;
  const wa = fromBounds(display.workArea || display.bounds);
  const inWa = intersect(rectL, wa);
  if (!inWa) return null;
  const m = spaces(display, monitor).toM(inWa);
  const x = Math.max(0, Math.floor(m.x)), y = Math.max(0, Math.floor(m.y));
  const x2 = Math.min(monitor.w, Math.ceil(m.x + m.w)), y2 = Math.min(monitor.h, Math.ceil(m.y + m.h));
  if (x2 - x < min || y2 - y < min) return null;
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Sabi's own windows (L rects {x,y,width,height}) as masks inside a crop (M), so its words never reach a model. */
function masksFor(selfRects, display, monitor) {
  const sp = spaces(display, monitor);
  return (selfRects || []).map((w) => sp.toM({ x: w.x, y: w.y, w: w.width ?? w.w, h: w.height ?? w.h }))
    .map((r) => ({ x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.w), h: Math.ceil(r.h) })).filter((r) => r.w > 0 && r.h > 0);
}

/**
 * Picture or not, for this moment of the step. Returns { picture: boolean, why }.
 *  mustSee      the planner said it must see (charts, drawings, a result the list cannot give)
 *  notInList    the planner described the thing ("where") instead of naming an id from the list
 *  needPlace    Sabi must point at a thing whose place the list does not give
 * Rules that say "no": vision off, no permission to see, and (windowOnly) no known window to cut the picture to.
 */
function needPicture({ snap, mustSee = false, notInList = false, needPlace = false, canSee = true, useVision = true, windowKnown = false, windowOnly = true }) {
  if (!useVision) return { picture: false, why: 'pictures are off in settings' };
  if (!canSee) return { picture: false, why: 'no permission to see the screen' };
  let why = null;
  if (mustSee) why = 'the planner must see';
  else if (!snap?.ok || !(snap.elements || []).length) why = 'the app gives no list';
  else if (!goodList(snap)) why = 'the list is poor';
  else if (notInList) why = 'the thing is not in the list';
  else if (needPlace) why = 'the list gives no place';
  if (!why) return { picture: false, why: 'the list is enough' };
  if (windowOnly && !windowKnown) return { picture: false, why: `${why}, but Sabi does not know where the window is`, blocked: true };
  return { picture: true, why };
}

/** The ring window covers one display: a screen rect (L) -> that window's own CSS pixels. */
function ringRect(rectL, display) {
  const b = display.bounds;
  return { x: rectL.x - b.x, y: rectL.y - b.y, w: rectL.w, h: rectL.h };
}

/**
 * Which Electron display is the monitor in the screen picture? The portal gives the stream's logical position
 * (and size); else match the picture's pixel size against each display's size times its scale factor.
 */
function displayForStream(displays, { position = null, size = null, monitor = null } = {}) {
  const all = displays || [];
  if (position && all.length) {
    const hit = all.find((d) => d.bounds.x === position[0] && d.bounds.y === position[1]);
    if (hit) return hit;
  }
  if (size && all.length) {
    const hit = all.find((d) => Math.abs(d.bounds.width - size[0]) < 2 && Math.abs(d.bounds.height - size[1]) < 2);
    if (hit && all.filter((d) => Math.abs(d.bounds.width - size[0]) < 2 && Math.abs(d.bounds.height - size[1]) < 2).length === 1) return hit;
  }
  if (monitor?.w) {
    const hits = all.filter((d) => Math.abs(d.bounds.width * d.scaleFactor - monitor.w) < 2 && Math.abs(d.bounds.height * d.scaleFactor - monitor.h) < 2);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

module.exports = { ringRect, displayForStream,  goodList, fillsWorkArea, appWindowRect, elementOnScreen, cropFor, masksFor, needPicture, intersect, area, PRESSABLE };
