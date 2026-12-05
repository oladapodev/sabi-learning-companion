// Fakes for engine tests: a tiny calculator "desktop" (accessibility list with screen positions, real hit-testing
// of clicks), a control helper that records input, a scripted brain, and in-memory settings and history.
const { EventEmitter } = require('node:events');
const { createSettings } = require('../lib/settings.cjs');
const { createHistory } = require('../lib/history.cjs');

const CALC_APP = { id: 'org.gnome.Calculator.desktop', name: 'Calculator', exec: 'gnome-calculator', keywords: ['calculation'] };
const MAIL_APP = { id: 'sabi-mail.desktop', name: 'Mail', exec: 'sabi-mail', keywords: [] };

function fakeDesktop({ coords = 'screen', maximizable = false, displayFocused = false, workArea = { x: 0, y: 32, width: 1280, height: 688 } } = {}) {
  const KEYS = ['7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', 'C', 'Send', '='];
  const s = { open: { calc: false, mail: false }, display: '', sent: 0, presses: [], focus: 'calc', max: false };
  let frame = [400, 80, 360, 520];
  const keyRect = (i) => ({ x: 412 + (i % 4) * 86, y: 200 + Math.floor(i / 4) * 64, w: 80, h: 56 });
  function press(name) {
    s.presses.push(name);
    if (name === 'Maximize') { s.max = true; frame = [workArea.x, workArea.y, workArea.width, workArea.height]; return; }
    if (name === 'Send') { s.sent++; s.display = 'Sent'; return; }
    if (name === 'C') s.display = '';
    else if (name === '=') { try { s.display = String(Function(`return (${s.display.replace(/×/g, '*').replace(/−/g, '-')})`)()); } catch { s.display = 'Error'; } }
    else s.display += name;
  }
  function elements() {
    const els = [{ id: 'a0', role: 'textbox', name: 'Result', x: 412, y: 100, w: 336, h: 80, value: s.display || '0', ...(displayFocused ? { focused: true } : {}), actions: [] }];
    // keys sit at fixed places inside the window; the window moves when it fills the work area
    KEYS.forEach((k, i) => els.push({ id: `a${i + 1}`, role: 'button', name: k, ...keyRect(i), actions: ['click'] }));
    if (maximizable && !s.max) els.push({ id: 'a99', role: 'button', name: 'Maximize', x: 700, y: 84, w: 34, h: 34, actions: ['click'] });
    return els.map((e) => ({ ...e, x: e.x - 400 + frame[0], y: e.y - 80 + frame[1] }));
  }
  const win = { window: '99:0', app: 'gnome-calculator', pid: 99, title: 'Calculator', active: true };
  const reader = {
    list: async () => ({ ok: true, windows: s.open.calc ? [win] : [] }),
    async snapshot() {
      if (!s.open.calc) return { ok: false, error: 'no window' };
      const els = elements();
      if (coords === 'window') return { ok: true, ...win, coords: 'window', popup: false, frame: [0, 0, frame[2], frame[3]], elements: els.map((e) => ({ ...e, x: e.x - frame[0], y: e.y - frame[1] })) };
      if (coords === 'none') return { ok: true, ...win, coords: 'none', popup: false, frame: [0, 0, 0, 0], elements: els.map((e) => ({ ...e, x: 0, y: 0 })) };
      return { ok: true, ...win, coords: 'screen', popup: false, frame, elements: els };
    },
    async act(id, action) { const e = elements().find((x) => x.id === id); if (!e) return { ok: false, error: 'stale' }; if (action === 'press') press(e.name); return { ok: true }; },
  };
  const log = [];
  const events = new EventEmitter();
  const control = {
    events, info: { monitor: { w: 1280, h: 720 }, status: 'needed' }, log,
    ping: async () => ({ ok: true, dry: true, path: 'dry' }),
    apps: async () => ({ ok: true, apps: [CALC_APP, MAIL_APP] }),
    async launch(id) { log.push({ type: 'launch', id }); if (id === CALC_APP.id) setTimeout(() => { s.open.calc = true; }, 30); return { ok: true }; },
    async startSession() { log.push({ type: 'session' }); return { ok: true, status: 'ok', path: 'dry', dry: true }; },
    async shot() { return { ok: true, jpeg: 'QUJD', w: 1280, h: 720, monitor: { w: 1280, h: 720 }, region: { x: 0, y: 0, w: 1280, h: 720 }, sig: new Array(256).fill(s.display.length) }; },
    async click(x, y) {
      log.push({ type: 'click', x, y });
      const e = elements().find((el) => x >= el.x && x < el.x + el.w && y >= el.y && y < el.y + el.h);
      if (e && e.role === 'button') press(e.name);
      return { ok: true, dry: true };
    },
    async type(text) { log.push({ type: 'type', chars: text.length }); s.display += text; return { ok: true }; },
    async key(key) { log.push({ type: 'key', key }); return { ok: true }; },
    async scroll(dy) { log.push({ type: 'scroll', dy }); return { ok: true }; },
    async releaseAll() { log.push({ type: 'release_all' }); return { ok: true }; },
    async openUri(uri) { log.push({ type: 'open_uri', uri }); return { ok: true }; },
  };
  return { s, reader, control, log, elements, keyRect, CALC_APP };
}

/** A brain that works the calculator out from what it sees: the next key of "12×7=", then done. */
function calcBrain({ sequence = ['1', '2', '×', '7', '='], answer = '84', extra = {}, delayMs = 5 } = {}) {
  const calls = [];
  return {
    calls,
    async step(body, signal) {
      calls.push(body);
      await new Promise((r, j) => { const t = setTimeout(r, delayMs); signal?.addEventListener('abort', () => { clearTimeout(t); j(Object.assign(new Error('aborted'), { name: 'AbortError' })); }); }).catch(() => {});
      if (signal?.aborted) return { error: 'stopped', status: 0 };
      const els = body.screen.elements;
      const disp = els.find((e) => e.name === 'Result')?.value || '0';
      if (disp === answer) return { say: `The answer is ${answer}.`, action: { type: 'done' }, taskId: 'T1' };
      const typed = disp === '0' ? '' : disp;
      const next = sequence[typed.length];
      if (extra[typed]) return { ...extra[typed], taskId: 'T1' };
      const el = els.find((e) => e.name === next);
      if (!el) return { say: 'I cannot find it.', action: { type: 'ask' }, taskId: 'T1' };
      return { say: `I press ${next}.`, action: { type: 'click', target: el.id }, taskId: 'T1' };
    },
    async locate() { return { box: null }; },
  };
}

function memSettings(patch = {}) {
  const st = createSettings(require('node:os').tmpdir() + `/sabi-test-${process.pid}-${Math.random().toString(36).slice(2)}`);
  st.set({ realInput: 'yes', speed: 'fast', ...patch });
  return st;
}
const memHistory = () => createHistory(null);

module.exports = { fakeDesktop, calcBrain, memSettings, memHistory, CALC_APP };
