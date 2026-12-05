// The task runner with a fake brain, a fake surface and a fake panel. Run: node --test desktop/tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTaskRunner } = require('../lib/task.cjs');

const screen = { title: 'Contact', url: 'http://shop.test/', w: 1000, h: 700, elements: [
  { id: 'b0', role: 'textbox', name: 'Your name', x: 10, y: 10, w: 100, h: 30 },
  { id: 'b1', role: 'button', name: 'Send', x: 10, y: 60, w: 60, h: 30 },
  { id: 'b2', role: 'password', name: 'Password', x: 10, y: 100, w: 100, h: 30 },
] };

function setup(steps, mode = 'step') {
  let settings = { mode, speed: 'fast', extraAskWords: [], allowApps: [] };
  const acts = [], states = [], points = [], sent = [];
  const brain = { async step(body) { sent.push(body); const s = steps.shift(); return s ? { taskId: 't1', step: sent.length, ...s } : { say: 'Done.', action: { type: 'done' }, taskId: 't1' }; } };
  const surface = { kind: 'browser', name: 'test', async snapshot() { return screen; }, async spotFor(el) { return { kind: 'screen', rect: el }; }, async act(a) { acts.push(a); return { ok: true }; }, async settle() {} };
  const ui = { update: (s) => states.push(s), point: (p) => points.push(p), say() {}, home() {} };
  const runner = createTaskRunner({ brain, getSettings: () => settings, setSettings: (p) => { settings = { ...settings, ...p }; }, ui, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) });
  const current = () => states.at(-1)?.task?.current;
  const until = async (pred) => { for (let i = 0; i < 400; i++) { if (pred(current())) return current(); await new Promise((r) => setTimeout(r, 2)); } throw new Error('timeout waiting; last: ' + JSON.stringify(current())); };
  return { runner, acts, states, points, sent, current, until, surface, setMode: (m) => { settings.mode = m; runner.modeChanged(); } };
}

test('Do one step: waits for OK, then acts; Send needs a yes', async () => {
  const t = setup([{ say: 'I will type Ada.', action: { type: 'type', target: 'b0', text: 'Ada' } }, { say: 'I will press Send.', action: { type: 'click', target: 'b1' }, confirm: true, reason: 'It says "send".' }]);
  const done = t.runner.start({ task: 'fill the form', surface: t.surface });
  await t.until((c) => c?.kind === 'ok');
  assert.equal(t.acts.length, 0, 'nothing happens before OK');
  t.runner.reply({ kind: 'ok' });
  const c = await t.until((c) => c?.kind === 'confirm');
  assert.match(c.question, /press "Send"/);
  assert.equal(t.acts.length, 1);
  t.runner.reply({ kind: 'yes' });
  assert.equal(await done, 'done');
  assert.deepEqual(t.acts.map((a) => a.type), ['type', 'click']);
  assert.match(t.sent[1].history[0].action, /type "Ada"/);
});

test('Do it for me still stops for a yes; "no" means it is not done', async () => {
  const t = setup([{ say: 'I will press Send.', action: { type: 'click', target: 'b1' }, confirm: true }], 'auto');
  const done = t.runner.start({ task: 'send it', surface: t.surface });
  await t.until((c) => c?.kind === 'confirm');
  t.runner.reply({ kind: 'no' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 0);
  assert.match(t.sent[1].history[0].result, /said no/);
});

test('Show me never acts; "I did it" moves on', async () => {
  const t = setup([{ say: 'Click Send. It is at the top left.', action: { type: 'click', target: 'b1' } }], 'show');
  const done = t.runner.start({ task: 'send', surface: t.surface });
  await t.until((c) => c?.kind === 'show');
  t.runner.reply({ kind: 'again' });
  await t.until((c) => c?.kind === 'show');
  assert.ok(t.points.length >= 2, 'Show me again points again');
  t.runner.reply({ kind: 'did' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 0);
});

test('changing the mode in the middle of a step', async () => {
  const t = setup([{ say: 'Click Send.', action: { type: 'click', target: 'b0' } }], 'show');
  const done = t.runner.start({ task: 'x', surface: t.surface });
  await t.until((c) => c?.kind === 'show');
  t.setMode('step');
  await t.until((c) => c?.kind === 'ok');
  t.runner.reply({ kind: 'ok' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 1);
});

test('password: the person types it; Sabi never acts on it', async () => {
  const t = setup([{ say: 'Please type your password yourself.', action: { type: 'ask', target: 'b2' }, secret: true }], 'auto');
  const done = t.runner.start({ task: 'sign in', surface: t.surface });
  const c = await t.until((c) => c?.kind === 'secret');
  assert.deepEqual(c.buttons, ['did']);
  t.runner.reply({ kind: 'did' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 0);
});

test('Stop ends the task at once, even while waiting', async () => {
  const t = setup([{ say: 'I will press Send.', action: { type: 'click', target: 'b1' } }], 'step');
  const done = t.runner.start({ task: 'x', surface: t.surface });
  await t.until((c) => c?.kind === 'ok');
  t.runner.stop('test');
  assert.equal(await done, 'stopped');
  assert.equal(t.acts.length, 0);
  assert.equal(t.current().kind, 'stopped');
});

test('desktop app not on the allowed list: asks first', async () => {
  const t = setup([{ say: 'I will press Count.', action: { type: 'click', target: 'b0' } }], 'step');
  let allowed = false;
  t.surface.canAct = () => (allowed ? true : 'ask-app');
  const done = t.runner.start({ task: 'x', surface: t.surface });
  await t.until((c) => c?.kind === 'permission');
  allowed = true; t.runner.reply({ kind: 'allow' });
  await t.until((c) => c?.kind === 'ok');
  t.runner.reply({ kind: 'ok' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 1);
});

test('the same Send again right after it worked is asked as "a second time"', async () => {
  const send = { say: 'I will press Send.', action: { type: 'click', target: 'b1' }, confirm: true };
  const t = setup([send, { ...send }], 'auto');
  const done = t.runner.start({ task: 'send it', surface: t.surface });
  await t.until((c) => c?.kind === 'confirm');
  t.runner.reply({ kind: 'yes' });
  const c = await t.until((c) => c?.kind === 'confirm' && /second time/.test(c.question));
  assert.match(c.question, /already did this/);
  t.runner.reply({ kind: 'no' });
  assert.equal(await done, 'done');
  assert.equal(t.acts.length, 1);
});

test('Show me waits for a desktop change and finishes without acting', async () => {
  const t = setup([{ say: 'Type Ada.', action: { type: 'type', target: 'b0', text: 'Ada' } }], 'show');
  t.surface.kind = 'desktop';
  t.surface.observe = async () => 'observed';
  const done = t.runner.start({ task: 'type a name', surface: t.surface });
  await t.until((c) => c?.kind === 'show');
  assert.equal(await done, 'done');
  assert.deepEqual(t.current().recap, ['Type Ada.']);
  assert.equal(t.acts.length, 0);
});

test('I am lost refreshes the step without marking it complete', async () => {
  const t = setup([{ say: 'Find the name box.', action: { type: 'click', target: 'b0' } }], 'show');
  t.surface.kind = 'desktop';
  t.surface.observe = async () => null;
  const done = t.runner.start({ task: 'find the box', surface: t.surface });
  await t.until((c) => c?.kind === 'show');
  assert.equal(t.runner.reply({ kind: 'lost' }), true);
  await done;
  assert.match(t.sent[1].history[0].result, /not confirmed/);
  assert.deepEqual(t.current().recap, []);
});
