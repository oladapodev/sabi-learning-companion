// The owner's reports of 3 Dec 2026, as engine tests against the fake desktop (no real screen, no real input):
// permission window covered by Sabi, no ring on native Wayland apps, "C" pressed twice on an empty display,
// pictures of the whole screen, text answers, the voice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../lib/engine.cjs');
const { fakeDesktop, calcBrain, memSettings, memHistory } = require('./fakes.cjs');

const WA = { x: 0, y: 32, width: 1280, height: 688 };
const DISPLAY = { bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: WA, scaleFactor: 1 };

function setup({ settings = {}, brain = calcBrain(), desk = fakeDesktop(), perms = 'ok', opts = {} } = {}) {
  const events = [], ringMsgs = [], calls = [];
  const engine = createEngine({
    platform: 'linux', settings: memSettings(settings), history: memHistory(), control: desk.control, reader: desk.reader, brain,
    ring: { send: (ev, data) => ringMsgs.push([ev, data]), show() {}, hide() {}, canShow: () => true },
    emit: (ev, data) => events.push([ev, data]),
    displayFor: () => DISPLAY,
    beforePermission: () => calls.push('aside'), afterPermission: () => calls.push('back'),
    ...opts,
  });
  if (perms === 'ok') { engine.perms.see = 'ok'; engine.perms.control = 'ok'; }
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out waiting'); };
  return { engine, events, ringMsgs, calls, last, until, desk, brain };
}
const ended = (t) => ['done', 'stopped', 'error'].includes(t?.status);

test('owner case: C on an empty display changes nothing and that is fine; the sum goes on', async () => {
  const brain = calcBrain({ sequence: ['5', '0', '0', '+', '4', '0', '0', '='], answer: '900' });
  const inner = brain.step;
  let first = true;
  brain.step = async (body, sig) => {
    if (first) { first = false; brain.calls.push(body); const c = body.screen.elements.find((e) => e.name === 'C'); return { say: 'I clear the calculator first.', action: { type: 'click', target: c.id }, taskId: 'T' }; }
    return inner(body, sig);
  };
  const { engine, last, until } = setup({ brain });
  await engine.call('task.start', { text: 'Open Calculator and add 500 and 400', mode: 'auto' });
  await until(() => ended(last()), 15000);
  const t = last();
  assert.equal(t.status, 'done', t.error);
  const c = t.steps.find((s) => s.target === 'C');
  assert.equal(c.status, 'done', 'C on an empty display is a finished step');
  assert.ok(!t.steps.some((s) => s.kind === 'look'), 'no "Nothing changed. I look again."');
  assert.equal(t.steps.filter((s) => s.target === 'C').length, 1, 'C pressed once');
  // the planner was told why nothing changed, and what the display shows
  const after = brain.calls[1];
  assert.match(after.history[0].result, /already clear/);
  assert.match(brain.calls[0].screen.sees, /Calculator/);
  assert.ok(t.steps.filter((s) => s.kind === 'click').every((s) => s.saw === 'list'), 'every step looked at the list only');
});

test('the planner is told what the app shows now (named display, empty value, history rows)', async () => {
  const brain = { calls: [], async step(body) { this.calls.push(body); return { say: 'Done.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  const desk = fakeDesktop();
  const snap = desk.reader.snapshot;
  desk.reader.snapshot = async (...a) => {
    const s = await snap(...a);
    if (!s.ok) return s;
    // what GNOME Calculator gives: the display has no name; history rows are labels in a list
    return { ...s, elements: [{ id: 'h0', role: 'label', name: '500+400', in: 'list', x: 0, y: 0, w: 80, h: 20 }, { ...s.elements[0], name: '', value: '' }, ...s.elements.slice(1)] };
  };
  const { engine, last, until } = setup({ brain, desk });
  await engine.call('task.start', { text: 'Open Calculator and add 500 and 400', mode: 'auto' });
  await until(() => ended(last()));
  const scr = brain.calls[0].screen;
  assert.equal(scr.sees, 'The display is empty');
  assert.equal(scr.elements.find((e) => e.id === 'a0').name, 'Display');
  assert.equal(scr.elements.find((e) => e.id === 'a0').value, '');
  assert.match(scr.elements.find((e) => e.id === 'h0').note, /history/);
  assert.equal(last().sees, 'The display is empty');
});

test('native Wayland app: Sabi makes it fill the work area, then the ring and the real click land exactly', async () => {
  const desk = fakeDesktop({ coords: 'window', maximizable: true, workArea: WA });
  const { engine, last, until, ringMsgs } = setup({ desk });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => ended(last()), 15000);
  assert.equal(last().status, 'done', last().error);
  assert.equal(desk.s.max, true, 'the Maximize button was pressed through the accessibility service');
  assert.equal(desk.s.display, '84');
  const clicks = desk.log.filter((a) => a.type === 'click');
  const rings = ringMsgs.filter(([e]) => e === 'ring').map(([, d]) => d);
  assert.equal(clicks.length, 5, 'real clicks, not quiet presses');
  for (const [i, name] of ['1', '2', '×', '7', '='].entries()) {
    const el = desk.elements().find((e) => e.name === name);   // screen places of the filled window
    assert.deepEqual([clicks[i].x, clicks[i].y], [el.x + el.w / 2, el.y + el.h / 2], name);
    assert.deepEqual([rings[i].x, rings[i].y, rings[i].w, rings[i].h], [el.x, el.y, el.w, el.h], name);
  }
  // the ring is drawn before every press
  const order = ringMsgs.map(([e]) => e).filter((e) => e === 'ring' || e === 'press');
  assert.deepEqual(order.slice(0, 4), ['ring', 'press', 'ring', 'press']);
});

test('real input not allowed: the quiet accessibility press, and the ring is still drawn', async () => {
  const desk = fakeDesktop({ coords: 'window', maximizable: true, workArea: WA });
  const { engine, last, until, ringMsgs } = setup({ desk, settings: { realInput: 'no' } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => ended(last()), 15000);
  assert.equal(last().status, 'done', last().error);
  assert.equal(desk.log.filter((a) => a.type === 'click').length, 0);
  assert.equal(ringMsgs.filter(([e]) => e === 'ring').length, 5);
});

test('window not known and windowOnly: no picture is ever taken; the planner is told it cannot see', async () => {
  const desk = fakeDesktop({ coords: 'window' });
  let shots = 0;
  desk.control.shot = async () => { shots++; return { ok: false }; };
  const poor = desk.reader.snapshot;
  desk.reader.snapshot = async (...a) => { const s = await poor(...a); return s.ok ? { ...s, elements: s.elements.slice(0, 1) } : s; };
  const brain = { calls: [], async step(body) { this.calls.push(body); return { say: 'I cannot see it.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { throw new Error('no picture may be sent'); } };
  const { engine, last, until } = setup({ desk, brain, settings: { fitApp: false } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => ended(last()));
  assert.equal(shots, 0);
  assert.equal(brain.calls[0].image, undefined);
  assert.match(brain.calls[0].cannotSee, /does not know where the window is/);
});

test('poor list with a known window: one picture, cut to the window', async () => {
  const desk = fakeDesktop({ coords: 'screen' });
  const crops = [];
  desk.control.shot = async (o) => { crops.push(o.crop); return { ok: true, jpeg: 'QUJD', w: o.crop.w, h: o.crop.h, monitor: { w: 1280, h: 720 }, region: o.crop, sig: [] }; };
  const poor = desk.reader.snapshot;
  desk.reader.snapshot = async (...a) => { const s = await poor(...a); return s.ok ? { ...s, elements: s.elements.slice(0, 1) } : s; };
  const brain = { calls: [], async step(body) { this.calls.push(body); return { say: 'Done.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  const { engine, last, until } = setup({ desk, brain });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => ended(last()));
  assert.deepEqual(crops[0], { x: 400, y: 80, w: 360, h: 520 }, 'the window, not the screen');
  assert.equal(brain.calls[0].withPicture, true);
  assert.equal(last().steps.at(-1).saw, 'picture');
});

test('the planner asks to look: one picture of the window on the next step', async () => {
  const desk = fakeDesktop({ coords: 'screen' });
  let shots = 0;
  desk.control.shot = async (o) => { shots++; return { ok: true, jpeg: 'QUJD', w: o.crop.w, h: o.crop.h, monitor: { w: 1280, h: 720 }, region: o.crop, sig: [] }; };
  const brain = { calls: [], async step(body) { this.calls.push(body); return this.calls.length === 1 ? { say: 'I look at the chart.', action: { type: 'look' }, taskId: 'T' } : { say: 'Done.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  const { engine, last, until } = setup({ desk, brain });
  await engine.call('task.start', { text: 'Open Calculator and tell me what the chart shows', mode: 'auto' });
  await until(() => ended(last()));
  assert.equal(brain.calls[0].image, undefined, 'the first step: the list only');
  assert.equal(brain.calls[1].withPicture, true);
  assert.equal(shots, 1);
  assert.equal(last().steps.find((s) => s.kind === 'look').saw, 'picture');
});

test('a question the planner asks takes words; the answer reaches the planner', async () => {
  const brain = { calls: [], async step(body) { this.calls.push(body); return this.calls.length === 1 ? { say: 'Which numbers should I add?', action: { type: 'ask' }, taskId: 'T' } : { say: 'Done.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  const { engine, last, until } = setup({ brain });
  await engine.call('task.start', { text: 'Open Calculator and add my numbers', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.deepEqual(last().question, { text: 'Which numbers should I add?', kind: 'text' });
  await engine.call('task.answer', { yes: true, text: '  12 and 7 ' });
  await until(() => ended(last()));
  assert.equal(brain.calls[1].history.at(-1).result, 'the person answered: 12 and 7');
});

test('permission: every Sabi window steps aside while the system asks, and comes back', async () => {
  const desk = fakeDesktop();
  const order = [];
  desk.control.startSession = async () => { order.push('system asks'); return { ok: true, status: 'ok', path: 'portal' }; };
  const { engine, calls } = setup({ desk, perms: 'needed', opts: { beforePermission: () => order.push('aside'), afterPermission: () => order.push('back') } });
  assert.deepEqual(await engine.call('perm.ask', { kind: 'see' }), { status: 'ok' });
  assert.deepEqual(order, ['aside', 'system asks', 'back']);
  assert.deepEqual(await engine.call('perm.ask', { kind: 'control' }), { status: 'ok' }, 'one session gives both');
  assert.equal(order.length, 3, 'not asked twice');
  const s = await engine.call('state');
  assert.equal(s.perms.see, 'ok'); assert.equal(s.perms.control, 'ok');
  assert.deepEqual(calls, []);
});

test('permission refused: a plain message, the windows come back, the second ask of the same press does not ask again', async () => {
  const desk = fakeDesktop();
  let asked = 0;
  desk.control.startSession = async () => { asked++; return { ok: true, status: 'refused' }; };
  const { engine, calls } = setup({ desk, perms: 'needed' });
  await assert.rejects(engine.call('perm.ask', { kind: 'see' }), /did not allow it/);
  await assert.rejects(engine.call('perm.ask', { kind: 'control' }), /did not allow it/);
  assert.equal(asked, 1);
  assert.deepEqual(calls, ['aside', 'back']);
  assert.equal((await engine.call('state')).perms.control, 'needed');
});

test('permission: two calls at once share one system window', async () => {
  const desk = fakeDesktop();
  let asked = 0;
  desk.control.startSession = async () => { asked++; await new Promise((r) => setTimeout(r, 30)); return { ok: true, status: 'ok', path: 'portal' }; };
  const { engine } = setup({ desk, perms: 'needed' });
  const [a, b] = await Promise.all([engine.call('perm.ask', { kind: 'see' }), engine.call('perm.ask', { kind: 'control' })]);
  assert.equal(a.status, 'ok'); assert.equal(b.status, 'ok'); assert.equal(asked, 1);
});

test('start-up: the restore token opens the session again without asking, and State says so', async () => {
  const desk = fakeDesktop();
  desk.control.ping = async () => ({ ok: true, path: 'none', portal: true, ydotool: false });
  desk.control.startSession = async () => ({ ok: true, status: 'ok', path: 'portal' });
  const { engine, calls } = setup({ desk, perms: 'needed', opts: { hasToken: () => true } });
  await engine.init();
  const s = await engine.call('state');
  assert.equal(s.perms.see, 'ok'); assert.equal(s.perms.control, 'ok');
  assert.deepEqual(calls, [], 'a quick restore never moves Sabi windows');
});

test('start-up: a restore that shows the system window moves Sabi aside, and a "no" leaves State true', async () => {
  const desk = fakeDesktop();
  desk.control.ping = async () => ({ ok: true, path: 'none', portal: true, ydotool: false });
  desk.control.startSession = async () => { await new Promise((r) => setTimeout(r, 1100)); return { ok: true, status: 'refused' }; };
  const { engine, calls } = setup({ desk, perms: 'needed', opts: { hasToken: () => true } });
  await engine.init();
  assert.deepEqual(calls, ['aside', 'back']);
  assert.equal((await engine.call('state')).perms.control, 'needed');
});

test('voice on: each step is read out loud; off: silent', async () => {
  for (const voice of [true, false]) {
    const said = [];
    const { engine, last, until } = setup({ settings: { voice }, opts: { speak: async (t) => { said.push(t); } } });
    await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
    await until(() => ended(last()), 10000);
    if (voice) { assert.ok(said.includes('I press 1.')); assert.ok(said.includes('The answer is 84.')); } else assert.equal(said.length, 0);
  }
});

test('no Maximize button (GNOME default): Super+Up only when the app is the active window and real input is allowed', async () => {
  for (const [active, realInput, want] of [[true, 'yes', true], [false, 'yes', false], [true, 'no', false]]) {
    const desk = fakeDesktop({ coords: 'window', workArea: WA });
    const list = desk.reader.list;
    desk.reader.list = async () => { const l = await list(); return { ...l, windows: l.windows.map((w) => ({ ...w, active })) }; };
    const { engine, last, until } = setup({ desk, settings: { realInput } });
    await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
    await until(() => ['done', 'stopped', 'error'].includes(last()?.status), 15000);
    assert.equal(desk.log.some((a) => a.type === 'key' && a.key === 'Super+Up'), want, `active ${active}, realInput ${realInput}`);
  }
});
