const test = require('node:test');
const assert = require('node:assert/strict');
const { toReal, rectToReal, toDip, pointToReal, displayAt } = require('../lib/units.cjs');
const { fillsWorkArea, appWindowRect, elementOnScreen, ringRect } = require('../lib/look.cjs');

// The owner's laptop, as Electron reports it through XWayland: a 1280x720 screen with a 26 px top bar.
const electron = { id: 1, bounds: { x: 0, y: 0, width: 1607, height: 904 }, workArea: { x: 0, y: 32, width: 1607, height: 872 }, scaleFactor: 0.796875 };

test('an Electron display becomes the real screen', () => {
  const d = toReal(electron);
  assert.deepEqual(d.bounds, { x: 0, y: 0, width: 1281, height: 720 });
  assert.deepEqual(d.workArea, { x: 0, y: 26, width: 1281, height: 695 });
  assert.equal(d.scaleFactor, 1);
  assert.deepEqual(d.dip.bounds, electron.bounds);
});

test('scale 1 changes nothing', () => {
  const d = toReal({ id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 32, width: 1920, height: 1048 }, scaleFactor: 1 });
  assert.deepEqual(d.bounds, { x: 0, y: 0, width: 1920, height: 1080 });
  assert.deepEqual(d.workArea, { x: 0, y: 32, width: 1920, height: 1048 });
});

test("the owner's case: LibreOffice fills the screen, and the Name Box ring lands on it", () => {
  const real = toReal(electron);
  // what the reader gave for the real window: positions inside the window, window 1280x694
  const snap = { ok: true, coords: 'window', frame: [0, 0, 1280, 694] };
  assert.equal(fillsWorkArea(snap, electron.workArea), false, 'in Electron units it never matched: this was the bug');
  assert.equal(fillsWorkArea(snap, real.workArea), true);
  const win = appWindowRect({ snap, fitted: real.workArea });
  assert.equal(win.how, 'fit');
  const nameBox = elementOnScreen({ x: 4, y: 198, w: 110, h: 34 }, snap, win);
  assert.deepEqual(nameBox, { x: 4, y: 224, w: 110, h: 34 }); // on the screen picture the Name Box is at y 224
  // the pointer layer's page is in Electron's units
  const onPage = toDip(ringRect(nameBox, real), real);
  assert.ok(Math.abs(onPage.x - 5.02) < 0.01 && Math.abs(onPage.y - 281.1) < 0.01 && Math.abs(onPage.w - 138.04) < 0.01 && Math.abs(onPage.h - 42.67) < 0.01, JSON.stringify(onPage));
});

test('a click on the pointer layer comes back in real units', () => {
  const real = toReal(electron);
  assert.deepEqual(pointToReal({ x: 628, y: 377 }, real), { x: 500, y: 300 });
  assert.deepEqual(pointToReal({ cancel: true, x: 0, y: 0 }, real).cancel, true);
});

test("Sabi's own windows are masked in real units", () => {
  assert.deepEqual(rectToReal({ x: 1061, y: 108, width: 508, height: 183 }, electron), { x: 845, y: 86, width: 405, height: 146 });
});

test('the display that holds a point', () => {
  const a = toReal({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 });
  const b = toReal({ id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 720 }, scaleFactor: 1 });
  assert.equal(displayAt([a, b], { x: 2000, y: 100 }).id, 2);
  assert.equal(displayAt([a, b], { x: 100, y: 100 }).id, 1);
  assert.equal(displayAt([a, b], { x: 5000, y: 100 }).id, 2);
  assert.equal(displayAt([a, b], null).id, 1);
});
