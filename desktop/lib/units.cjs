// Two kinds of screen units, and the bridge between them. Pure maths, unit tested (tests/units.test.cjs).
//
//  real units   what the screen really has: what apps, the accessibility list, the control session and screen
//               pictures use. A 1280x720 screen is 1280x720.
//  Electron's   what Electron measures its own windows in. Through XWayland it scales by the desktop's text
//               size: on the owner's laptop the same screen is "1607x904 at scale 0.797".
//
// The engine works only in real units. Only Sabi's own windows (the pointer layer, the bar) are in Electron's.
// When both were treated as the same, an app filling the screen (1280x694) never matched the "work area"
// (1607x872), so Sabi thought it did not know where the app was and drew no ring at all.
const k = (d) => (d && d.scaleFactor > 0 ? d.scaleFactor : 1);
const scaleRect = (b, f) => ({ x: Math.round(b.x * f), y: Math.round(b.y * f), width: Math.round(b.width * f), height: Math.round(b.height * f) });

/** An Electron display in real units. `dip` keeps Electron's own rectangle, for placing Sabi's windows on it. */
function toReal(d) {
  const f = k(d);
  return { id: d.id, bounds: scaleRect(d.bounds, f), workArea: scaleRect(d.workArea || d.bounds, f), scaleFactor: 1, k: f, dip: { bounds: d.bounds, workArea: d.workArea || d.bounds } };
}
/** A rectangle of one of Sabi's windows (Electron's units) in real units. */
const rectToReal = (b, d) => scaleRect(b, k(d));
/** A point or rectangle in real units -> Electron's units on a real display from toReal() (for the pointer layer's page). */
function toDip(v, real) {
  const f = real?.k || 1;
  const out = { ...v };
  for (const key of ['x', 'y', 'w', 'h', 'width', 'height']) if (Number.isFinite(v[key])) out[key] = Math.round((v[key] / f) * 100) / 100;
  return out;
}
/** A point from the pointer layer's page (Electron's units, inside that display) -> real units. */
function pointToReal(p, real) {
  const f = real?.k || 1;
  return { ...p, x: Math.round(p.x * f), y: Math.round(p.y * f) };
}
/** The real display that holds a real point; else the nearest; else the first. */
function displayAt(reals, p) {
  if (!reals?.length) return null;
  if (!p) return reals[0];
  const inside = reals.find((d) => p.x >= d.bounds.x && p.x < d.bounds.x + d.bounds.width && p.y >= d.bounds.y && p.y < d.bounds.y + d.bounds.height);
  if (inside) return inside;
  const dist = (d) => Math.hypot(Math.max(d.bounds.x - p.x, 0, p.x - (d.bounds.x + d.bounds.width)), Math.max(d.bounds.y - p.y, 0, p.y - (d.bounds.y + d.bounds.height)));
  return [...reals].sort((a, b) => dist(a) - dist(b))[0];
}

module.exports = { toReal, rectToReal, toDip, pointToReal, displayAt };
