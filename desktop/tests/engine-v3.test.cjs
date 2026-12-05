// The owner's five tasks of 3 Dec 2026 (afternoon), as engine tests against a fake desktop (no real screen, no
// real input): opening an app that is already open or not readable (B1), web addresses (B2), plain questions
// (B3), memory between tasks (B4), never asking the person to do Sabi's work (B5), certain steps in a batch (B8).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createEngine, isDateTimeBox } = require('../lib/engine.cjs');
const { fakeDesktop, calcBrain, memSettings, memHistory, CALC_APP } = require('./fakes.cjs');
const { addressIn, looksLikeQuestion, isSystemWindow, isBrowserApp, matchApp } = require('../lib/apps.cjs');

const ZEN = { id: 'app.zen_browser.zen.desktop', name: 'Zen Browser', exec: 'flatpak', generic: 'Web Browser', keywords: ['Internet', 'WWW', 'Browser'], wm: 'zen' };
const FIREFOX = { id: 'firefox.desktop', name: 'Firefox Web Browser', exec: 'firefox', generic: 'Web Browser', keywords: [], wm: 'firefox' };

/** A desktop with browsers. `zen`: 'closed' | 'readable' (on the accessibility bus) | 'hidden' (runs, not readable). */
function browserDesktop({ zen = 'closed', firefox = 'closed', shell = false } = {}) {
  const st = { zen, firefox, windows: [], log: [], pages: {} };
  const win = (app, n, title, active = false) => ({ window: `${app === 'Zen' ? 8843 : 31233}:${n}`, app, pid: app === 'Zen' ? 8843 : 31233, title, active });
  if (zen === 'readable') st.windows.push(win('Zen', 0, 'Zen Browser', false));
  if (firefox === 'readable') st.windows.push(win('Firefox', 0, 'Mozilla Firefox', false));
  if (shell) st.windows.push({ window: '4131:0', app: 'gnome-shell', pid: 4131, title: 'Main stage', active: true });
  const reader = {
    list: async () => ({ ok: true, windows: st.windows.map((w) => ({ ...w })) }),
    async snapshot(id) {
      const w = st.windows.find((x) => x.window === id);
      if (!w) return { ok: false, error: 'no window' };
      if (w.app === 'gnome-shell') return { ok: true, ...w, coords: 'window', popup: false, frame: [0, 0, 1280, 720], elements: [{ id: 'a0', role: 'button', name: 'Activities', x: 0, y: 0, w: 90, h: 32, actions: ['press'] }] };
      const url = st.pages[id];
      return { ok: true, ...w, coords: 'window', popup: false, frame: [0, 0, 1280, 688], ...(url ? { url } : {}), elements: [
        { id: 'a0', role: 'textbox', name: 'Search or enter address', x: 200, y: 8, w: 800, h: 32, value: url || '' },
        { id: 'a1', role: 'button', name: 'Reload', x: 160, y: 8, w: 32, h: 32, actions: ['press'] },
      ] };
    },
    async act() { return { ok: true }; },
  };
  const control = {
    events: new EventEmitter(), info: { monitor: { w: 1280, h: 720 }, status: 'ok' }, log: st.log,
    ping: async () => ({ ok: true, dry: true, path: 'dry' }),
    apps: async () => ({ ok: true, apps: [CALC_APP, ZEN, FIREFOX] }),
    async running(id) { st.log.push({ type: 'running', id }); const on = id === ZEN.id ? st.zen !== 'closed' : id === FIREFOX.id ? st.firefox !== 'closed' : false; return { ok: true, running: on, pids: on ? [8828] : [] }; },
    async launch(id, opts = {}) {
      st.log.push({ type: 'launch', id, ...opts });
      const name = id === ZEN.id ? 'Zen' : id === FIREFOX.id ? 'Firefox' : null;
      const key = id === ZEN.id ? 'zen' : 'firefox';
      if (!name) return { ok: true };
      if (st[key] === 'hidden') return { ok: true, pid: 5, exited: true, code: 0 };   // remote to the running copy
      setTimeout(() => {
        st[key] = 'readable';
        for (const w of st.windows) w.active = false;
        const n = st.windows.filter((w) => w.app === name).length;
        const w = win(name, n, opts.uri ? 'oladapo.dev' : name, true);
        st.windows.push(w);
        if (opts.uri) st.pages[w.window] = new URL(opts.uri).origin;
      }, 20);
      return { ok: true, pid: 77, exited: false };
    },
    defaultBrowser: async () => ({ ok: true, app: FIREFOX.id, name: FIREFOX.name }),
    x11Windows: async () => ({ ok: true, windows: [] }),
    async openUri(uri) { st.log.push({ type: 'open_uri', uri }); return { ok: true }; },
    async startSession() { return { ok: true, status: 'ok', path: 'dry', dry: true }; },
    async shot() { st.log.push({ type: 'shot' }); return { ok: true, jpeg: 'QUJD', w: 1280, h: 720, monitor: { w: 1280, h: 720 }, sig: [] }; },
    async click(x, y) { st.log.push({ type: 'click', x, y }); return { ok: true, dry: true }; },
    async type(text) { st.log.push({ type: 'type', chars: text.length }); return { ok: true }; },
    async key(key) { st.log.push({ type: 'key', key }); return { ok: true }; },
    async scroll() { return { ok: true }; },
    async releaseAll() { return { ok: true }; },
  };
  return { st, reader, control };
}

function setup({ desk, brain, settings = {}, opts = {} }) {
  const events = [];
  const history = memHistory();
  const engine = createEngine({
    platform: 'linux', settings: memSettings({ realInput: 'yes', ...settings }), history, control: desk.control, reader: desk.reader, brain,
    ring: { send() {}, show() {}, hide() {}, canShow: () => true }, emit: (ev, data) => events.push([ev, data]),
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 }, workArea: { x: 0, y: 32, width: 1280, height: 688 }, scaleFactor: 1 }),
    ...opts,
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';
  const last = () => events.filter(([e]) => e === 'task').map(([, t]) => t).at(-1);
  const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out waiting'); };
  const ended = () => ['done', 'stopped', 'error'].includes(last()?.status);
  return { engine, events, last, until, ended, history };
}
/** A planner that answers from a list of functions, one per call (the last one repeats). */
function scripted(...fns) {
  const calls = [];
  return { calls, async step(body) { calls.push(body); const f = fns[Math.min(calls.length - 1, fns.length - 1)]; return { taskId: 'T', ...f(body) }; }, async locate() { return { box: null }; } };
}
const done = (say = 'Done.') => () => ({ say, action: { type: 'done' } });

// ------------------------------------------------------------------ pure helpers
test('addresses, questions, browsers, system windows (pure)', () => {
  assert.equal(addressIn('open zen broser and go to oladapo.dev'), 'https://oladapo.dev/');
  assert.equal(addressIn('visit https://example.com/a?b=1.'), 'https://example.com/a?b=1');
  assert.equal(addressIn('open report.pdf and notes.txt'), null);
  assert.equal(matchApp('open zen broser and go to oladapo.dev', [ZEN, FIREFOX, CALC_APP])?.app.name, 'Zen Browser', 'a small typing slip still finds Zen');
  assert.equal(matchApp('open calculater', [ZEN, CALC_APP])?.app.name, 'Calculator');
  assert.ok(looksLikeQuestion('what are the apps i have on my sysytem huh'));
  assert.ok(looksLikeQuestion('How do I make a folder?'));
  assert.ok(!looksLikeQuestion('open firefox and do it then'));
  assert.ok(!looksLikeQuestion('Open Calculator and work out 12 times 7'));
  assert.ok(isBrowserApp(ZEN) && isBrowserApp(FIREFOX) && !isBrowserApp(CALC_APP));
  assert.ok(isSystemWindow({ app: 'gnome-shell' }) && isSystemWindow({ app: 'xdg-desktop-portal-gnome' }) && !isSystemWindow({ app: 'Zen' }));
  assert.ok(isDateTimeBox({ role: 'textbox', name: 'Start date', value: '' }));
  assert.ok(isDateTimeBox({ role: 'spinbutton', name: '', value: '15:00' }));
  assert.ok(!isDateTimeBox({ role: 'textbox', name: 'Title', value: 'Test' }));
});

// ------------------------------------------------------------------ B1
test('B1: an app that is already open and readable is used as it is: no second launch, no 10 s wait', async () => {
  const desk = browserDesktop({ zen: 'readable' });
  const brain = scripted(done('Zen Browser is open.'));
  const { engine, last, until, ended } = setup({ desk, brain });
  const t0 = Date.now();
  await engine.call('task.start', { text: 'zen browser is alredy open cna you chkec it', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.equal(desk.st.log.filter((a) => a.type === 'launch').length, 0);
});

test('B1: an app that runs but is not on the accessibility bus is open, not an error; the planner is told why no picture', async () => {
  const desk = browserDesktop({ zen: 'hidden' });
  const brain = scripted(done());
  const { engine, last, until, ended } = setup({ desk, brain });
  const t0 = Date.now();
  await engine.call('task.start', { text: 'open Zen Browser', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  assert.equal(desk.st.log.filter((a) => a.type === 'launch').length, 0, 'no second copy started');
  const open = last().steps.find((s) => s.kind === 'open');
  assert.equal(open.status, 'done');
  assert.match(open.say, /does not let Sabi read it/);
  assert.match(brain.calls[0].cannotSee, /cannot be sure where its window is/);
  assert.equal(desk.st.log.filter((a) => a.type === 'shot').length, 0, 'no picture of an unknown window');
});

test('B1: a fresh launch that shows no readable window but runs is open (judged by the process list)', async () => {
  const desk = browserDesktop();
  desk.control.launch = async (id) => { desk.st.log.push({ type: 'launch', id }); desk.st.zen = 'hidden'; return { ok: true, pid: 9, exited: false }; };
  let clock = 0;
  const brain = scripted(done());
  const { engine, last, until, ended } = setup({ desk, brain, opts: { now: () => clock, sleep: async (ms) => { clock += ms; await new Promise((r) => setImmediate(r)); } } });
  await engine.call('task.start', { text: 'open Zen Browser', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.equal(last().steps[0].status, 'done');
  assert.match(last().steps[0].say, /does not let Sabi read it/);
});

// ------------------------------------------------------------------ B2
test('B2: "go to oladapo.dev in Zen" is one step, whether Zen is closed or open', async () => {
  for (const zen of ['closed', 'readable', 'hidden']) {
    const desk = browserDesktop({ zen });
    const brain = scripted((b) => ({ say: b.screen.url === 'https://oladapo.dev' || zen === 'hidden' ? 'The page is open.' : 'Not yet.', action: { type: 'done' } }));
    const { engine, last, until, ended } = setup({ desk, brain, settings: { realInput: 'ask' } });
    await engine.call('task.start', { text: 'open zen broser and go to oladapo.dev', mode: 'auto' });
    await until(ended);
    const t = last();
    assert.equal(t.status, 'done', `${zen}: ${t.error}`);
    const launches = desk.st.log.filter((a) => a.type === 'launch');
    assert.equal(launches.length, 1, zen);
    assert.equal(launches[0].id, ZEN.id);
    assert.equal(launches[0].uri, 'https://oladapo.dev/');
    assert.equal(!!launches[0].newWindow, zen !== 'closed', `${zen}: a running browser gets a new window for the page`);
    assert.deepEqual(t.steps.map((s) => `${s.kind}:${s.status}`), ['open:done', 'done:done'], zen);
    assert.equal(t.steps[0].target, 'oladapo.dev');
    assert.ok(!t.steps.some((s) => s.kind === 'ask') && !t.question, `${zen}: no question for an address the person named`);
    assert.equal(brain.calls.length, 1, `${zen}: one planner call, to check the page`);
    if (zen !== 'hidden') assert.equal(brain.calls[0].screen.url, 'https://oladapo.dev');
  }
});

test('B2: the planner can open an address in a named browser, or the usual browser', async () => {
  const desk = browserDesktop({ firefox: 'readable' });
  const brain = scripted(() => ({ say: 'I open oladapo.dev in Firefox.', action: { type: 'open', url: 'https://oladapo.dev/', app: 'Firefox Web Browser' } }), done());
  const { engine, last, until, ended } = setup({ desk, brain });
  await engine.call('task.start', { text: 'show my site in the fox thing', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.deepEqual(desk.st.log.filter((a) => a.type === 'launch').map((a) => [a.id, a.uri, !!a.newWindow]), [[FIREFOX.id, 'https://oladapo.dev/', true]]);
  // no browser named: the usual one (through its own desktop entry)
  const d2 = browserDesktop();
  const b2 = scripted(() => ({ say: 'I open it.', action: { type: 'open', url: 'https://example.org/' } }), done());
  const s2 = setup({ desk: d2, brain: b2 });
  await s2.engine.call('task.start', { text: 'show me example dot org', mode: 'auto' });
  await s2.until(s2.ended);
  assert.equal(s2.last().status, 'done', s2.last().error);
  assert.deepEqual(d2.st.log.filter((a) => a.type === 'launch').map((a) => [a.id, a.uri]), [[FIREFOX.id, 'https://example.org/']]);
});

// ------------------------------------------------------------------ B3
test('B3: "what apps do I have" is answered in words; nothing on the computer is touched', async () => {
  const desk = browserDesktop({ zen: 'readable', shell: true });
  const brain = scripted((b) => ({ say: 'Here are your apps.', action: { type: 'answer', text: `You have ${b.apps.length} apps:\n${b.apps.join('\n')}\nOpen now: ${b.running.join(', ')}` } }));
  const { engine, last, until, ended, history } = setup({ desk, brain, opts: {} });
  engine.focusChanged({ window: '4131:0', app: 'gnome-shell', pid: 4131, title: 'Main stage' });
  await engine.call('task.start', { text: 'what are the apps i have on my sysytem huh', mode: 'auto' });
  await until(ended);
  const t = last();
  assert.equal(t.status, 'done', t.error);
  assert.match(t.answer, /You have 3 apps:\nCalculator\nZen Browser\nFirefox Web Browser/);
  assert.match(t.answer, /Open now: Zen Browser/);
  assert.ok(!/gnome-shell/.test(t.answer), 'the system shell is not an app that is open');
  assert.deepEqual(t.steps.map((s) => s.kind), ['done']);
  assert.equal(desk.st.log.filter((a) => ['launch', 'click', 'type', 'key', 'shot'].includes(a.type)).length, 0);
  assert.equal(history.list()[0].answer, t.answer, 'the answer is kept in history');
  assert.ok(brain.calls[0].today);
});

test('B3: a step that would press the system\'s own bar is refused and the planner is told', async () => {
  const desk = browserDesktop({ shell: true });
  desk.st.windows[0].active = true;
  const brain = scripted(
    () => ({ say: 'I open Activities.', action: { type: 'click', target: 'a0' } }),
    () => ({ say: 'You have Calculator, Zen and Firefox.', action: { type: 'answer', text: 'Calculator, Zen Browser, Firefox' } }),
  );
  const { engine, last, until, ended } = setup({ desk, brain });
  engine.focusChanged({ window: '4131:0', app: 'gnome-shell', pid: 4131, title: 'Main stage' });
  await engine.call('task.start', { text: 'show the list of programs', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.equal(desk.st.log.filter((a) => ['click', 'key', 'type'].includes(a.type)).length, 0);
  assert.match(brain.calls[1].history.at(-1).result, /refused/);
});

// ------------------------------------------------------------------ B4
test('B4: the planner hears the last tasks of this session: "the same in Firefox" opens the same address', async () => {
  const desk = browserDesktop();
  const brain = scripted(
    done('The page is open.'),
    (b) => {
      const prev = b.recent.at(-1);
      return { say: 'I open the same page in Firefox.', action: { type: 'open', url: `${prev.url}/`, app: 'Firefox Web Browser' } };
    },
    done('Done.'),
  );
  const { engine, last, until, ended } = setup({ desk, brain });
  await engine.call('task.start', { text: 'open zen broser and go to oladapo.dev', mode: 'auto' });
  await until(ended);
  await engine.call('task.start', { text: 'open firefox and od i then', mode: 'auto' });
  await until(() => ended() && last().text.startsWith('open firefox'));
  assert.equal(last().status, 'done', last().error);
  const second = brain.calls[1];
  assert.deepEqual(second.recent, [{ text: 'open zen broser and go to oladapo.dev', app: 'Zen Browser', result: 'done', url: 'https://oladapo.dev', answer: '' }]);
  assert.equal(desk.st.log.filter((a) => a.type === 'launch').at(-1).uri, 'https://oladapo.dev/');
  assert.equal(desk.st.log.filter((a) => a.type === 'launch').at(-1).id, FIREFOX.id);
  assert.ok(!last().steps.some((s) => s.kind === 'ask'), 'it did not ask for the address again');
});

test('B4: memory is short (5 tasks) and only from this run', async () => {
  const desk = fakeDesktop();
  const brain = scripted(done());
  const { engine, until, last } = setup({ desk, brain });
  for (let i = 0; i < 7; i++) {
    await engine.call('task.start', { text: `task number ${i}`, mode: 'auto' });
    await until(() => ['done', 'error'].includes(last()?.status) && last().text === `task number ${i}`);
  }
  assert.deepEqual(brain.calls.at(-1).recent.map((h) => h.text), ['task number 1', 'task number 2', 'task number 3', 'task number 4', 'task number 5']);
});

// ------------------------------------------------------------------ B5
test('B5: realInput "ask" asks ONCE per task, in plain yes/no words, then uses the keys for the rest', async () => {
  const desk = fakeDesktop();
  let n = 0;
  const keys = ['Enter', 'Tab', 'Space'];
  const brain = { calls: [], async step(body) { this.calls.push(body); n++; return n <= 3 ? { say: `I press ${keys[n - 1]}.`, action: { type: 'key', key: keys[n - 1] }, taskId: 'T' } : { say: 'Done.', action: { type: 'done' }, taskId: 'T' }; }, async locate() { return { box: null }; } };
  // a key changes nothing on the fake calculator: let Enter "work" by changing the display
  const key = desk.control.key; desk.control.key = async (k) => { desk.s.display += '1'; return key(k); };
  const { engine, last, until, ended } = setup({ desk, brain, settings: { realInput: 'ask' } });
  desk.s.open.calc = true;
  await engine.call('task.start', { text: 'press three keys in the calculator', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.equal(last().question.kind, 'yesno');
  assert.match(last().question.text, /^This needs the real mouse and keyboard\. May I use them for this task\?/);
  await engine.call('task.answer', { yes: true });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.deepEqual(desk.log.filter((a) => a.type === 'key').map((a) => a.key), keys);
  assert.equal(last().steps.filter((s) => s.kind === 'ask').length, 0);
});

test('B5: a question only once per task; a second need gets a default or a plain end, never a second question', async () => {
  const desk = browserDesktop();
  const brain = scripted(
    () => ({ say: 'Which address should I open?', action: { type: 'ask' } }),
    () => ({ say: 'Which website do you mean?', action: { type: 'ask' } }),
    () => ({ say: 'Which website do you mean?', action: { type: 'ask' } }),
  );
  const { engine, last, until, ended } = setup({ desk, brain });
  await engine.call('task.start', { text: 'open a site', mode: 'auto' });
  await until(() => last()?.status === 'asking');
  assert.equal(last().question.kind, 'text');
  await engine.call('task.answer', { yes: true, text: 'the usual one' });
  await until(ended);
  const t = last();
  assert.equal(t.status, 'error');
  assert.match(t.error, /^Sabi stopped because it needs more from you/);
  assert.equal(t.steps.filter((s) => s.kind === 'ask').length, 1, 'asked once');
  assert.match(brain.calls[2].history.at(-1).result, /asked the person once.*Do not ask again/);
});

test('B5: the planner may not hand Sabi\'s work to the person ("please click ... yourself"): asked again, then a plain end', async () => {
  const desk = browserDesktop({ firefox: 'readable' });
  const brain = scripted(
    () => ({ say: 'Please click on the Firefox window so it comes to the front, then tell me it is ready.', action: { type: 'ask' } }),
    () => ({ say: 'The page is loading.', action: { type: 'wait' } }),
    done('Done.'),
  );
  const { engine, last, until, ended } = setup({ desk, brain });
  await engine.call('task.start', { text: 'open firefox', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.ok(!last().steps.some((s) => s.kind === 'ask'), 'the person was not asked to click');
  assert.match(brain.calls[1].history.at(-1).result, /never ask the person to click/);
  // a planner that insists: Sabi ends plainly instead of asking
  const b2 = scripted(() => ({ say: 'Please click the address bar and type it yourself.', action: { type: 'ask' } }));
  const s2 = setup({ desk: browserDesktop({ firefox: 'readable' }), brain: b2 });
  await s2.engine.call('task.start', { text: 'open firefox', mode: 'auto' });
  await s2.until(s2.ended);
  assert.equal(s2.last().status, 'error');
  assert.ok(!s2.last().steps.some((s) => s.kind === 'ask'));
});

test('B5: keys are sent only when the app has the keyboard; otherwise the step says so (not "done")', async () => {
  const desk = browserDesktop({ firefox: 'readable' });
  desk.st.windows[0].active = false;
  const brain = scripted(() => ({ say: 'I go to the address bar.', action: { type: 'key', key: 'Ctrl+L' } }), done());
  const { engine, last, until, ended } = setup({ desk, brain });
  engine.focusChanged(desk.st.windows[0]);
  await engine.call('task.start', { text: 'put the cursor in the address bar', mode: 'auto' });
  await until(ended);
  const k = last().steps.find((s) => s.kind === 'key');
  assert.equal(k.status, 'failed');
  assert.match(k.say, /Not done: Firefox did not have the keyboard, so the keys were not sent/);
  assert.equal(desk.st.log.filter((a) => a.type === 'key').length, 0);
  assert.match(brain.calls[1].history.at(-1).result, /^NOT done/);
});

// ------------------------------------------------------------------ B8
test('B8: certain steps sent in one batch run without asking the planner again, each checked in a fresh list', async () => {
  const desk = fakeDesktop();
  const calls = [];
  const brain = {
    calls,
    async step(body) {
      calls.push(body);
      const id = (n) => body.screen.elements.find((e) => e.name === n).id;
      if (body.screen.elements.find((e) => e.name === 'Result').value === '84') return { say: 'The answer is 84.', action: { type: 'done' }, taskId: 'T' };
      return { say: 'I enter 12 × 7 =.', action: { type: 'click', target: id('1') }, then: ['2', '×', '7', '='].map((n) => ({ action: { type: 'click', target: id(n) } })), taskId: 'T' };
    },
    async locate() { return { box: null }; },
  };
  const { engine, last, until, ended } = setup({ desk, brain });
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.equal(desk.s.display, '84');
  assert.equal(calls.length, 2, 'one planner call for the five keys, one to see the answer');
  assert.deepEqual(last().steps.filter((s) => s.kind === 'click').map((s) => s.target), ['1', '2', '×', '7', '=']);
});

test('B8: a batch stops as soon as its thing is not the same any more; the planner is asked', async () => {
  const desk = fakeDesktop();
  const calls = [];
  const brain = {
    calls,
    async step(body) {
      calls.push(body);
      const id = (n) => body.screen.elements.find((e) => e.name === n)?.id;
      if (calls.length === 1) return { say: 'I press 1.', action: { type: 'click', target: id('1') }, then: [{ action: { type: 'click', target: id('2') } }], taskId: 'T' };
      return { say: 'Done.', action: { type: 'done' }, taskId: 'T' };
    },
    async locate() { return { box: null }; },
  };
  // after the first press the "2" key is renamed: the queued step must not press whatever now has that id
  const press = desk.control.click;
  const { engine, last, until, ended } = setup({ desk, brain, settings: { realInput: 'no' } });
  const reader = desk.reader.snapshot;
  desk.reader.snapshot = async (...a) => { const s = await reader(...a); if (s.ok && desk.s.display === '1') s.elements = s.elements.map((e) => (e.name === '2' ? { ...e, name: 'two' } : e)); return s; };
  await engine.call('task.start', { text: 'Open Calculator and press 1 then 2', mode: 'auto' });
  await until(ended);
  assert.equal(desk.s.display, '1');
  assert.equal(calls.length, 2);
  void press;
});

test('B1: a slow app that shows its window after Sabi stopped waiting is read as soon as it does', async () => {
  const desk = browserDesktop();
  let clock = 0;
  desk.control.launch = async (id) => { desk.st.log.push({ type: 'launch', id }); desk.st.firefox = 'hidden'; return { ok: true, pid: 9, exited: false }; };
  const brain = scripted(
    () => { // the window appears while the planner thinks
      desk.st.firefox = 'readable';
      desk.st.windows.push({ window: '31233:0', app: 'Firefox', pid: 31233, title: 'Mozilla Firefox', active: true });
      return { say: 'It is still starting.', action: { type: 'wait' } };
    },
    (b) => ({ say: b.screen.elements.length ? 'Firefox is open.' : 'Nothing yet.', action: { type: 'done' } }),
  );
  const { engine, last, until, ended } = setup({ desk, brain, opts: { now: () => clock, sleep: async (ms) => { clock += ms; await new Promise((r) => setImmediate(r)); } } });
  await engine.call('task.start', { text: 'open firefox', mode: 'auto' });
  await until(ended);
  assert.equal(last().status, 'done', last().error);
  assert.equal(brain.calls[0].screen.elements.length, 0);
  assert.ok(brain.calls[1].screen.elements.length > 0, 'the second look reads the window that appeared');
  assert.equal(last().steps.at(-1).say, 'Firefox is open.');
});

test('B7: a date or time box gets its value committed: real keys type over it and press Tab; quiet typing leaves the box', async () => {
  const make = () => {
    const st = { acts: [], log: [] };
    const els = [
      { id: 'a0', role: 'textbox', name: 'Title', x: 10, y: 10, w: 200, h: 30, value: '' },
      { id: 'a1', role: 'textbox', name: 'Start time', x: 10, y: 50, w: 100, h: 30, value: '10:00', focused: true },
      { id: 'a2', role: 'textbox', name: 'End time', x: 120, y: 50, w: 100, h: 30, value: '11:00' },
    ];
    const win = { window: '5:0', app: 'gnome-calendar', pid: 5, title: 'New Event', active: true };
    const reader = {
      list: async () => ({ ok: true, windows: [win] }),
      snapshot: async () => ({ ok: true, ...win, coords: 'screen', popup: false, frame: [0, 0, 400, 300], elements: els.map((e) => ({ ...e })) }),
      async act(id, action, text) { st.acts.push([id, action, text]); if (action === 'set_text') els.find((e) => e.id === id).value = text; return { ok: true }; },
    };
    const control = {
      events: new EventEmitter(), info: { monitor: { w: 1280, h: 720 } },
      ping: async () => ({ ok: true }), apps: async () => ({ ok: true, apps: [] }),
      async click(x, y) { st.log.push(['click', x, y]); return { ok: true }; },
      async type(t) { st.log.push(['type', t.length]); els[1].value = t; return { ok: true }; },
      async key(k) { st.log.push(['key', k]); return { ok: true }; },
      async releaseAll() { return { ok: true }; },
    };
    return { st, reader, control, win };
  };
  const brain = () => scripted(() => ({ say: 'I set the start time.', action: { type: 'type', target: 'a1', text: '15:00' } }), done());
  // real keys: Ctrl+A, the text, then Tab
  const a = make();
  const s1 = setup({ desk: a, brain: brain(), settings: { realInput: 'yes' } });
  s1.engine.focusChanged(a.win);
  await s1.engine.call('task.start', { text: 'set the start time to 15:00', mode: 'auto' });
  await s1.until(s1.ended);
  assert.deepEqual(a.st.log.map((x) => x[0] === 'key' ? x[1] : x[0]), ['Ctrl+A', 'type', 'Tab'], 'the box has the cursor already: no click');
  // quiet: the text through the accessibility service, then the cursor goes to the next box (the app takes it)
  const b = make();
  const s2 = setup({ desk: b, brain: brain(), settings: { realInput: 'no' } });
  s2.engine.focusChanged(b.win);
  await s2.engine.call('task.start', { text: 'set the start time to 15:00', mode: 'auto' });
  await s2.until(s2.ended);
  assert.deepEqual(b.st.acts, [['a1', 'set_text', '15:00'], ['a2', 'focus', undefined]]);
});
