// The owner's lesson, 4 Dec 2026, on a fake LibreOffice Calc in its Tabbed interface (no screen needed): the list is
// blind over the ribbon, so Sabi takes ONE picture of the app window (G2), reads its words here and asks the vision
// model for labelled boxes (G3), plans from that map only (G4), rings parts on map rectangles (G5), answers "where is
// the insert tab" with its true neighbours written by code and "where is the Format tab" honestly, and logs it (G7).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createEngine } = require('../lib/engine.cjs');
const { memSettings, memHistory, CALC_APP } = require('./fakes.cjs');

const SHEET_APP = { id: 'libreoffice-calc.desktop', name: 'LibreOffice Calc', generic: 'Spreadsheet', exec: 'libreoffice', wm: 'soffice', keywords: [] };
const WA = { x: 0, y: 32, width: 1280, height: 688 };
// the ribbon as drawn on the screen (window places; the window fills the work area, so screen y = window y + 32)
const RIBBON_WORDS = [['File', 239, 54, 26, 14], ['Home', 330, 54, 41, 14], ['Insert', 431, 54, 42, 14], ['Layout', 528, 54, 47, 17], ['Data', 636, 54, 32, 14], ['Clipboard', 47, 170, 55, 13], ['Font', 399, 170, 25, 13], ['Paste', 20, 140, 36, 13]];
const RIBBON_BOXES = [['File', 'tab', 236, 52, 32, 18], ['Home', 'tab', 326, 52, 49, 18], ['Insert', 'tab', 428, 52, 48, 18], ['Layout', 'tab', 524, 52, 55, 20], ['Data', 'tab', 632, 52, 40, 18], ['Paste', 'button', 14, 136, 46, 22], ['Clipboard', 'group', 10, 76, 125, 110], ['Font', 'group', 140, 76, 540, 110], ['Bold', 'button', 278, 135, 22, 24]];

function tabbedDesktop() {
  const st = { open: false, log: [], acts: [], launches: [], shots: [] };
  const win = { window: '60:0', app: 'soffice', pid: 60, title: 'Untitled 1 — LibreOffice Calc', active: true };
  const elements = () => [
    { id: 'a0', role: 'button', name: 'Minimize', x: 1160, y: 4, w: 30, h: 30, actions: ['click'] },
    { id: 'a1', role: 'button', name: 'Restore', x: 1200, y: 4, w: 30, h: 30, actions: ['click'] },
    { id: 'a2', role: 'button', name: 'Close', x: 1240, y: 4, w: 30, h: 30, actions: ['click'] },
    { id: 'a3', role: 'toolbar', name: 'Formula Tool Bar', x: 0, y: 196, w: 1280, h: 34 },
    { id: 'a4', role: 'textbox', name: '', x: 4, y: 199, w: 148, h: 28, value: 'A1', in: 'toolbar' },
    { id: 'a5', role: 'button', name: 'Please press enter to go into child control for more operations', x: 280, y: 199, w: 920, h: 28 },
    { id: 'a6', role: 'grid', name: 'Sheet grid', x: 48, y: 248, w: 1160, h: 390, value: 'A1:N21' },
    { id: 'a7', role: 'cell', name: 'A1', x: 48, y: 248, w: 82, h: 17, selected: true, in: 'table', value: '' },
    { id: 'a8', role: 'tablist', name: '1', x: 140, y: 642, w: 1060, h: 24 },
    { id: 'a9', role: 'statusbar', name: 'Status bar', x: 0, y: 664, w: 1280, h: 24 },
  ];
  const reader = {
    list: async () => ({ ok: true, windows: st.open ? [{ ...win }] : [] }),
    async snapshot() { return st.open ? { ok: true, ...win, coords: 'window', popup: false, frame: [0, 0, 1280, 688], elements: elements(), areas: [] } : { ok: false, error: 'no window' }; },
    async act(id, action) { st.acts.push([id, action]); return { ok: true }; },
    async cell(window, address) { return { ok: true, coords: 'window', name: address, x: 48, y: 248, w: 82, h: 17, shows: true, value: '', active: 'A1' }; },
    async at() { return { ok: true, found: true, coords: 'window', role: 'root pane', name: 'Untitled 1', x: 0, y: 0, w: 1280, h: 688, in: [] }; },
  };
  const control = {
    events: new EventEmitter(), info: { monitor: { w: 1280, h: 720 } }, log: st.log,
    ping: async () => ({ ok: true, dry: true, path: 'dry' }),
    apps: async () => ({ ok: true, apps: [CALC_APP, SHEET_APP] }),
    async running() { return { ok: true, running: st.open, pids: [] }; },
    async launch(id) { st.launches.push(id); if (id === SHEET_APP.id) setTimeout(() => { st.open = true; }, 20); return { ok: true, pid: 60 }; },
    async startSession() { return { ok: true, status: 'ok', path: 'dry', dry: true }; },
    async shot(opts = {}) {
      st.shots.push(opts);
      const region = opts.crop || { x: 0, y: 0, w: 1280, h: 720 };
      if (opts.format === 'vlines') return { ok: true, lines: [137, 683].filter((x) => x >= region.x && x < region.x + region.w), region };
      if (opts.format === 'png') return { ok: true, png: Buffer.from(JSON.stringify(region)).toString('base64'), zoom: opts.zoom || 1, w: region.w * 2, h: region.h * 2, region, monitor: { w: 1280, h: 720 } };
      return { ok: true, jpeg: 'QUJD', w: region.w, h: region.h, monitor: { w: 1280, h: 720 }, region, sig: [] };
    },
    async click(x, y) { st.log.push({ type: 'click', x, y }); return { ok: true }; },
    async type(t) { st.log.push({ type: 'type', chars: t.length }); return { ok: true }; },
    async key(k) { st.log.push({ type: 'key', key: k }); return { ok: true }; },
    async scroll() { st.log.push({ type: 'scroll' }); return { ok: true }; },
    async releaseAll() { return { ok: true }; },
    x11Windows: async () => ({ ok: true, windows: [] }),
  };
  // the text reader "reads" the ribbon's words that fall inside the region it was given (2x, as the real one)
  const ocr = {
    reads: 0,
    async read(png) {
      this.reads++;
      const region = JSON.parse(Buffer.from(png, 'base64').toString());
      const words = RIBBON_WORDS.map(([text, x, y, w, h]) => ({ text, x, y: y + 32, w, h }))
        .filter((r) => r.x >= region.x && r.y >= region.y && r.x + r.w <= region.x + region.w && r.y + r.h <= region.y + region.h)
        .map((r) => ({ text: r.text, conf: 92, x: (r.x - region.x) * 2, y: (r.y - region.y) * 2, w: r.w * 2, h: r.h * 2 }));
      return { ok: true, words, ms: 5 };
    },
  };
  return { st, reader, control, ocr, win };
}

function tabbedBrain() {
  const calls = { map: [], plan: [], ask: [], what: [], locate: 0 };
  const idOf = (body, name) => body.screen.elements.find((e) => e.name === name)?.id;
  return {
    calls,
    async step() { return { error: 'not in a lesson' }; },
    async locate() { calls.locate++; return { box: null }; },
    async lesson(body) {
      if (body.kind === 'map') {
        calls.map.push(body);
        // boxes in the picture's pixels: the picture is the window crop (0,32 1280x688) at full size
        // as Groq's model really answers: every y at 0.54 of the truth (Sabi corrects it against the words)
        return { taskId: 'L9', provider: 'Groq', items: RIBBON_BOXES.map(([name, kind, x, y, w, h]) => ({ name, kind, box: { x, y: (y + 0) * 0.54, w, h: h * 0.54 } })) };
      }
      if (body.kind === 'plan') {
        calls.plan.push(body);
        const ids = (...names) => names.map((n) => idOf(body, n)).filter(Boolean);
        return {
          taskId: body.taskId || 'L9', provider: 'Groq', title: 'LibreOffice Calc: do sums',
          tour: [
            { name: 'Tabs', ids: ids('File', 'Home', 'Insert', 'Layout', 'Data'), say: 'These are the tabs. Each tab shows a different set of buttons.' },
            { name: 'Clipboard group', ids: ids('Clipboard'), say: 'The Clipboard group has Paste, Cut and Copy.' },
            { name: 'Name Box', ids: ids('Name Box'), say: 'The Name Box shows which cell you are in.' },
            { name: 'Sheet grid', ids: ids('Sheet grid'), say: 'The grid is all the small boxes. Each box is a cell.' },
            { name: 'Bold', ids: ids('Bold'), say: 'Bold makes letters thick.' },
          ],
          practice: [
            { name: 'Click A1', cell: 'A1', say: 'Click the cell A1.', expect: { active: 'A1' } },
            { name: 'Type 5', cell: 'A1', say: 'Type 5 and press Enter.', expect: { cell: { address: 'A1', value: '5' } } },
          ],
          recap: 'The tabs change the buttons.\nA cell holds a number.',
        };
      }
      if (body.kind === 'what') { calls.what.push(body); return { taskId: 'L9', provider: 'Groq', name: body.image ? 'Strikethrough' : body.picked?.name || 'Thing', say: 'It draws a line through the letters.' }; }
      if (body.kind === 'ask') {
        calls.ask.push(body);
        if (body.missing) return { taskId: 'L9', usually: '' };
        if (body.found) return { taskId: 'L9', say: `The ${body.found.name} tab shows buttons to add charts, pictures and links.` };
        return { taskId: 'L9', say: 'Use a formula.', ids: [] };
      }
      return { error: 'no' };
    },
  };
}

function setup() {
  const desk = tabbedDesktop(), brain = tabbedBrain();
  const events = [], rings = [], logs = [];
  const engine = createEngine({
    platform: 'linux', settings: memSettings({ realInput: 'ask' }), history: memHistory(), control: desk.control, reader: desk.reader, brain, ocr: desk.ocr,
    ring: { canShow: () => true, show() {}, hide() {}, send(ev, data) { rings.push([ev, data]); }, pick(on) { rings.push(['pick', on]); } },
    emit: (ev, data) => events.push([ev, data]), log: (...a) => logs.push(a.join(' ')),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  const until = async (fn, ms = 6000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout; last: ${JSON.stringify(last()?.lesson?.say || last()?.status || last()?.error)}`); await new Promise((r) => setTimeout(r, 5)); } };
  const lastRing = () => rings.filter(([e]) => e === 'ring' || e === 'clear').at(-1);
  return { engine, desk, brain, events, rings, logs, last, until, lastRing };
}
const waitingAt = (last, n) => () => last()?.status === 'waiting' && last()?.lesson?.at === n && !last()?.lesson?.picking;

test('G2/G3: a blind ribbon means ONE picture of the app window, words read here, boxes from the model; the plan sees the map', async () => {
  const { engine, desk, brain, last, until, logs } = setup();
  await engine.call('task.start', { text: 'teach me how to use LibreOffice Calc to do sums', mode: 'teach' });
  await until(waitingAt(last, 0));
  // the picture: the app window only (cut to the work area), with the sheet blacked out
  const jpegs = desk.st.shots.filter((o) => !o.format);
  assert.equal(jpegs.length, 1, 'one picture before the plan');
  assert.deepEqual(jpegs[0].crop, { x: 0, y: 32, w: 1280, h: 688 });
  assert.ok(jpegs[0].mask.some((m) => m.x === 48 && m.y === 280 && m.w === 1160), 'the sheet grid is masked');
  // the words: read here, only in the blind band, from the same frame, at 2x
  const pngs = desk.st.shots.filter((o) => o.format === 'png');
  assert.ok(pngs.length >= 1 && pngs.every((o) => o.reuse && o.zoom === 2 && o.crop.y >= 32 && o.crop.y + o.crop.h <= 280));
  assert.ok(desk.ocr.reads >= 1);
  assert.equal(brain.calls.map.length, 1);
  assert.ok(brain.calls.map[0].screen.elements.some((e) => e.name === 'Name Box'), 'the model is told what is already known');
  // the plan saw the map: words from the picture, the picture's boxes, the named Name Box; never the wrapper name
  const els = brain.calls.plan[0].screen.elements;
  for (const n of ['Home', 'Insert', 'Layout', 'Clipboard', 'Name Box', 'Input line']) assert.ok(els.some((e) => e.name === n), `${n} on the map`);
  assert.ok(!els.some((e) => /Please press enter/.test(e.name)));
  assert.equal(brain.calls.plan[0].image, undefined, 'the planner gets the map, not the picture');
  assert.equal(brain.calls.plan[0].taskId, 'L9', 'the map call started the lesson task');
  // the log says when and why the picture was taken
  assert.ok(logs.some((l) => /\[look\] picture of the LibreOffice Calc window only, because the list is poor: nothing is listed in a band \d+ px tall/.test(l)), logs.join('\n'));
  assert.ok(logs.some((l) => /\[look\] map: \d+ parts \(list \d+, words \d+, picture \d+\)/.test(l)));
  assert.ok(last().steps.some((s) => s.kind === 'look' && s.saw === 'picture'));
  engine.stop();
});

test('G4/G5: parts are ringed on map rectangles; where-words are written by code; low-confidence parts say where in words', async () => {
  const { engine, last, until, lastRing, logs } = setup();
  await engine.call('task.start', { text: 'teach me how to use LibreOffice Calc to do sums', mode: 'teach' });
  await until(waitingAt(last, 0));
  const L = () => last().lesson;
  assert.equal(L().parts[0].name, 'Tabs');
  // the tabs row: the union of the five tab words, on the screen (+32)
  assert.deepEqual(lastRing()[1], { x: 239, y: 86, w: 429, h: 17, label: 'Tabs', kind: 'look' });
  assert.match(L().say, /^These are the tabs\. Each tab shows a different set of buttons\. It is at the top/);
  await engine.call('task.next'); await until(waitingAt(last, 1));
  assert.equal(L().parts[1].name, 'Clipboard group');
  // the group box from the picture, corrected against the words (the model put it at 0.54 of its height): within 2 px
  const g = lastRing()[1];
  assert.equal(g.label, 'Clipboard group');
  assert.ok(Math.abs(g.x - 10) <= 2 && Math.abs(g.y - 108) <= 2 && Math.abs(g.w - 125) <= 2 && Math.abs(g.h - 110) <= 2, JSON.stringify(g));
  // top to bottom for the parts with a ring; Bold (a picture box alone, not sure enough for a ring) keeps the
  // planner's place, the last of the tour
  assert.deepEqual(L().parts.filter((p) => p.kind === 'part').map((p) => p.name), ['Tabs', 'Clipboard group', 'Name Box', 'Sheet grid', 'Bold']);
  for (const k of [2, 3, 4]) { await engine.call('task.next'); await until(waitingAt(last, k)); }
  assert.equal(L().parts[4].name, 'Bold');
  assert.deepEqual(lastRing(), ['clear', undefined]);
  assert.match(L().say, /Bold makes letters thick\. It is at the top left of the window/);
  assert.ok(logs.some((l) => /\[ring\] part "Bold": none: found, but not sure enough of its place for a ring/.test(l)));
  engine.stop();
});

test('G4: "where is the insert tab" -> its true neighbours and a ring; "where is the Format tab" -> honestly not there', async () => {
  const { engine, desk, brain, last, until, lastRing, logs } = setup();
  await engine.call('task.start', { text: 'teach me how to use LibreOffice Calc to do sums', mode: 'teach' });
  await until(waitingAt(last, 0));
  const n0 = last().steps.length;
  await engine.call('task.ask', { text: 'where is the insert tab' });
  await until(() => last().steps.length > n0 && last().steps.at(-1).status === 'done' && last().status === 'waiting');
  assert.equal(last().answer, 'The Insert tab shows buttons to add charts, pictures and links. It is at the top of the window, between "Home" and "Layout", in the row of tabs.');
  assert.deepEqual(lastRing()[1], { x: 431, y: 86, w: 42, h: 14, label: 'Insert', kind: 'look' });
  assert.equal(brain.calls.ask.at(-1).found.name, 'Insert');
  assert.equal(last().lesson.at, 0, 'the lesson stays where it was');

  const shotsBefore = desk.st.shots.filter((o) => !o.format).length;
  const n1 = last().steps.length;
  await engine.call('task.ask', { text: 'Where is the Format tab?' });
  await until(() => last().steps.length > n1 && last().steps.at(-1).status === 'done' && last().status === 'waiting');
  assert.equal(last().answer, 'Sabi cannot see "Format tab" on your screen now.');
  assert.deepEqual(lastRing(), ['clear', undefined]);
  assert.equal(brain.calls.ask.at(-1).missing, 'format tab');
  // it looked again: a fresh picture, with the reason in the log
  assert.equal(desk.st.shots.filter((o) => !o.format).length, shotsBefore + 1);
  assert.ok(logs.some((l) => /\[look\] new map: the person asked about "format tab" and it is not on the map/.test(l)), logs.join('\n'));
  assert.ok(logs.some((l) => /\[answer\] "format tab": not on the screen after a fresh look/.test(l)));
  // a lesson never touches the app
  assert.deepEqual(desk.st.log.filter((a) => ['click', 'type', 'key', 'scroll'].includes(a.type)), []);
  engine.stop();
});

test('G2: with pictures off the lesson goes on from the list, and the log says why there is no picture', async () => {
  const { engine, desk, last, until, logs } = setup();
  await engine.call('settings.set', { useVision: false });
  await engine.call('task.start', { text: 'teach me how to use LibreOffice Calc to do sums', mode: 'teach' });
  await until(() => ['waiting', 'error'].includes(last()?.status));
  assert.equal(desk.st.shots.length, 0, 'no picture at all');
  assert.ok(logs.some((l) => /\[look\] the list is poor: .*; no picture: pictures are off in settings/.test(l)), logs.join('\n'));
  engine.stop();
});

test('G3: "What is this?" on an icon the map knows only as part of a group: a close-up picture, with the group as context', async () => {
  const { engine, brain, desk, last, until, lastRing } = setup();
  await engine.call('task.start', { text: 'teach me how to use LibreOffice Calc to do sums', mode: 'teach' });
  await until(waitingAt(last, 0));
  const n = last().steps.length;
  await engine.call('task.point');
  await until(() => last().lesson.picking);
  await engine.call('ring.picked', { x: 600, y: 180 });   // an icon inside the Font group (no word, no box of its own)
  await until(() => !last().lesson.picking && last().steps.length > n && last().steps.at(-1).status !== 'doing' && last().status === 'waiting');
  const body = brain.calls.what.at(-1);
  assert.ok(body.image, 'the close-up picture is sent');
  assert.match(body.picked.where, /marked with a red ring in the picture, .*in the "Font" group/);
  const close = desk.st.shots.filter((o) => o.mark).at(-1);
  assert.deepEqual(close.crop, { x: 480, y: 100, w: 240, h: 160 });
  assert.equal(close.upscale, true);
  assert.equal(last().steps.at(-1).target, 'Strikethrough');
  assert.deepEqual(lastRing()[1], { x: 578, y: 158, w: 44, h: 44, label: 'Strikethrough', kind: 'look' });
  engine.stop();
});
