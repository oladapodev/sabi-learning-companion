const test = require('node:test');
const assert = require('node:assert/strict');
const { H, MIN_W, MAX_W, GAP, layout, dragged, anchorOf, clean } = require('../lib/bar-layout.cjs');

const wa = { x: 0, y: 32, width: 1920, height: 1048 }; // a 1920x1080 screen with a 32 px top bar

test('closed: the window is only the circle, at the anchor', () => {
  const l = layout({ x: 500, y: 600, width: 560, open: false }, wa);
  assert.deepEqual(l.bounds, { x: 500, y: 600, width: H, height: H });
});

test('open: the pill grows to the right and the circle stays where it is', () => {
  const l = layout({ x: 500, y: 600, width: 560, open: true }, wa);
  assert.deepEqual(l.bounds, { x: 500, y: 600, width: 560, height: H });
  assert.equal(l.side, 'right');
  assert.deepEqual(anchorOf(l.bounds, l), { x: 500, y: 600 });
});

test('open near the right edge: the pill grows to the left, the circle does not move', () => {
  const l = layout({ x: 1800, y: 600, width: 560, open: true }, wa);
  assert.equal(l.side, 'left');
  assert.equal(l.bounds.x + l.bounds.width, 1800 + H);
  assert.deepEqual(anchorOf(l.bounds, l), { x: 1800, y: 600 });
});

test('the width never changes by itself: closing and opening gives the same width back', () => {
  const s = { x: 300, y: 400, width: 610, open: true };
  const a = layout(s, wa), b = layout({ ...s, open: false }, wa), c = layout({ ...s, open: true }, wa);
  assert.equal(a.bounds.width, 610); assert.equal(b.bounds.width, H); assert.equal(c.bounds.width, 610);
  assert.equal(b.width, 610, 'the saved pill width is kept while closed');
});

test('width is kept between the smallest and the largest pill', () => {
  assert.equal(clean({ width: 20 }, wa).width, MIN_W);
  assert.equal(clean({ width: 5000 }, wa).width, MAX_W);
});

test('a bubble goes above the pill, and the circle stays put', () => {
  const l = layout({ x: 500, y: 600, width: 560, open: true, bubble: 120 }, wa);
  assert.equal(l.up, true);
  assert.deepEqual(l.bounds, { x: 500, y: 600 - 120 - GAP, width: 560, height: H + 120 + GAP });
  assert.deepEqual(anchorOf(l.bounds, l), { x: 500, y: 600 });
});

test('a bubble goes below when the bar is at the top of the screen', () => {
  const l = layout({ x: 500, y: 40, width: 560, open: true, bubble: 120 }, wa);
  assert.equal(l.up, false);
  assert.equal(l.bounds.y, 40);
  assert.equal(l.bounds.height, H + 120 + GAP);
});

test('no bubble while closed', () => {
  const l = layout({ x: 500, y: 600, width: 560, open: false, bubble: 200 }, wa);
  assert.equal(l.bubble, 0); assert.equal(l.bounds.height, H);
});

test('dragging keeps the circle on the screen', () => {
  assert.deepEqual(dragged({ x: 100, y: 100 }, -500, -500, wa), { x: 0, y: 32 });
  assert.deepEqual(dragged({ x: 100, y: 100 }, 5000, 5000, wa), { x: 1920 - H, y: 32 + 1048 - H });
  assert.deepEqual(dragged({ x: 100, y: 100 }, 30, 40, wa), { x: 130, y: 140 });
});

test('the window always stays inside the work area', () => {
  for (const x of [0, 10, 900, 1700, 1848]) for (const y of [32, 300, 1008]) for (const open of [true, false]) for (const bubble of [0, 200, 360]) {
    const { bounds: b } = layout({ x, y, width: 800, open, bubble }, wa);
    assert.ok(b.x >= wa.x && b.y >= wa.y && b.x + b.width <= wa.x + wa.width && b.y + b.height <= wa.y + wa.height, JSON.stringify({ x, y, open, bubble, b }));
  }
});

test('a small screen: the pill is made to fit', () => {
  const small = { x: 0, y: 0, width: 400, height: 300 };
  const { bounds: b } = layout({ x: 100, y: 100, width: 900, open: true }, small);
  assert.ok(b.x >= 0 && b.x + b.width <= 400);
});
