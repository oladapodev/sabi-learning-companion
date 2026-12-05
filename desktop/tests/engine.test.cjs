// The engine against a fake calculator desktop: the contract events, the loop, yes-questions, Stop, modes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../lib/engine.cjs');
const { fakeDesktop, calcBrain, memSettings, memHistory } = require('./fakes.cjs');

function setup({ settings = {}, brain = calcBrain(), coords, perms = 'ok', engineOpts = {}, displayFocused = false } = {}) {
  const desk = fakeDesktop({ coords, displayFocused });
  const events = [];
  const ringMsgs = [];
  const st = memSettings(settings);
  const engine = createEngine({
    platform: 'linux', settings: st, history: memHistory(), control: desk.control, reader: desk.reader, brain,
    ring: { send: (ev, data) => ringMsgs.push([ev, data]), show() {}, hide() {}, canShow: () => true },
    emit: (ev, data) => events.push([ev, data]),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1 }),
    ...engineOpts,
  });
  if (perms === 'ok') { engine.perms.see = 'ok'; engine.perms.control = 'ok'; }
  const tasks = () => events.filter(([e]) => e === 'task').map(([, t]) => t);
  const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out waiting'); };
  const last = () => tasks().at(-1);
  return { desk, engine, events, ringMsgs, st, tasks, until, last, brain };
}

test('Do it for me: opens Calculator, clicks 1 2 × 7 =, and the events follow the contract', async () => {
  const { desk, engine, tasks, until, last, ringMsgs, brain } = setup();
  const { id } = await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  assert.ok(id);
  await until(() => ['done', 'error', 'stopped'].includes(last()?.status));
  const t = last();
  assert.equal(t.status, 'done', t.error);
  assert.equal(desk.s.display, '84');
  assert.equal(t.app, 'Calculator');
  assert.deepEqual(t.steps.map((s) => s.kind), ['open', 'click', 'click', 'click', 'click', 'click', 'done']);
  assert.deepEqual(t.steps.slice(1, 6).map((s) => s.target), ['1', '2', '×', '7', '=']);
  assert.ok(t.steps.every((s) => s.status === 'done' && (s.kind === 'done' || typeof s.ms === 'number')));
  for (const k of ['id', 'text', 'mode', 'app', 'status', 'steps', 'question', 'error', 'startedAt', 'endedAt']) assert.ok(k in t, k);
  const statuses = new Set(tasks().map((x) => x.status));
  for (const st of ['starting', 'acting', 'looking', 'thinking', 'done']) assert.ok(statuses.has(st), st);
  // every click landed on the centre of the key, and the ring sat exactly on the key
  const clicks = desk.log.filter((a) => a.type === 'click');
  assert.equal(clicks.length, 5);
  const rings = ringMsgs.filter(([e]) => e === 'ring').map(([, d]) => d);
  for (const [i, name] of ['1', '2', '×', '7', '='].entries()) {
    const el = desk.elements().find((e) => e.name === name);
    assert.deepEqual([clicks[i].x, clicks[i].y], [el.x + el.w / 2, el.y + el.h / 2]);
    assert.deepEqual([rings[i].x, rings[i].y, rings[i].w, rings[i].h], [el.x, el.y, el.w, el.h]);
    assert.equal(rings[i].label, `Click · ${name}`);
  }
  assert.equal(desk.log[0].type, 'launch');
  assert.equal(brain.calls.length, 6);
  // history: newest first, without steps in the state; steps through history.open
  const s = await engine.call('state');
  assert.equal(s.history[0].result, 'done');
  assert.equal(s.history[0].steps, undefined);
  const h = await engine.call('history.open', { id: s.history[0].id });
  assert.equal(h.steps.length, 7);
});

test('a "Send" target asks first; No skips it, Yes does it', async () => {
  const brain = calcBrain({ sequence: ['1', 'x'], answer: '1', extra: {} });
  let asked = 0;
  brain.step = async (body) => {
    const send = body.screen.elements.find((e) => e.name === 'Send');
    brain.calls.push(body);
    if (body.screen.elements.find((e) => e.name === 'Result').value === 'Sent') return { say: 'Finished.', action: { type: 'done' }, taskId: 'T' };
    asked++;
    return { say: 'I press Send.', action: { type: 'click', target: send.id }, confirm: true, reason: 'This sends it.', taskId: 'T' };
  };
  const { engine, until, last, desk } = setup({ brain });
  await engine.call('task.start', { text: 'Open Calculator and press send', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.match(last().question.text, /Send/);
  assert.match(last().question.text, /This sends it\. Is that OK\?/);
  assert.equal(desk.s.sent, 0);
  await engine.call('task.answer', { yes: false });
  await until(() => last()?.status === 'asking' && last().steps.length >= 3);
  assert.equal(last().steps[1].status, 'skipped');
  assert.equal(desk.s.sent, 0);
  await engine.call('task.answer', { yes: true });
  await until(() => desk.s.sent === 1);
  await until(() => ['done', 'error'].includes(last()?.status));
  assert.equal(desk.s.sent, 1);
  assert.ok(asked >= 2);
});

test('Stop ends the task within 200 ms, even while the brain is thinking, and lets go of keys and buttons', async () => {
  const { engine, until, last, desk } = setup({ brain: calcBrain({ delayMs: 5000 }) });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'thinking');
  const t0 = Date.now();
  await engine.call('task.stop');
  await until(() => last()?.status === 'stopped', 200);
  assert.ok(Date.now() - t0 < 200, `stopped in ${Date.now() - t0} ms`);
  assert.ok(desk.log.some((a) => a.type === 'release_all'));
  assert.ok(last().endedAt);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(last().status, 'stopped');
});

test('Do one step waits for OK before each action; Skip skips', async () => {
  const { engine, until, last, desk } = setup();
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'step' });
  await until(() => last()?.status === 'waiting');
  assert.equal(desk.log.filter((a) => a.type === 'launch').length, 0, 'not opened before OK');
  await engine.call('task.ok');
  await until(() => last()?.status === 'waiting' && last().steps.length === 2);
  assert.equal(desk.log.filter((a) => a.type === 'click').length, 0, 'no click before OK');
  await engine.call('task.ok');
  await until(() => desk.log.filter((a) => a.type === 'click').length === 1);
  await engine.call('task.stop');
});

test('Show me never acts: it points, and the person does the step', async () => {
  const { engine, until, last, desk, ringMsgs } = setup();
  desk.s.open.calc = true;
  await engine.call('task.start', { text: 'Work out 12 times 7 in the calculator', mode: 'show' });
  await until(() => last()?.status === 'waiting' && last().steps.some((s) => s.kind === 'click'));
  assert.ok(ringMsgs.some(([e]) => e === 'ring'));
  // the person presses 1 themselves: Sabi sees the change and moves on
  await desk.reader.act('a9', 'press');
  await until(() => last().steps.filter((s) => s.kind === 'click').length >= 2);
  await engine.call('task.did');
  await until(() => last().steps.filter((s) => s.kind === 'click').length >= 3);
  await engine.call('task.stop');
  assert.equal(desk.log.filter((a) => ['click', 'type', 'key', 'launch'].includes(a.type)).length, 0);
});

test('nothing changed, in Do it for me: Sabi never repeats the same click, tells the planner, then stops and says why (B5)', async () => {
  const brain = calcBrain();
  brain.step = async (body) => { brain.calls.push(body); const el = body.screen.elements.find((e) => e.name === 'Result'); return { say: 'I press the display.', action: { type: 'click', target: el.id }, taskId: 'T' }; };
  const { engine, until, last, desk } = setup({ brain, settings: { speed: 'fast' } });
  await engine.call('task.start', { text: 'Open Calculator and press the display', mode: 'auto' });
  await until(() => ['done', 'error', 'stopped'].includes(last()?.status), 8000);
  assert.equal(last().status, 'error');
  assert.match(last().error, /nothing changed/);
  assert.ok(!last().steps.some((s) => s.kind === 'ask'), 'the person was not asked what to do');
  assert.ok(brain.calls.slice(1).every((b) => b.history.some((h) => /changed nothing/.test(h.result))));
  assert.equal(desk.log.filter((a) => a.type === 'click').length, 1);
});

test('nothing changed, in Do one step: the planner is told, then the person is asked', async () => {
  const brain = calcBrain();
  brain.step = async (body) => { brain.calls.push(body); const el = body.screen.elements.find((e) => e.name === 'Result'); return { say: 'I press the display.', action: { type: 'click', target: el.id }, taskId: 'T' }; };
  const { engine, until, last, desk } = setup({ brain, settings: { speed: 'fast' } });
  desk.s.open.calc = true;
  await engine.call('task.start', { text: 'press the display in the calculator', mode: 'step' });
  for (let i = 0; i < 40 && last()?.status !== 'asking'; i++) { await until(() => ['waiting', 'asking'].includes(last()?.status), 4000); if (last().status === 'waiting') await engine.call('task.ok'); await new Promise((r) => setTimeout(r, 30)); }
  await until(() => last()?.status === 'asking', 8000);
  assert.equal(last().question.kind, 'text');
  assert.match(last().question.text, /nothing changed/);
  // the planner was told, in so many words, before the person was asked
  assert.ok(brain.calls.slice(1).every((b) => b.history.some((h) => /changed nothing/.test(h.result))));
  assert.equal(brain.calls.length, 4, 'first try + the step after it + two re-asks');
  // the display was clicked once, never twice in a row
  assert.equal(desk.log.filter((a) => a.type === 'click').length, 1);
  await engine.call('task.answer', { yes: false });
  await until(() => ['stopped', 'done', 'error'].includes(last()?.status));
  assert.equal(last().status, 'stopped');
});

test('without control yet, Do it for me asks once and starts the session on Yes', async () => {
  const { engine, until, last, desk } = setup({ perms: 'needed' });
  await engine.init();
  assert.equal((await engine.call('state')).perms.control, 'needed');
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.match(last().question.text, /mouse and keyboard/);
  await engine.call('task.answer', { yes: true });
  await until(() => last()?.status === 'done');
  assert.ok(desk.log.some((a) => a.type === 'session'));
  assert.equal((await engine.call('state')).perms.control, 'ok');
});

test('realInput "ask" asks once per task before the first real click', async () => {
  const { engine, until, last } = setup({ settings: { realInput: 'ask' } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.match(last().question.text, /This needs the real mouse and keyboard\. May I use them for this task\?/);
  await engine.call('task.answer', { yes: true });
  await until(() => last()?.status === 'done');
});

test('realInput "no": presses through the accessibility actions, never the pointer', async () => {
  const { engine, until, last, desk } = setup({ settings: { realInput: 'no' } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'done');
  assert.equal(desk.log.filter((a) => a.type === 'click').length, 0);
  assert.equal(desk.s.display, '84');
});

test('apps that only give places inside the window: the GNOME add-on frame puts the click on the key', async () => {
  const { engine, until, last, desk } = setup({ coords: 'window', engineOpts: { windowFrame: () => ({ x: 400, y: 80, w: 360, h: 520 }) } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'done');
  const one = desk.elements().find((e) => e.name === '1');
  const click = desk.log.find((a) => a.type === 'click');
  assert.deepEqual([click.x, click.y], [one.x + one.w / 2, one.y + one.h / 2]);
});

test('a mode change during a task applies at once', async () => {
  const { engine, until, last, desk } = setup();
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'step' });
  await until(() => last()?.status === 'waiting');
  await engine.call('settings.set', { mode: 'auto' });
  await until(() => last()?.status === 'done');
  assert.equal(last().mode, 'auto');
  assert.equal(desk.s.display, '84');
});

test('history keeps no typed text and can start a task again', async () => {
  const brain = calcBrain();
  let n = 0;
  brain.step = async () => (++n === 1 ? { say: 'I type 12×7 into the calculator.', action: { type: 'type', text: '12×7' }, taskId: 'T' } : { say: 'Done.', action: { type: 'done' }, taskId: 'T' });
  const { engine, until, last } = setup({ brain });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'done');
  const s = await engine.call('state');
  const h = await engine.call('history.open', { id: s.history[0].id });
  assert.ok(!JSON.stringify(h).includes('12×7 into'), JSON.stringify(h));
  const again = await engine.call('history.again', { id: s.history[0].id });
  assert.ok(again.id);
  await engine.call('task.stop');
  await engine.call('history.clear');
  assert.equal((await engine.call('state')).history.length, 0);
});

test('unknown calls are refused in plain words', async () => {
  const { engine } = setup();
  await assert.rejects(engine.call('nope'), /does not know/);
  await assert.rejects(engine.call('task.start', { text: '  ' }), /say what/);
});

test('keys and typing with no place never go to Sabi\'s own window', async () => {
  let focused = true, unfocused = 0;
  const brain = calcBrain();
  let n = 0;
  brain.step = async () => (++n === 1 ? { say: 'I type 12*7.', action: { type: 'type', text: '12*7' }, taskId: 'T' } : { say: 'Done.', action: { type: 'done' }, taskId: 'T' });
  // (the calculator's display has the cursor: T8 types without a name only into a box that has it)
  const { engine, until, last, desk } = setup({ brain, displayFocused: true, engineOpts: { selfFocused: () => focused, unfocusSelf: () => { unfocused++; focused = false; } } });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(() => last()?.status === 'done');
  assert.equal(unfocused, 1);
  assert.equal(desk.log.filter((a) => a.type === 'type').length, 1);
  // B5: when Sabi cannot let go of the keyboard, nothing is typed, the step says so honestly, the person is not
  // asked to type it, and the planner hears why
  focused = true; n = 0;
  const seen = [];
  const b2 = { ...brain, step: async (body) => { seen.push(body); return brain.step(body); } };
  const { engine: e2, until: u2, last: l2, desk: d2 } = setup({ brain: b2, displayFocused: true, engineOpts: { selfFocused: () => true, unfocusSelf: () => {} } });
  await e2.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await u2(() => ['done', 'error', 'stopped'].includes(l2()?.status));
  assert.equal(d2.log.filter((a) => a.type === 'type').length, 0);
  const typed = l2().steps.find((s) => s.kind === 'type');
  assert.equal(typed.status, 'failed');
  assert.match(typed.say, /Not done: Sabi's own window had the keyboard/);
  assert.ok(!l2().steps.some((s) => /yourself/.test(s.say)));
  assert.match(seen[1].history.at(-1).result, /NOT done: .*keyboard.*Do not ask the person/);
});
