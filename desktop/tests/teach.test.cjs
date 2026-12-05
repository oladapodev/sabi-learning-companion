// Teach me (APP_CONTRACT.md v4) against fakes: no real screen, no real input. The owner's words of 3 Dec 2026:
// "I said teach, not just go off and do stuff." T1 the words decide, and Sabi never clicks or types in a lesson;
// T2 the right app; T5 the one-click catcher; T6 questions; T7 practice; T8 no blind typing in Do it for me.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createEngine } = require('../lib/engine.cjs');
const { wantsLesson, orderParts, judgePractice, cellAddress, activeCell, sameValue, lessonPublic, lessonForHistory } = require('../lib/teach.cjs');
const { createPicker, PICK_TIMEOUT_MS } = require('../lib/pick.cjs');
const { matchApp } = require('../lib/apps.cjs');
const { fakeDesktop, memSettings, memHistory, CALC_APP } = require('./fakes.cjs');

// ---------------------------------------------------------------- T1: the words decide
test('T1: the owner\'s sentences (with their typos) are lessons', () => {
  for (const t of [
    'teach me how ot use librea office calc to do some calcuation',
    'I said teach, not just go off and do stuff. Teach me: draw around where I should click, lecture me on every part of the app.',
    'I should also be able to point at things and ask what they are for and how to use them',
    'teahc me excel',
    'tech me how to use word',
    'show me how to make a folder',
    'how do i add two cells in calc',
    'how to use the text editor',
    'i want to lern libreoffice calc',
    'explain the parts of calculator',
    'what is this for',
    'walk me through the settings app',
  ]) assert.equal(wantsLesson(t), true, t);
});
test('T1: plain commands are NOT lessons', () => {
  for (const t of [
    'open Calculator and work out 12 times 7',
    'show me my files',
    'open zen broser and go to oladapo.dev',
    'what are the apps i have on my sysytem huh',
    'what is open now?',
    'open firefox and od i then',
    'go to the beach website',
    'open the tech news site',
    'make a spreadsheet of my sales',
    'teach me nothing, just do it',
    'do it for me: how to make a folder',
    '',
  ]) assert.equal(wantsLesson(t), false, t);
});

// ---------------------------------------------------------------- T2: the right app
const APPS = [
  { id: 'org.gnome.Calculator.desktop', name: 'Calculator', generic: '', exec: 'gnome-calculator', keywords: ['calculation', 'arithmetic'] },
  { id: 'libreoffice-calc.desktop', name: 'LibreOffice Calc', generic: 'Spreadsheet', exec: 'libreoffice', wm: 'soffice', keywords: ['Accounting'] },
  { id: 'libreoffice-writer.desktop', name: 'LibreOffice Writer', generic: 'Word Processor', exec: 'libreoffice', keywords: ['Text', 'Letter'] },
  { id: 'org.gnome.TextEditor.desktop', name: 'Text Editor', generic: 'Text Editor', exec: 'gnome-text-editor', keywords: [] },
];
const pick = (t, apps = APPS) => { const m = matchApp(t, apps); return m ? (m.ambiguous ? `?${m.ambiguous.join('|')}` : m.app.name) : null; };
test('T2: a longer, more specific name wins over a short prefix; "calc" alone is asked', () => {
  assert.equal(pick('teach me how ot use librea office calc to do some calcuation'), 'LibreOffice Calc', 'the owner\'s words: not Calculator');
  assert.equal(pick('libre office calc'), 'LibreOffice Calc');
  assert.equal(pick('open libreoffice calc'), 'LibreOffice Calc');
  assert.equal(pick('librea office calc'), 'LibreOffice Calc');
  assert.equal(pick('open the calc sheet'), 'LibreOffice Calc');
  assert.equal(pick('teach me excel'), 'LibreOffice Calc');
  assert.equal(pick('make a table in calc with two columns'), 'LibreOffice Calc');
  assert.equal(pick('open word and write a letter'), 'LibreOffice Writer');
  assert.equal(pick('teach me word'), 'LibreOffice Writer');
  assert.equal(pick('type the word cat in text editor'), 'Text Editor', '"word" in a sentence is not Word');
  assert.equal(pick('type the word cat'), null);
  assert.equal(pick('calculator'), 'Calculator');
  assert.equal(pick('open calc and add 2 and 2'), 'Calculator', 'sums to work out: Calculator');
  assert.equal(pick('teach me calc'), '?LibreOffice Calc|Calculator', 'no context: Sabi asks');
  assert.equal(pick('teach me calc', APPS.filter((a) => a.name !== 'LibreOffice Calc')), 'Calculator', 'only one installed: that one');
  assert.equal(pick('teach me excel', APPS.filter((a) => a.name !== 'LibreOffice Calc')), null, 'no spreadsheet app installed: none');
});

// ---------------------------------------------------------------- pure lesson helpers
test('the tour is walked top to bottom, left to right; unplaced parts keep their slot', () => {
  const p = (name, x, y) => ({ name, rect: x == null ? null : { x, y, w: 10, h: 10 } });
  const out = orderParts([p('Grid', 48, 242), p('Menu', 0, 69), p('Words only'), p('Bold', 357, 138), p('Font', 4, 138), p('Tabs', 143, 751)]).map((x) => x.name);
  assert.deepEqual(out, ['Menu', 'Font', 'Words only', 'Bold', 'Grid', 'Tabs']);
  assert.equal(cellAddress('b3'), 'B3'); assert.equal(cellAddress('$C$12'), 'C12'); assert.equal(cellAddress('hello'), null);
  assert.equal(activeCell({ elements: [{ role: 'textbox', name: 'Name Box', value: 'D4' }] }), 'D4');
  assert.ok(sameValue('12', 12)); assert.ok(sameValue(' 12.0', '12')); assert.ok(!sameValue('', '0'));
  const step = { expect: { active: 'B2' } };
  assert.deepEqual(judgePractice(step, { active: 'A1' }, { active: 'B2' }).done, true);
  assert.match(judgePractice(step, { active: 'A1' }, { active: 'C4' }).wrong, /You clicked C4.*Click B2/);
  assert.equal(judgePractice(step, { active: 'A1' }, { active: 'A1' }), null);
  const sum = { expect: { cell: { address: 'A3', value: '12' } } };
  assert.ok(judgePractice(sum, { cell: { address: 'A3', value: '' } }, { cell: { address: 'A3', value: '12' } }).done);
  assert.match(judgePractice(sum, { cell: { address: 'A3', value: '' } }, { cell: { address: 'A3', value: '57' } }).wrong, /A3 shows 57, not 12/);
  const l = { title: 'T', phase: 'tour', at: 0, say: 's', picking: false, parts: [{ kind: 'part', name: 'Menu', status: 'now', rect: { x: 1 } }] };
  assert.deepEqual(lessonPublic(l).parts, [{ n: 1, kind: 'part', name: 'Menu', status: 'now' }]);
  assert.ok(!JSON.stringify(lessonForHistory(l)).includes('rect'));
});

// ---------------------------------------------------------------- T5: the one-click catcher
function fakeTimers() {
  let t = 0; const q = [];
  return {
    setTimer: (fn, ms) => { const h = { at: t + ms, fn }; q.push(h); return h; },
    clearTimer: (h) => { const i = q.indexOf(h); if (i >= 0) q.splice(i, 1); },
    advance(ms) { t += ms; for (const h of q.filter((x) => x.at <= t)) { q.splice(q.indexOf(h), 1); h.fn(); } },
    get pending() { return q.length; },
  };
}
test('T5: the catcher is on while picking and OFF before the click is used; Esc, timeout and stop turn it off', async () => {
  const calls = [];
  const ring = { pick: (on) => calls.push(on ? 'on' : 'off') };
  const timers = fakeTimers();
  const p = createPicker({ ring, ...timers });
  // a click
  let order = [];
  const a = p.start({ bounds: { x: 0, y: 0 } }).then((v) => { order = [...calls]; return v; });
  assert.equal(p.active, true); assert.deepEqual(calls, ['on']);
  assert.equal(p.picked({ x: 10, y: 20 }), true);
  assert.deepEqual(await a, { x: 10, y: 20 });
  assert.deepEqual(order, ['on', 'off'], 'off before the answer is used');
  assert.equal(p.active, false); assert.equal(timers.pending, 0, 'no timer left behind');
  // Esc / right-click from the page
  calls.length = 0;
  const b = p.start(null); p.picked({ cancel: true });
  assert.equal((await b).cancel, true); assert.deepEqual(calls, ['on', 'off']);
  // the hard timeout
  calls.length = 0;
  const c = p.start(null);
  timers.advance(PICK_TIMEOUT_MS - 1); assert.equal(p.active, true);
  timers.advance(1);
  assert.equal((await c).timeout, true); assert.deepEqual(calls, ['on', 'off']);
  assert.equal(PICK_TIMEOUT_MS, 20000);
  // stop
  calls.length = 0;
  const d = p.start(null); p.cancel('stop');
  assert.equal((await d).cancel, true); assert.deepEqual(calls, ['on', 'off']);
  // a late click with nothing running still makes sure the screen is free
  calls.length = 0;
  assert.equal(p.picked({ x: 1, y: 1 }), false); assert.deepEqual(calls, ['off']);
  // a bad point is a cancel, never a click somewhere random
  const e = p.start(null); p.picked({ x: 'a' }); assert.equal((await e).cancel, true);
  // the ring window throws when turned on: off again at once, and the pick ends
  const bad = createPicker({ ring: { pick: (on) => { if (on) throw new Error('no window'); calls.push('off2'); } }, ...timers });
  assert.equal((await bad.start(null)).cancel, true); assert.ok(calls.includes('off2'));
});

// ---------------------------------------------------------------- a fake LibreOffice Calc (window places, fills the work area)
const SHEET_APP = { id: 'libreoffice-calc.desktop', name: 'LibreOffice Calc', generic: 'Spreadsheet', exec: 'libreoffice', wm: 'soffice', keywords: [] };
const WA = { x: 0, y: 32, width: 1280, height: 688 };
function sheetDesktop() {
  const st = { open: false, active: 'A1', cells: {}, log: [], acts: [], launches: [] };
  const win = { window: '50:0', app: 'soffice', pid: 50, title: 'Untitled 1 — LibreOffice Calc', active: true };
  const cellRect = (addr) => { const col = addr.charCodeAt(0) - 65, row = Number(addr.slice(1)) - 1; return { x: 48 + col * 82, y: 210 + row * 17, w: 82, h: 17 }; };
  const elements = () => [
    { id: 'a0', role: 'menubar', name: 'Menu bar', x: 0, y: 5, w: 1256, h: 27 },
    { id: 'a1', role: 'menu', name: 'File', x: 0, y: 5, w: 42, h: 27, actions: ['click'] },
    { id: 'a2', role: 'toolbar', name: 'Standard', x: 0, y: 32, w: 1262, h: 40 },
    { id: 'a3', role: 'button', name: 'Save', x: 92, y: 34, w: 44, h: 35, actions: ['press'], in: 'toolbar' },
    { id: 'a4', role: 'toolbar', name: 'Formatting', x: 0, y: 72, w: 1280, h: 40 },
    { id: 'a5', role: 'switch', name: 'Bold', x: 357, y: 74, w: 33, h: 35, value: 'not checked', actions: ['press'], in: 'toolbar' },
    { id: 'a6', role: 'textbox', name: 'Name Box', x: 4, y: 114, w: 148, h: 36, value: st.active, in: 'toolbar' },
    { id: 'a7', role: 'grid', name: 'Sheet grid', x: 48, y: 178, w: 1161, h: 450, value: 'A1:O26' },
    { id: 'a8', role: 'statusbar', name: 'Status bar', x: 0, y: 664, w: 1280, h: 24 },
  ].map((e) => (e.id === 'a7' ? e : e));
  const reader = {
    list: async () => ({ ok: true, windows: st.open ? [{ ...win }] : [] }),
    async snapshot() { return st.open ? { ok: true, ...win, coords: 'window', popup: false, frame: [0, 0, 1280, 688], elements: elements() } : { ok: false, error: 'no window' }; },
    async act(id, action, text) { st.acts.push([id, action, text]); return { ok: true }; },
    async cell(window, address) { const r = cellRect(address); return { ok: true, coords: 'window', name: address, ...r, y: r.y - 32, shows: true, value: st.cells[address] || '', active: st.active }; },
    async at(window, x, y) {
      const hit = elements().filter((e) => !['menubar', 'toolbar', 'statusbar', 'grid'].includes(e.role) && x >= e.x && y >= e.y && x < e.x + e.w && y < e.y + e.h)[0];
      if (hit) return { ok: true, found: true, coords: 'window', role: hit.role, name: hit.name, x: hit.x, y: hit.y, w: hit.w, h: hit.h, in: [hit.in === 'toolbar' ? 'Formatting' : ''] };
      return { ok: true, found: true, coords: 'window', role: 'root pane', name: 'Untitled 1', x: 0, y: 0, w: 1280, h: 688, in: [] };
    },
  };
  const control = {
    events: new EventEmitter(), info: { monitor: { w: 1280, h: 720 } }, log: st.log,
    ping: async () => ({ ok: true, dry: true, path: 'dry' }),
    apps: async () => ({ ok: true, apps: [CALC_APP, SHEET_APP] }),
    async running() { return { ok: true, running: st.open, pids: [] }; },
    async launch(id) { st.launches.push(id); if (id === SHEET_APP.id) setTimeout(() => { st.open = true; }, 20); return { ok: true, pid: 50 }; },
    async startSession() { return { ok: true, status: 'ok', path: 'dry', dry: true }; },
    async shot(opts) { st.log.push({ type: 'shot', mark: opts?.mark || null }); return { ok: true, jpeg: 'QUJD', w: 520, h: 340, monitor: { w: 1280, h: 720 }, region: opts?.crop || { x: 0, y: 0, w: 1280, h: 720 }, sig: [] }; },
    async click(x, y) { st.log.push({ type: 'click', x, y }); return { ok: true }; },
    async type(t) { st.log.push({ type: 'type', chars: t.length }); return { ok: true }; },
    async key(k) { st.log.push({ type: 'key', key: k }); return { ok: true }; },
    async scroll() { st.log.push({ type: 'scroll' }); return { ok: true }; },
    async releaseAll() { st.log.push({ type: 'release_all' }); return { ok: true }; },
    x11Windows: async () => ({ ok: true, windows: [] }),
  };
  return { st, reader, control, win, cellRect };
}

/** A planner for lessons: the plan (parts in a jumbled order, to check the walk), answers and "what is this". */
function lessonBrain() {
  const calls = { plan: 0, ask: [], what: [], step: 0 };
  const id = (body, name) => body.screen.elements.find((e) => e.name === name)?.id;
  return {
    calls,
    async step() { calls.step++; return { say: 'I click Save.', action: { type: 'click', target: 'a3' }, taskId: 'T' }; },
    async locate() { return { box: null }; },
    async lesson(body) {
      if (body.kind === 'plan') {
        calls.plan++; calls.planBody = body;
        return {
          taskId: 'L1', title: 'LibreOffice Calc: do sums',
          tour: [
            { name: 'The grid', ids: [id(body, 'Sheet grid')], say: 'The grid is all the small boxes. Each box is a cell. It is in the middle.' },
            { name: 'Menu bar', ids: [id(body, 'Menu bar')], say: 'The menu bar is at the top. It has words like File and Edit.' },
            { name: 'Name Box', ids: [id(body, 'Name Box')], say: 'The Name Box shows which cell you are in. It is on the left, above the grid.' },
            { name: 'Formatting toolbar', ids: [id(body, 'Formatting')], say: 'These buttons change how words look. They are under the first row of buttons.' },
            { name: 'Status bar', ids: [id(body, 'Status bar')], say: 'The status bar is at the bottom. It shows the sum of the cells you choose.' },
          ],
          practice: [
            { name: 'Click B2', cell: 'B2', say: 'Click the cell B2.', expect: { active: 'B2' } },
            { name: 'Type 5 and Enter', cell: 'B2', say: 'Type 5, then press Enter.', expect: { cell: { address: 'B2', value: '5' } } },
            { name: 'Click B3', cell: 'B3', say: 'Click the cell B3.', expect: { active: 'B3' } },
            { name: 'Add', cell: 'B4', say: 'In B4 type =B2+B3 and press Enter.', expect: { cell: { address: 'B4', value: '12' } } },
          ],
          recap: 'Each small box is a cell.\nA sum starts with =.',
        };
      }
      if (body.kind === 'ask') { calls.ask.push(body); return { taskId: 'L1', say: 'You add two cells with a formula like =B2+B3. You type it in a cell, in the grid in the middle.', ids: [id(body, 'Sheet grid')] }; }
      if (body.kind === 'what') { calls.what.push(body); return { taskId: 'L1', name: body.picked.name || 'Thing', say: `${body.picked.name || 'This'} makes letters thick. It is on the Formatting toolbar.` }; }
      return { error: 'no' };
    },
  };
}

function setupLesson({ desk = sheetDesktop(), brain = lessonBrain(), settings = {} } = {}) {
  const events = [], rings = [];
  const history = memHistory();
  const ring = {
    canShow: () => true, show() {}, hide() {},
    send(ev, data) { rings.push([ev, data]); },
    pick(on) { rings.push(['pick', on]); },
  };
  const engine = createEngine({
    platform: 'linux', settings: memSettings({ realInput: 'ask', ...settings }), history, control: desk.control, reader: desk.reader, brain, ring,
    emit: (ev, data) => events.push([ev, data]),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  const until = async (fn, ms = 6000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout; last task: ${JSON.stringify(last()?.lesson || last()?.status)}`); await new Promise((r) => setTimeout(r, 5)); } };
  const ringsFor = () => rings.filter(([e]) => e === 'ring').map(([, d]) => d);
  return { engine, desk, brain, events, rings, ringsFor, last, until, history };
}
const handsOn = (desk) => desk.st.log.filter((a) => ['click', 'type', 'key', 'scroll'].includes(a.type));
const waitingAt = (last, n) => () => last()?.status === 'waiting' && last()?.lesson?.at === n && !last()?.lesson?.picking;

test('T1/T3/T4/T6/T7: the owner\'s words in Do it for me give a lesson; Sabi never clicks or types in it', async () => {
  const { engine, desk, brain, last, until, ringsFor, rings, history } = setupLesson();
  const { id } = await engine.call('task.start', { text: 'teach me how ot use librea office calc to do some calcuation', mode: 'auto' });
  await until(waitingAt(last, 0));
  const t = last();
  assert.equal(t.mode, 'teach', 'decided in code from the words');
  assert.equal(t.app, 'LibreOffice Calc');
  assert.deepEqual(desk.st.launches, [SHEET_APP.id], 'only the spreadsheet was opened (not Calculator)');
  assert.equal(t.lesson.title, 'LibreOffice Calc: do sums');
  assert.equal(t.lesson.phase, 'tour');
  // T3: the tour is walked top to bottom: menu bar, formatting bar, name box, grid, status bar
  assert.deepEqual(t.lesson.parts.filter((p) => p.kind === 'part').map((p) => p.name), ['Menu bar', 'Formatting toolbar', 'Name Box', 'The grid', 'Status bar']);
  assert.equal(t.lesson.parts.filter((p) => p.kind === 'do').length, 4);
  assert.equal(t.lesson.parts[0].status, 'now');
  assert.match(t.lesson.say, /menu bar is at the top/);
  // T4: the ring is on the true rectangle: window places + the window that fills the work area (y + 32)
  assert.deepEqual(ringsFor().at(-1), { x: 0, y: 37, w: 1256, h: 27, label: 'Menu bar', kind: 'look' });
  assert.equal(t.steps.at(-1).kind, 'explain');
  // a typed message while the lesson waits is a question, never a new task
  const again = await engine.call('task.start', { text: 'how do I add two cells?', mode: 'auto' });
  assert.equal(again.id, id); assert.equal(again.asked, true);
  await until(() => brain.calls.ask.length === 1 && last()?.status === 'waiting' && last()?.answer);
  assert.match(last().answer, /=B2\+B3/);
  assert.equal(last().lesson.at, 0, 'the lesson stays where it was');
  assert.equal(brain.calls.ask[0].part.name, 'Menu bar');
  assert.deepEqual(ringsFor().at(-1), { x: 48, y: 210, w: 1161, h: 450, label: 'Answer', kind: 'look' }, 'the answer is a place: ringed');
  // task.ask works the same
  await engine.call('task.ask', { text: 'what is the menu bar for?' });
  await until(() => brain.calls.ask.length === 2 && last()?.status === 'waiting');
  // T5: point and ask: the ring layer catches one click; it is off before Sabi uses the click
  await engine.call('task.point');
  await until(() => last()?.lesson?.picking === true);
  assert.deepEqual(rings.filter(([e]) => e === 'pick').map(([, on]) => on), [true]);
  await engine.call('ring.picked', { x: 370, y: 32 + 74 + 10 });   // on Bold (window y 74 -> screen y 106)
  await until(() => brain.calls.what.length === 1 && last()?.status === 'waiting' && !last()?.lesson?.picking);
  const picks = rings.filter(([e]) => e === 'pick').map(([, on]) => on);
  assert.deepEqual(picks, [true, false]);
  assert.equal(brain.calls.what[0].picked.name, 'Bold');
  assert.match(last().answer, /Bold makes letters thick/);
  assert.equal(last().steps.at(-1).kind, 'explain'); assert.equal(last().steps.at(-1).target, 'Bold');
  assert.deepEqual(ringsFor().at(-1), { x: 357, y: 106, w: 33, h: 35, label: 'Bold', kind: 'look' });
  // a click outside the app's window: said, nothing else
  await engine.call('task.point');
  await until(() => last()?.lesson?.picking === true);
  await engine.call('ring.picked', { x: 600, y: 10 });              // the top bar, above the window
  await until(() => last()?.status === 'waiting' && !last()?.lesson?.picking && /outside/.test(last()?.steps.at(-1).say));
  assert.equal(brain.calls.what.length, 1);
  // Esc while picking: off, no explanation
  await engine.call('task.point');
  await until(() => last()?.lesson?.picking === true);
  await engine.call('ring.picked', { cancel: true });
  await until(() => last()?.status === 'waiting' && !last()?.lesson?.picking);
  assert.equal(rings.filter(([e]) => e === 'pick').map(([, on]) => on).join(','), 'true,false,true,false,true,false');
  // back and next through the tour
  await engine.call('task.next'); await until(waitingAt(last, 1));
  await engine.call('task.back'); await until(waitingAt(last, 0));
  for (let k = 1; k <= 5; k++) { await engine.call('task.next'); await until(waitingAt(last, k)); }
  // T7: practice. A wrong cell gets one kind sentence; the right one moves on by itself
  assert.equal(last().lesson.phase, 'practice');
  assert.equal(last().lesson.parts[5].name, 'Click B2');
  assert.deepEqual(ringsFor().at(-1), { x: 130, y: 227, w: 82, h: 17, label: 'You do · Click B2', kind: 'do' }, 'the cell to click is ringed');
  desk.st.active = 'C4';
  await until(() => /You clicked C4/.test(last()?.lesson?.say || ''));
  assert.equal(last().lesson.at, 5, 'not a restart');
  desk.st.active = 'B2';
  await until(waitingAt(last, 6));
  assert.match(last().steps.find((s) => s.kind === 'do' && s.target === 'Click B2').say, /You did it: the cursor is in B2/);
  desk.st.cells.B2 = '5';
  await until(waitingAt(last, 7));
  // "I did it" moves on without proof; "next" skips
  await engine.call('task.did'); await until(waitingAt(last, 8));
  await engine.call('task.next');
  await until(() => last()?.status === 'done');
  const end = last();
  assert.equal(end.lesson.phase, 'done');
  assert.deepEqual(end.lesson.parts.slice(5).map((p) => p.status), ['done', 'done', 'done', 'skipped']);
  assert.match(end.answer, /Each small box is a cell/);
  assert.ok(end.answer.split('\n').length <= 3);
  // T1: nothing was clicked, typed, pressed or scrolled in the app, and the step planner was never asked
  assert.deepEqual(handsOn(desk), []);
  assert.deepEqual(desk.st.acts, []);
  assert.equal(brain.calls.step, 0);
  assert.equal(brain.calls.plan, 1);
  // T9: history keeps the lesson's title and parts
  const h = history.get(end.id);
  assert.equal(h.lesson.title, 'LibreOffice Calc: do sums');
  assert.equal(h.lesson.parts.length, 9);
  assert.equal(h.mode, 'teach');
});

test('T1: Teach me chosen in the settings; the planner\'s actions are never sent; Stop while picking frees the screen', async () => {
  const { engine, desk, last, until, rings } = setupLesson({ settings: { mode: 'teach' } });
  await engine.call('task.start', { text: 'LibreOffice Calc' });
  await until(waitingAt(last, 0));
  assert.equal(last().mode, 'teach');
  // switching the mode in the middle does not turn a lesson into clicking
  await engine.call('settings.set', { mode: 'auto' });
  assert.equal(last().mode, 'teach');
  await engine.call('task.point');
  await until(() => last()?.lesson?.picking === true);
  await engine.call('task.stop');
  await until(() => last()?.status === 'stopped');
  assert.deepEqual(rings.filter(([e]) => e === 'pick').map(([, on]) => on), [true, false]);
  assert.equal(last().lesson.picking, false);
  assert.deepEqual(handsOn(desk).filter((a) => a.type !== 'release_all'), []);
});

test('T2: "teach me calc" asks which app first, then opens only that one', async () => {
  const { engine, desk, last, until } = setupLesson();
  await engine.call('task.start', { text: 'teach me calc', mode: 'show' });
  await until(() => last()?.status === 'asking');
  assert.match(last().question.text, /LibreOffice Calc\? Press No for Calculator/);
  await engine.call('task.answer', { yes: true });
  await until(waitingAt(last, 0));
  assert.deepEqual(desk.st.launches, [SHEET_APP.id]);
  await engine.call('task.stop');
});

// ---------------------------------------------------------------- T8: Do it for me never types blind
function scripted(...answers) {
  const seen = [];
  return { seen, async step(body) { seen.push(body); const a = answers.shift() || { say: 'Done.', action: { type: 'done' } }; return { taskId: 'T', ...(typeof a === 'function' ? a(body) : a) }; }, async locate() { return { box: null }; } };
}
test('T8: a type whose box could not be reached fails, types nothing, and tells the planner; no blind typing after', async () => {
  const desk = fakeDesktop({ coords: 'none' });   // no places at all (as the owner's sheet had none)
  // the owner's sheet: a cell named A1 that has no place on the screen and no action
  const snap0 = desk.reader.snapshot;
  desk.reader.snapshot = async (...a) => { const s = await snap0(...a); if (s.ok) s.elements.push({ id: 'c1', role: 'cell', name: 'A1', x: 0, y: 0, w: 0, h: 0, in: 'table' }); return s; };
  const brain = scripted(
    { say: 'I type 5 into A1.', action: { type: 'type', target: 'c1', text: '5' } },
    { say: 'I type 5.', action: { type: 'type', text: '5' } },
  );
  const events = [];
  const engine = createEngine({
    platform: 'linux', settings: memSettings({ realInput: 'yes' }), history: memHistory(), control: desk.control, reader: desk.reader, brain,
    ring: { send() {}, show() {}, hide() {}, canShow: () => true }, emit: (e, d) => events.push([e, d]),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  await engine.call('task.start', { text: 'Open Calculator and type 5', mode: 'auto' });
  const t0 = Date.now();
  while (!['done', 'error', 'stopped'].includes(last()?.status)) { if (Date.now() - t0 > 8000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); }
  assert.equal(desk.log.filter((a) => a.type === 'type').length, 0, 'nothing was typed');
  const typed = last().steps.filter((s) => s.kind === 'type');
  assert.equal(typed.length, 2);
  assert.ok(typed.every((s) => s.status === 'failed'), JSON.stringify(typed));
  assert.match(typed[0].say, /Not done: /);
  assert.match(typed[1].say, /Not done: no box in the app had the cursor/);
  assert.match(brain.seen[1].history.at(-1).result, /NOT done: /, 'the planner hears the first failure');
  assert.match(brain.seen[2].history.at(-1).result, /NOT done: .*nothing was typed/, 'and the refused blind typing');
});

test('T8: typing into the cell with the cursor is allowed; a task never ends with the cell still being edited', async () => {
  const run = async (answers) => {
    const desk = sheetDesktop(); desk.st.open = true;
    const brain = scripted(...answers);
    const events = [];
    const engine = createEngine({
      platform: 'linux', settings: memSettings({ realInput: 'yes' }), history: memHistory(), control: desk.control, reader: desk.reader, brain,
      ring: { send() {}, show() {}, hide() {}, canShow: () => true }, emit: (e, d) => events.push([e, d]),
      displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 }),
    });
    engine.perms.see = 'ok'; engine.perms.control = 'ok';
    const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
    await engine.call('task.start', { text: 'open libreoffice calc and put 5 in the cell', mode: 'auto' });
    const t0 = Date.now();
    while (!['done', 'error', 'stopped'].includes(last()?.status)) { if (Date.now() - t0 > 8000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); }
    await new Promise((r) => setTimeout(r, 50));
    return { desk, last };
  };
  // typed, then done without Enter: Escape so the cell is not left in edit mode
  const a = await run([{ say: 'I type 5.', action: { type: 'type', text: '5' } }]);
  assert.equal(a.desk.st.log.filter((x) => x.type === 'type').length, 1, 'the cell with the cursor (A1) takes it');
  assert.equal(a.desk.st.log.filter((x) => x.type === 'key').map((x) => x.key).join(), 'Escape');
  // typed and committed with Enter: no Escape
  const b = await run([{ say: 'I type 5.', action: { type: 'type', text: '5' } }, { say: 'Enter.', action: { type: 'key', key: 'Enter' } }]);
  assert.equal(b.desk.st.log.filter((x) => x.type === 'key').map((x) => x.key).join(), 'Enter');
});

test('T2: one request never opens two apps: a second app the words do not name is refused', async () => {
  const desk = fakeDesktop();
  const brain = scripted({ say: 'I open Mail.', action: { type: 'open', app: 'Mail' } }, { say: 'Done.', action: { type: 'done' } });
  const events = [];
  const engine = createEngine({
    platform: 'linux', settings: memSettings({ realInput: 'yes' }), history: memHistory(), control: desk.control, reader: desk.reader, brain,
    ring: { send() {}, show() {}, hide() {}, canShow: () => true }, emit: (e, d) => events.push([e, d]),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  const t0 = Date.now();
  while (!['done', 'error', 'stopped'].includes(last()?.status)) { if (Date.now() - t0 > 8000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); }
  assert.deepEqual(desk.log.filter((a) => a.type === 'launch').map((a) => a.id), [CALC_APP.id]);
  const open = last().steps.filter((s) => s.kind === 'open');
  assert.equal(open.at(-1).status, 'failed');
  assert.match(open.at(-1).say, /does not open a second app/);
  assert.match(brain.seen[1].history.at(-1).result, /refused: Sabi already opened Calculator/);
});
