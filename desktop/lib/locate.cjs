// Where things are, in numbers. Pure and Electron-free (tested in desktop/tests/locate.test.cjs).
// Three spaces:
//   L  logical screen pixels (Electron DIP, GNOME layout, X11 under XWayland at scale 1)
//   M  pixels of the monitor picture (what the control helper clicks in)
//   P  pixels of one JPEG sent to a vision model (the whole monitor, a window crop, or a zoom crop)

/** A display (Electron: { bounds: {x,y,width,height}, scaleFactor }) and the picture's real size -> converters. */
function spaces(display, monitor) {
  const b = display.bounds;
  const sx = monitor?.w ? monitor.w / b.width : display.scaleFactor || 1;
  const sy = monitor?.h ? monitor.h / b.height : display.scaleFactor || 1;
  return {
    toM: (r) => ({ x: (r.x - b.x) * sx, y: (r.y - b.y) * sy, w: (r.w ?? 0) * sx, h: (r.h ?? 0) * sy }),
    toL: (r) => ({ x: b.x + r.x / sx, y: b.y + r.y / sy, w: (r.w ?? 0) / sx, h: (r.h ?? 0) / sy }),
    /** for the ring window, which covers this display: local DIP */
    toRing: (r) => ({ x: r.x / sx, y: r.y / sy, w: (r.w ?? 0) / sx, h: (r.h ?? 0) / sy }),
    sx, sy,
  };
}

/** A box in a JPEG (P) back to monitor pixels (M). region = the part of the monitor the JPEG shows. */
function pictureToMonitor(box, pic, region) {
  const kx = region.w / pic.w, ky = region.h / pic.h;
  return { x: region.x + box.x * kx, y: region.y + box.y * ky, w: box.w * kx, h: box.h * ky };
}

const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const round = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

/**
 * The zoom for the second locate pass: a region of the monitor around the coarse box (M), big enough to keep the
 * thing's surroundings (labels help the model) and small enough to give it many more pixels. Clamped to the monitor.
 */
function zoomRegion(box, monitor, { margin = 2.2, min = 220 } = {}) {
  const c = centre(box);
  const side = Math.max(min, box.w * margin, box.h * margin * 1.6);
  let w = Math.min(monitor.w, side * 1.6), h = Math.min(monitor.h, side);
  let x = Math.round(c.x - w / 2), y = Math.round(c.y - h / 2);
  x = Math.max(0, Math.min(monitor.w - w, x)); y = Math.max(0, Math.min(monitor.h - h, y));
  return round({ x, y, w, h });
}

/** Box from a model: [x1, y1, x2, y2] in the picture's pixels, or in 0..1000 when `norm1000`. Returns {x,y,w,h} or null. */
function boxFromModel(raw, pic, { norm1000 = false } = {}) {
  let a = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw.x1 ?? raw.left, raw.y1 ?? raw.top, raw.x2 ?? raw.right, raw.y2 ?? raw.bottom] : null;
  if (!a || a.length < 4) return null;
  a = a.slice(0, 4).map(Number);
  if (a.some((n) => !Number.isFinite(n))) return null;
  if (norm1000) a = [a[0] * pic.w / 1000, a[1] * pic.h / 1000, a[2] * pic.w / 1000, a[3] * pic.h / 1000];
  let [x1, y1, x2, y2] = a;
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  x1 = Math.max(0, Math.min(pic.w, x1)); x2 = Math.max(0, Math.min(pic.w, x2));
  y1 = Math.max(0, Math.min(pic.h, y1)); y2 = Math.max(0, Math.min(pic.h, y2));
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** An accessibility element -> logical screen rect, or null when its place on the screen is not known. */
function elementRect(el, snap, windowFrame) {
  if (!el || !(el.w > 0) || !(el.h > 0)) return null;
  if (snap.coords === 'screen') return { x: el.x, y: el.y, w: el.w, h: el.h };
  if (snap.coords === 'window' && windowFrame) {
    // positions inside the window + where the window is (the GNOME add-on's frame, matched in window-info.cjs)
    return { x: windowFrame.x + el.x - (snap.frame?.[0] || 0), y: windowFrame.y + el.y - (snap.frame?.[1] || 0), w: el.w, h: el.h };
  }
  return null;
}

const inside = (p, r) => !!r && p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;

module.exports = { spaces, pictureToMonitor, zoomRegion, boxFromModel, elementRect, centre, round, inside };
