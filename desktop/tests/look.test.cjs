// Crop maths, the "picture or not" decision, window rectangles and the screen <-> ring/picture mapping
// (scale factors, a second monitor). Pure functions from lib/look.cjs and lib/locate.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cropFor, needPicture, appWindowRect, fillsWorkArea, elementOnScreen, masksFor, ringRect, displayForStream } = require('../lib/look.cjs');
const { spaces } = require('../lib/locate.cjs');

// GNOME at 1280x720, top bar 32 px: work area starts at y 32
const D1 = { bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 32, width: 1280, height: 688 }, scaleFactor: 1 };
// a 2x monitor to the right (logical 1440x900, picture 2880x1800)
const D2 = { bounds: { x: 1280, y: 0, width: 1440, height: 900 }, workArea: { x: 1280, y: 32, width: 1440, height: 868 }, scaleFactor: 2 };
// 1.5x fractional: logical 1280x720 shown as a 1920x1080 picture
const D15 = { bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 32, width: 1280, height: 688 }, scaleFactor: 1.5 };

test('crop: the window, cut to the work area (no top bar), in picture pixels', () => {
  // a window that starts under the top bar
  assert.deepEqual(cropFor({ x: 100, y: 0, w: 400, h: 300 }, D1, { w: 1280, h: 720 }), { x: 100, y: 32, w: 400, h: 268 });
  // a maximised window = the work area
  assert.deepEqual(cropFor({ x: 0, y: 32, w: 1280, h: 688 }, D1, { w: 1280, h: 720 }), { x: 0, y: 32, w: 1280, h: 688 });
  // partly off the monitor: clamped
  assert.deepEqual(cropFor({ x: 1200, y: 600, w: 300, h: 300 }, D1, { w: 1280, h: 720 }), { x: 1200, y: 600, w: 80, h: 120 });
  // nothing left: null
  assert.equal(cropFor({ x: 2000, y: 0, w: 100, h: 100 }, D1, { w: 1280, h: 720 }), null);
  assert.equal(cropFor({ x: 0, y: 0, w: 1280, h: 20 }, D1, { w: 1280, h: 720 }), null, 'only the top bar');
  assert.equal(cropFor(null, D1, { w: 1280, h: 720 }), null);
});

test('crop: scale factors and a second monitor', () => {
  // 2x monitor at x 1280: logical window at (1380, 132) 400x300 -> picture pixels from that monitor's origin, doubled
  assert.deepEqual(cropFor({ x: 1380, y: 132, w: 400, h: 300 }, D2, { w: 2880, h: 1800 }), { x: 200, y: 264, w: 800, h: 600 });
  // 1.5x: fractional pixels round outward so the whole window is in the picture
  assert.deepEqual(cropFor({ x: 101, y: 51, w: 201, h: 101 }, D15, { w: 1920, h: 1080 }), { x: 151, y: 76, w: 302, h: 152 });
});

test('mapping: screen rect -> picture pixels -> back, and the ring window', () => {
  for (const [d, mon] of [[D1, { w: 1280, h: 720 }], [D2, { w: 2880, h: 1800 }], [D15, { w: 1920, h: 1080 }]]) {
    const sp = spaces(d, mon);
    const r = { x: d.bounds.x + 300, y: d.bounds.y + 200, w: 64, h: 44 };
    const m = sp.toM(r);
    assert.equal(m.w, 64 * d.scaleFactor);
    const back = sp.toL(m);
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(back[k] - r[k]) < 1e-9, k);
    // the ring window covers the display in logical pixels: local = screen - display origin, size unchanged
    assert.deepEqual(ringRect(r, d), { x: 300, y: 200, w: 64, h: 44 });
  }
});

test('which display is the monitor in the picture', () => {
  assert.equal(displayForStream([D1, D2], { position: [1280, 0] }), D2);
  assert.equal(displayForStream([D1, D2], { monitor: { w: 2880, h: 1800 } }), D2);
  assert.equal(displayForStream([D1, D2], { size: [1280, 720] }), D1);
  assert.equal(displayForStream([D1, D15], { monitor: { w: 1280, h: 720 } }), D1);
  assert.equal(displayForStream([D1, D2], {}), null);
});

test('window rectangle: screen positions, the add-on, or the app made to fill the work area', () => {
  const xapp = { ok: true, coords: 'screen', frame: [10, 40, 360, 520] };
  assert.deepEqual(appWindowRect({ snap: xapp }), { rect: { x: 10, y: 40, w: 360, h: 520 }, how: 'list' });
  const wl = { ok: true, coords: 'window', frame: [0, 0, 1280, 688] };
  assert.equal(appWindowRect({ snap: wl }), null, 'native Wayland, nothing else: unknown');
  assert.deepEqual(appWindowRect({ snap: wl, fitted: D1.workArea }), { rect: { x: 0, y: 32, w: 1280, h: 688 }, how: 'fit' });
  assert.deepEqual(appWindowRect({ snap: wl, addonFrame: { x: 5, y: 6, w: 7, h: 8 }, fitted: D1.workArea }).how, 'addon');
  // asked to fill, but it did not (a fixed-size dialog): unknown
  assert.equal(appWindowRect({ snap: { ok: true, coords: 'window', frame: [-5, -5, 370, 616] }, fitted: D1.workArea }), null);
  assert.ok(fillsWorkArea({ ok: true, frame: [0, 0, 1281, 690] }, D1.workArea));
  assert.ok(!fillsWorkArea({ ok: true, frame: [0, 0, 1280, 720] }, D1.workArea), 'the whole monitor is not the work area');
});

test('element inside a fitted window -> exact screen rect; shadows taken off', () => {
  const snap = { ok: true, coords: 'window', frame: [0, 0, 1280, 688] };
  const win = appWindowRect({ snap, fitted: D1.workArea });
  assert.deepEqual(elementOnScreen({ x: 412, y: 200, w: 64, h: 44 }, snap, win), { x: 412, y: 232, w: 64, h: 44 });
  const shadowed = { ok: true, coords: 'window', frame: [-12, -10, 400, 300] };
  assert.deepEqual(elementOnScreen({ x: 20, y: 30, w: 10, h: 10 }, shadowed, { rect: { x: 100, y: 100, w: 400, h: 300 } }), { x: 132, y: 140, w: 10, h: 10 });
  assert.equal(elementOnScreen({ x: 1, y: 1, w: 5, h: 5 }, { ok: true, coords: 'window', frame: [0, 0, 1, 1] }, null), null);
  assert.equal(elementOnScreen({ x: 0, y: 0, w: 5, h: 5 }, { ok: true, coords: 'none', frame: [0, 0, 0, 0] }, win), null);
});

test('masks: Sabi windows in picture pixels', () => {
  assert.deepEqual(masksFor([{ x: 1380, y: 800, width: 520, height: 72 }], D2, { w: 2880, h: 1800 }), [{ x: 200, y: 1600, w: 1040, h: 144 }]);
});

test('picture or not', () => {
  const good = { ok: true, elements: ['1', '2', '3', '+'].map((n, i) => ({ id: `a${i}`, role: 'button', name: n })) };
  const poor = { ok: true, elements: [{ id: 'a0', role: 'panel', name: '' }] };
  const base = { canSee: true, useVision: true, windowKnown: true, windowOnly: true };
  assert.equal(needPicture({ ...base, snap: good }).picture, false, 'a good list: no picture');
  assert.equal(needPicture({ ...base, snap: poor }).picture, true);
  assert.equal(needPicture({ ...base, snap: { ok: false } }).picture, true);
  assert.equal(needPicture({ ...base, snap: good, notInList: true }).picture, true);
  assert.equal(needPicture({ ...base, snap: good, mustSee: true }).picture, true);
  assert.equal(needPicture({ ...base, snap: good, needPlace: true }).picture, true);
  // never the whole screen: window not known + windowOnly -> no picture, and says it is blocked
  const blocked = needPicture({ ...base, snap: poor, windowKnown: false });
  assert.equal(blocked.picture, false); assert.equal(blocked.blocked, true);
  assert.equal(needPicture({ ...base, snap: poor, windowKnown: false, windowOnly: false }).picture, true);
  assert.equal(needPicture({ ...base, snap: poor, useVision: false }).picture, false);
  assert.equal(needPicture({ ...base, snap: poor, canSee: false }).picture, false);
});
