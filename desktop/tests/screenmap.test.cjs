// G2 (coverage, blind bands), G3 (words -> labels, the merge, box checks), G4 (places in words written by code,
// names the person uses), G6 (unnamed LibreOffice boxes). Pure functions of lib/screenmap.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { coverage, listQuality, blindAreas, phrases, badBox, buildMap, placeWords, placeSentence, thirds, namedQuestion, findByName, mapForBrain, calibrate } = require('../lib/screenmap.cjs');

// The owner's LibreOffice Calc, Tabbed interface, as the reader lists it (window places, frame 0,0,1280,694):
// nothing at all between y 37 and y 196 (the ribbon)
const tabbedSnap = () => ({
  ok: true, app: 'soffice', title: 'Untitled 1 - LibreOffice Calc', coords: 'window', frame: [0, 0, 1280, 694],
  elements: [
    { id: 'a0', role: 'label', name: 'Untitled 1 - LibreOffice Calc', x: 520, y: 8, w: 240, h: 20 },
    { id: 'a1', role: 'button', name: 'Minimize', x: 1160, y: 4, w: 30, h: 30 },
    { id: 'a2', role: 'button', name: 'Restore', x: 1200, y: 4, w: 30, h: 30 },
    { id: 'a3', role: 'button', name: 'Close', x: 1240, y: 4, w: 30, h: 30 },
    { id: 'a4', role: 'toolbar', name: 'Formula Tool Bar', x: 0, y: 196, w: 1280, h: 34 },
    { id: 'a5', role: 'textbox', name: '', x: 4, y: 199, w: 148, h: 28, value: 'A1', in: 'toolbar' },
    { id: 'a6', role: 'button', name: 'Please press enter to go into child control for more operations', x: 280, y: 199, w: 920, h: 28 },
    { id: 'a7', role: 'grid', name: 'Sheet grid', x: 48, y: 248, w: 1160, h: 390, value: 'A1:N21' },
    { id: 'a8', role: 'cell', name: 'A1', x: 48, y: 248, w: 82, h: 17, selected: true, in: 'table', value: '' },
    { id: 'a9', role: 'tablist', name: '1', x: 140, y: 642, w: 1060, h: 24 },
    { id: 'a10', role: 'statusbar', name: 'Status bar', x: 0, y: 670, w: 1280, h: 24 },
    { id: 'a11', role: 'label', name: 'Sheet 1 of 1', x: 35, y: 672, w: 157, h: 20 },
    { id: 'a12', role: 'button', name: 'Sidebar Settings', x: 1236, y: 248, w: 40, h: 40 },
  ],
  areas: [],
});
// the words the text reader finds in the ribbon (window places), and the vision model's boxes
const ribbonWords = () => [
  { text: 'File', conf: 93, x: 239, y: 54, w: 26, h: 14 }, { text: 'Home', conf: 95, x: 330, y: 54, w: 41, h: 14 },
  { text: 'Insert', conf: 94, x: 431, y: 54, w: 42, h: 14 }, { text: 'Layout', conf: 92, x: 528, y: 54, w: 47, h: 17 },
  { text: 'Data', conf: 96, x: 636, y: 54, w: 32, h: 14 }, { text: 'Clipboard', conf: 90, x: 47, y: 170, w: 55, h: 13 },
  { text: 'Font', conf: 91, x: 399, y: 170, w: 25, h: 13 }, { text: 'Clone', conf: 88, x: 165, y: 101, w: 38, h: 13 },
  { text: 'Formatting', conf: 86, x: 207, y: 101, w: 57, h: 16 }, { text: 'x2', conf: 40, x: 430, y: 143, w: 14, h: 12 },
];
// the vision model's boxes as Groq's model really gives them: every y at 0.54 of the truth (measured live)
const squash = (b) => ({ ...b, y: b.y * 0.54, h: b.h * 0.54 });
const ribbonBoxes = () => [
  { name: 'File', kind: 'tab', x: 236, y: 52, w: 32, h: 18 }, { name: 'Home', kind: 'tab', x: 326, y: 52, w: 49, h: 18 },
  { name: 'Insert', kind: 'tab', x: 428, y: 52, w: 48, h: 18 }, { name: 'Layout', kind: 'tab', x: 524, y: 52, w: 55, h: 20 },
  { name: 'Clone Formatting', kind: 'button', x: 145, y: 97, w: 122, h: 22 },
  { name: 'Clipboard', kind: 'group', x: 10, y: 76, w: 125, h: 110 },
  { name: 'Bold', kind: 'button', x: 278, y: 135, w: 22, h: 24 },
  { name: 'Ribbon', kind: 'area', x: 6, y: 36, w: 1268, h: 158 },
  { name: 'Sheet', kind: 'button', x: 300, y: 300, w: 50, h: 20 },    // inside the person's sheet: dropped
  { name: 'Huge', kind: 'button', x: 0, y: 0, w: 1280, h: 600 },      // not one thing: dropped
  { name: 'Close', kind: 'button', x: 1240, y: 4, w: 30, h: 30 },     // the list has it: dropped
].map(squash);

test('G2: the owner\'s Tabbed Calc: one blind band across the window where the ribbon is', () => {
  const cov = coverage(tabbedSnap());
  assert.equal(cov.bands.length, 1);
  const b = cov.bands[0];
  assert.equal(b.x, 0); assert.equal(b.w, 1280);
  assert.ok(b.y >= 32 && b.y <= 40, `band starts at ${b.y} (just under the title bar buttons, which end at 34)`);
  assert.ok(b.y + b.h >= 192 && b.y + b.h <= 200, `band ends at ${b.y + b.h}`);
  const q = listQuality(tabbedSnap());
  assert.equal(q.poor, true);
  assert.match(q.why, /band \d+ px tall across the window/);
});

test('G2: a full list is not poor; the title bar row (37 px) alone is not a band', () => {
  const s = tabbedSnap();
  s.elements.push({ id: 'b1', role: 'menubar', name: 'Menu bar', x: 0, y: 37, w: 1256, h: 27 }, { id: 'b2', role: 'toolbar', name: 'Standard', x: 0, y: 64, w: 1262, h: 40 }, { id: 'b3', role: 'toolbar', name: 'Formatting', x: 0, y: 104, w: 1280, h: 40 }, { id: 'b4', role: 'toolbar', name: 'Sidebar', x: 0, y: 144, w: 1280, h: 52 });
  const q = listQuality(s);
  assert.equal(q.poor, false, q.why);
  assert.equal(coverage(s).bands.length, 0);
});

test('G2: known empty areas (an empty history list, a blank page) are not blind; few things in a big window are poor', () => {
  // GNOME Calculator filling a 1280x688 window: an empty history list above the display, keys centred below
  const calc = { ok: true, coords: 'window', frame: [0, 0, 1280, 688], elements: [{ id: 'k', role: 'textbox', name: 'Display', x: 300, y: 360, w: 630, h: 46 }, ...Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, role: 'button', name: String(i), x: 300 + (i % 5) * 136, y: 420 + Math.floor(i / 5) * 52, w: 130, h: 44 }))], areas: [{ role: 'scroll', x: 0, y: 40, w: 1280, h: 320 }] };
  assert.equal(listQuality(calc).poor, false);
  assert.equal(listQuality({ ...calc, areas: [] }).poor, true, 'without the known area the history space is blind');
  const few = { ok: true, coords: 'window', frame: [0, 0, 900, 600], elements: [{ id: 'x', role: 'button', name: 'Close', x: 0, y: 0, w: 900, h: 600 }] };
  assert.match(listQuality(few).why, /only 1 things are listed/);
  assert.equal(listQuality({ ok: false }).poor, true);
});

test('G2: a GTK 4 header bar (buttons at the edges, keys centred below) is not a blind band', () => {
  const calc = { ok: true, coords: 'window', frame: [0, 0, 1280, 688], areas: [{ role: 'scroll', x: 0, y: 46, w: 1280, h: 300 }], elements: [
    { id: 'u', role: 'button', name: 'Undo', x: 0, y: 4, w: 34, h: 34 }, { id: 'm', role: 'button', name: 'Basic', x: 594, y: 4, w: 78, h: 34 }, { id: 'c', role: 'button', name: 'Close', x: 1240, y: 4, w: 34, h: 34 },
    { id: 'k', role: 'textbox', name: 'Display', x: 302, y: 350, w: 630, h: 46 }, ...Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, role: 'button', name: String(i), x: 302 + (i % 5) * 136, y: 410 + Math.floor(i / 5) * 52, w: 130, h: 44 }))] };
  const q = listQuality(calc);
  assert.equal(q.poor, false, q.why);
});

test('G2: blind areas to read never include the person\'s document', () => {
  const areas = blindAreas(tabbedSnap());
  assert.ok(areas.length >= 1);
  assert.ok(areas.every((a) => a.y + a.h <= 248), 'nothing below the top of the sheet grid');
});

test('G3: words on one line with small gaps become one label; noise goes', () => {
  const p = phrases(ribbonWords());
  const texts = p.map((x) => x.text);
  assert.ok(texts.includes('Clone Formatting'));
  for (const t of ['File', 'Home', 'Insert', 'Layout', 'Data', 'Clipboard', 'Font']) assert.ok(texts.includes(t), t);
  assert.ok(!texts.includes('x2'), 'a low-confidence sign is dropped');
  assert.ok(!texts.some((t) => /Home Insert/.test(t)), 'tabs far apart stay separate');
});

test('G3: box checks: outside the window, tiny, the whole window, inside the document', () => {
  const f = { x: 0, y: 0, w: 1280, h: 694 };
  assert.equal(badBox({ x: 10, y: 10, w: 40, h: 20 }, f), null);
  assert.equal(badBox({ x: 1270, y: 10, w: 40, h: 20 }, f), 'outside the window');
  assert.equal(badBox({ x: 10, y: 10, w: 4, h: 20 }, f), 'too small');
  assert.equal(badBox({ x: 0, y: 0, w: 1280, h: 694 }, f, { kind: 'area' }), 'the whole window');
  assert.equal(badBox({ x: 300, y: 300, w: 40, h: 20 }, f, { docs: [{ x: 48, y: 248, w: 1160, h: 390 }] }), 'inside the document');
});

test('G3: the vision model\'s boxes are checked against the exact words and corrected (Groq: y x0.54; DeepSeek: pixels)', () => {
  const words = phrases(ribbonWords());
  const truth = { File: [239, 54], Home: [330, 54], Insert: [431, 54], Layout: [528, 54], 'Clone Formatting': [165, 101] };
  const boxes = Object.entries(truth).map(([name, [x, y]]) => ({ name, kind: name === 'Clone Formatting' ? 'button' : 'tab', x, y, w: 40, h: 14 }));
  const groq = calibrate(boxes.map((b) => ({ ...b, y: b.y * 0.54, h: b.h * 0.54 })), words);
  assert.ok(groq.fit, groq.why);
  assert.ok(Math.abs(groq.fit.ay - 1 / 0.54) < 0.15, `ay ${groq.fit.ay}`);
  // DeepSeek: pixel values read as 0..1000 (x 1.28, y 0.69 of the truth)
  const ds = calibrate(boxes.map((b) => ({ ...b, x: b.x * 1.28, y: b.y * 0.69, w: b.w * 1.28, h: b.h * 0.69 })), words);
  assert.ok(ds.fit, ds.why);
  const ins = ds.boxes.find((b) => b.name === 'Insert');
  assert.ok(Math.abs(ins.x - 431) < 6 && Math.abs(ins.y - 54) < 6, JSON.stringify(ins));
  // boxes that do not agree with the words are not corrected (and so not trusted)
  const wild = calibrate(boxes.map((b, i) => ({ ...b, x: (i * 397) % 1000, y: (i * 211) % 600 })), words);
  assert.equal(wild.fit, null);
  // too few names to check: not corrected
  assert.equal(calibrate(boxes.slice(0, 2), words).fit, null);
});

test('G3 + G6: the map merges list, words and picture boxes; the list wins; unnamed boxes are named or left out', () => {
  const map = buildMap({ snap: tabbedSnap(), words: phrases(ribbonWords()), boxes: ribbonBoxes() });
  const by = (n) => map.find((e) => e.name === n);
  // G6: the box with "A1" at the left of the formula toolbar is the Name Box; the long wrapper is the Input line
  assert.equal(by('Name Box')?.source, 'list');
  assert.equal(by('Input line')?.source, 'list');
  assert.ok(!map.some((e) => /Please press enter/i.test(e.name)), 'the wrapper name is never shown');
  assert.equal(by('Insert').source, 'text'); assert.equal(by('Insert').ring, true); assert.equal(by('Insert').conf, 0.94);
  // the picture's Clipboard group agrees with the word "Clipboard" inside it: sure enough for a ring
  const group = map.find((e) => e.name === 'Clipboard' && e.source === 'picture');
  assert.ok(group && group.conf >= 0.6 && group.ring, 'group corroborated by words');
  assert.equal(by('Bold').source, 'picture'); assert.equal(by('Bold').ring, false, 'an icon box alone: words only, no ring');
  assert.ok(Math.abs(by('Bold').y - 135) < 6, `the icon box is corrected to the true height: ${by('Bold').y}`);
  // a row of tab words the picture calls tabs: one "Tabs" entry over the whole row, by code
  const tabs = map.find((e) => e.role === 'tabs');
  assert.ok(tabs && tabs.ring && tabs.x <= 239 && tabs.x + tabs.w >= 668, JSON.stringify(tabs));
  assert.equal(by('Insert').role, 'tab');
  assert.ok(!by('Sheet') && !by('Huge'), 'bad boxes dropped');
  assert.equal(map.filter((e) => e.name === 'Close').length, 1, 'the list wins');
  // ids: list ids kept, words t#, picture p#
  assert.ok(map.every((e) => /^(a\d+|t\d+|p\d+|r\d+)$/.test(e.id)));
  // the sheet's cell value never goes to the planner
  assert.ok(!mapForBrain(map, tabbedSnap()).some((e) => e.role === 'grid' && e.value));
});

test('G4: places in words are written from the rectangles: between Home and Layout, at the top left', () => {
  const map = buildMap({ snap: tabbedSnap(), words: phrases(ribbonWords()), boxes: ribbonBoxes() });
  const frame = { x: 0, y: 0, w: 1280, h: 694 };
  const insert = map.find((e) => e.name === 'Insert');
  const w = placeWords(insert, map, frame);
  assert.match(w, /between "Home" and "Layout"/);
  assert.match(w, /^at the top/);
  assert.equal(placeSentence(insert, map, frame).startsWith('It is at the top'), true);
  assert.match(placeWords(map.find((e) => e.name === 'File'), map, frame), /just left of "Home"|between/);
  // the Name Box: under nothing on its row to its left; in the formula toolbar
  assert.match(placeWords(map.find((e) => e.name === 'Name Box'), map, frame), /in the Formula Tool Bar/);
  assert.equal(thirds({ x: 0, y: 670, w: 1280, h: 24 }, frame), 'across the bottom of the window');
  assert.equal(thirds({ x: 1236, y: 248, w: 40, h: 40 }, frame), 'on the right of the window');
});

test('G4: the thing the person names: "where is the insert tab" -> Insert; "format tab" -> nothing', () => {
  const map = buildMap({ snap: tabbedSnap(), words: phrases(ribbonWords()), boxes: ribbonBoxes() });
  assert.deepEqual(namedQuestion('where is the insert tab'), { kind: 'where', name: 'insert tab' });
  assert.deepEqual(namedQuestion('Where is the Format tab?'), { kind: 'where', name: 'format tab' });
  assert.deepEqual(namedQuestion('how do i find the name box'), { kind: 'where', name: 'name box' });
  assert.equal(namedQuestion('how do I add two numbers here?'), null);
  assert.equal(namedQuestion('what is this'), null);
  assert.equal(findByName(map, 'insert tab')?.name, 'Insert');
  assert.equal(findByName(map, 'name box')?.name, 'Name Box');
  assert.equal(findByName(map, 'format tab'), null);
  assert.equal(findByName(map, 'clipboard group')?.source, 'picture');
});
