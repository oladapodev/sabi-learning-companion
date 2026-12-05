import { describe, it, expect, beforeEach } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { cleanRequest, validateStep, applyRules, buildMessages, parseStep, placeWords, matchAskWord, askWordsFor, helperRoutes, decideStep, ASK_WORDS, MAX_STEPS, MAX_ELEMENTS, __test, parseBox, locateMessages, cleanLocate, CHORDS, batchSteps, cleanAnswer, hostsInTask, BATCH_MAX } from '../server/helper.mjs';

type El = { id: string; role: string; name: string; x: number; y: number; w: number; h: number; value?: string; focused?: boolean };
const els: El[] = [
  { id: 'b0', role: 'textbox', name: 'Your name', x: 24, y: 180, w: 300, h: 38 },
  { id: 'b1', role: 'textbox', name: 'Message', x: 24, y: 260, w: 300, h: 80 },
  { id: 'b2', role: 'button', name: 'Send', x: 24, y: 540, w: 70, h: 40 },
  { id: 'b3', role: 'password', name: 'Password', x: 24, y: 400, w: 300, h: 38, value: 'secret' },
  { id: 'b4', role: 'payment', name: 'Card number', x: 24, y: 450, w: 300, h: 38 },
  { id: 'b5', role: 'button', name: 'Delete account', x: 900, y: 20, w: 120, h: 40 },
  { id: 'b6', role: 'link', name: 'Fruits', x: 500, y: 20, w: 60, h: 20 },
];
const body = (extra: Record<string, unknown> = {}) => ({ task: 'Fill the form', mode: 'step', surface: 'browser', screen: { title: 'Contact', url: 'https://shop.test/contact', w: 1100, h: 700, elements: els }, history: [], settings: { askWords: [] }, ...extra });
const req = (extra: Record<string, unknown> = {}) => cleanRequest(body(extra)).req;

describe('helper request cleaning', () => {
  it('sends collection roles and counts without item titles or values', () => {
    const r = req({ surface: 'desktop', screen: { elements: [
      { id: 'tabs', role: 'tablist', name: '4', value: 'Private document' },
      { id: 'recent', role: 'recent-list', name: '2', value: 'Private tab' },
    ] } });
    const messages = JSON.stringify(buildMessages(r));
    expect(messages).toContain('tablist');
    expect(messages).toContain('recent-list');
    expect(messages).toContain('4');
    expect(messages).toContain('2');
    expect(messages).not.toContain('Private');
  });

  it('keeps a valid request and drops password and card values', () => {
    const r = req();
    expect(r.mode).toBe('step');
    expect(r.screen.elements).toHaveLength(els.length);
    expect(r.screen.elements.find((e: El) => e.id === 'b3').value).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('secret');
    const f = cleanRequest(body({ screen: { elements: [{ ...els[3], value: 'filled' }] } })).req;
    expect(f.screen.elements[0].value).toBe('filled');
  });
  it('refuses an empty task, and unknown modes fall back to show', () => {
    expect(cleanRequest({ ...body(), task: '  ' }).error).toBeTruthy();
    expect(req({ mode: 'bogus' }).mode).toBe('show');
  });
  it('caps the list and the history', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ id: 'e' + i, role: 'button', name: 'B' + i, x: 0, y: 0, w: 10, h: 10 }));
    const r = req({ screen: { elements: many }, history: Array.from({ length: 20 }, (_, i) => ({ say: 's' + i, action: 'click', result: 'ok' })) });
    expect(r.screen.elements).toHaveLength(MAX_ELEMENTS);
    expect(r.history).toHaveLength(8);
    expect(r.history[0].say).toBe('s12');
  });
  it('only accepts a picture when the list is (almost) empty', () => {
    expect(req({ image: 'QUJD' }).image).toBeNull();
    expect(req({ image: 'QUJD', screen: { elements: [] } }).image).toBe('QUJD');
  });
  it('always keeps the plan words, and adds the person\'s own', () => {
    const w = askWordsFor(['Transfer money', 'archive']);
    for (const x of ASK_WORDS) expect(w).toContain(x);
    expect(w).toContain('archive');
  });
});

describe('step validation', () => {
  const r = req();
  it('accepts a good click and a good type', () => {
    expect(validateStep({ say: 'I will type Ada.', action: { type: 'type', target: 'b0', text: 'Ada' } }, r).step.action).toEqual({ type: 'type', target: 'b0', text: 'Ada' });
    expect(validateStep({ say: 'Click Fruits.', action: { type: 'click', target: 'b6' } }, r).step.action.type).toBe('click');
  });
  it('keeps writing ahead of Save when GNOME Text Editor has a blank draft', () => {
    const task = 'Write the name Sabi Test and save the file as test';
    const draft = { ...els[0], name: 'Document text' };
    const menu = { ...els[2], name: 'Main Menu' };
    const response = { say: 'Click Main Menu.', action: { type: 'click', target: menu.id } };
    const editor = (field: El) => req({ mode: 'show', surface: 'desktop', task, screen: {
      app: 'gnome-text-editor', title: 'New Document (Draft) - Text Editor', elements: [field, menu],
    } });
    expect(validateStep(response, editor(draft)).error).toContain('draft is empty');
    expect(validateStep(response, editor({ ...draft, value: 'Sabi Test' })).step.action.type).toBe('click');
  });
  it('drops unknown types and unknown targets', () => {
    expect(validateStep({ say: 'x', action: { type: 'hack' } }, r).error).toBeTruthy();
    expect(validateStep({ say: 'x', action: { type: 'click', target: 'b99' } }, r).error).toBe('unknown target');
    expect(validateStep({ say: '', action: { type: 'done' } }, r).error).toBeTruthy();
  });
  it('only opens http and https addresses', () => {
    expect(validateStep({ say: 'Open it.', action: { type: 'open', url: 'file:///etc/passwd' } }, r).error).toBe('bad url');
    expect(validateStep({ say: 'Open it.', action: { type: 'open', url: 'javascript:alert(1)' } }, r).error).toBe('bad url');
    expect(validateStep({ say: 'Open it.', action: { type: 'open', url: 'https://example.com' } }, r).step.action.url).toBe('https://example.com/');
  });
  it('caps typed text and checks keys', () => {
    expect(validateStep({ say: 'x', action: { type: 'type', target: 'b1', text: 'a'.repeat(900) } }, r).step.action.text).toHaveLength(200);
    expect(validateStep({ say: 'x', action: { type: 'key', key: 'enter' } }, r).step.action.key).toBe('Enter');
    expect(validateStep({ say: 'x', action: { type: 'key', key: 'F13' } }, r).error).toBeTruthy();
  });
  it('a picture answer may only point in Show me', () => {
    const vr = req({ mode: 'show', screen: { elements: [], w: 800, h: 600 }, image: 'QUJD' });
    expect(validateStep({ say: 'Click the blue button.', action: { type: 'click', x: 100, y: 200 } }, vr, { vision: true }).step.action).toEqual({ type: 'click', x: 100, y: 200, approximate: true });
    const auto = req({ mode: 'auto', screen: { elements: [] }, image: 'QUJD' });
    expect(validateStep({ say: 'Click it.', action: { type: 'click', x: 1, y: 2 } }, auto, { vision: true }).step.action.type).toBe('ask');
    expect(validateStep({ say: 'Type.', action: { type: 'type', target: 'b0', text: 'x' } }, vr, { vision: true }).error).toBeTruthy();
  });
  it('reads JSON out of a reply with extra words', () => {
    expect(parseStep('Sure!\n```json\n{"say":"Hi","action":{"type":"done"}}\n```')).toEqual({ say: 'Hi', action: { type: 'done' } });
    expect(parseStep('no json here')).toBeNull();
  });
});

describe('always-ask rules (in code)', () => {
  const step = (action: Record<string, unknown>, confirm = false) => ({ say: 'x', action, confirm });
  it('asks before Send, Delete, Pay and the like, whatever the model said', () => {
    const r = req();
    expect(applyRules(step({ type: 'click', target: 'b2' }), r).confirm).toBe(true);
    expect(applyRules(step({ type: 'click', target: 'b5' }), r).confirm).toBe(true);
    expect(applyRules(step({ type: 'click', target: 'b6' }), r).confirm).toBe(false);
    for (const w of ['Pay now', 'Buy', 'Place order', 'Install', 'Uninstall', 'Sign out', 'Confirm', 'Submit', 'Format disk', 'Post', 'Remove']) {
      const rr = req({ screen: { elements: [{ id: 'x1', role: 'button', name: w, x: 0, y: 0, w: 10, h: 10 }] } });
      expect(applyRules(step({ type: 'click', target: 'x1' }), rr).confirm, w).toBe(true);
    }
  });
  it('does not match parts of other words', () => {
    expect(matchAskWord('Sender details', ASK_WORDS)).toBeNull();
    expect(matchAskWord('Repay', ASK_WORDS)).toBeNull();
    expect(matchAskWord('Send', ASK_WORDS)).toBe('send');
  });
  it('does not ask for words the person wants written, but asks for the person\'s own ask words on a button', () => {
    // typing "buy rice" into a note is writing, not buying; the Send or Buy press that follows still asks
    expect(applyRules(step({ type: 'type', target: 'b1', text: 'please delete my order' }), req()).confirm).toBe(false);
    const r = req({ settings: { askWords: ['archive'] }, screen: { elements: [{ id: 'x1', role: 'button', name: 'Archive', x: 0, y: 0, w: 10, h: 10 }] } });
    expect(applyRules(step({ type: 'click', target: 'x1' }), r).confirm).toBe(true);
  });
  it('asks before Enter when a Send button is on the screen', () => {
    expect(applyRules(step({ type: 'key', key: 'Enter' }), req()).confirm).toBe(true);
  });
  it('never types into a password or card box: the person types it', () => {
    for (const target of ['b3', 'b4']) {
      const s = applyRules(step({ type: 'type', target, text: 'hunter2' }), req({ mode: 'auto' }));
      expect(s.action.type).toBe('ask');
      expect(s.secret).toBe(true);
      expect(s.say).toMatch(/type it yourself/);
    }
    const card = applyRules(step({ type: 'type', target: 'b1', text: '4111 1111 1111 1111' }), req());
    expect(card.action.type).toBe('ask');
  });
  it('pressing Sign in with an empty password box asks the person to type the password', () => {
    const r = req({ screen: { elements: [{ id: 'p', role: 'password', name: 'Password', value: 'empty', x: 0, y: 0, w: 10, h: 10 }, { id: 's', role: 'button', name: 'Sign in', x: 0, y: 20, w: 10, h: 10 }] } });
    const out = applyRules(step({ type: 'click', target: 's' }), r);
    expect(out.secret).toBe(true); expect(out.action).toEqual({ type: 'ask', target: 'p' });
    const filled = req({ screen: { elements: [{ id: 'p', role: 'password', name: 'Password', value: 'filled', x: 0, y: 0, w: 10, h: 10 }, { id: 's', role: 'button', name: 'Sign in', x: 0, y: 20, w: 10, h: 10 }] } });
    expect(applyRules(step({ type: 'click', target: 's' }), filled).action.type).toBe('click');
  });
  it('in Show me the person may click the password box themselves', () => {
    expect(applyRules(step({ type: 'click', target: 'b3' }), req({ mode: 'show' })).action.type).toBe('click');
    expect(applyRules(step({ type: 'click', target: 'b3' }), req({ mode: 'step' })).action.type).toBe('ask');
  });
  it('a new site in Do it for me needs a yes; the same site does not', () => {
    expect(applyRules(step({ type: 'open', url: 'https://other.test/' }), req({ mode: 'auto' })).confirm).toBe(true);
    expect(applyRules(step({ type: 'open', url: 'https://shop.test/fruits' }), req({ mode: 'auto' })).confirm).toBe(false);
  });
  it('in Show me there is no yes question, but the person is warned in plain words', () => {
    const s = applyRules(step({ type: 'click', target: 'b2' }), req({ mode: 'show' }));
    expect(s.confirm).toBe(false);
    expect(s.say).toMatch(/Careful: this sends it\./);
  });
  it('the model can make a step stricter but code never makes it looser', () => {
    expect(applyRules(step({ type: 'click', target: 'b6' }, true), req()).confirm).toBe(true);
  });
});

describe('prompt building', () => {
  it('lists every element with its place in words and says the mode', () => {
    const m = buildMessages(req({ mode: 'show' }));
    expect(m[0].content).toContain('MODE: Show me');
    expect(m[1].content).toContain('b2 button "Send"');
    expect(m[1].content).toContain('at the bottom left');
    expect(m[1].content).not.toContain('secret');
  });
  it('leaves out places when the app gave no positions', () => {
    expect(buildMessages(req({ screen: { elements: els, positions: false } }))[1].content).not.toContain('at the bottom left');
  });
  it('place words', () => {
    expect(placeWords({ x: 1000, y: 10, w: 50, h: 20 }, 1100, 700)).toBe('at the top right');
    expect(placeWords({ x: 500, y: 330, w: 50, h: 20 }, 1100, 700)).toBe('in the middle');
  });
  it('attaches the picture only for the vision model', () => {
    const r = req({ screen: { elements: [] }, image: 'QUJD' });
    expect(Array.isArray(buildMessages(r, { vision: true })[1].content)).toBe(true);
    expect(typeof buildMessages(r)[1].content).toBe('string');
  });
});

// ---------- the route, with fake providers and a fake credit check ----------
function fakeRes() {
  const r: { status: number; headers: Record<string, unknown>; body: string; writeHead: (s: number, h?: Record<string, unknown>) => void; end: (b?: string) => void; setHeader: () => void; getHeader: () => undefined } = {
    status: 0, headers: {}, body: '',
    writeHead(s, h) { r.status = s; Object.assign(r.headers, h || {}); }, end(b) { r.body += b || ''; }, setHeader() {}, getHeader: () => undefined,
  };
  return r;
}
const ctxWith = (replies: string[], charge = { ok: true }) => {
  const calls: Array<{ followUp: boolean }> = [];
  return {
    calls,
    providers: [{ name: 'Groq', model: 'm', url: 'http://x', key: 'k', extra: {} }],
    streamProvider: async (_p: unknown, _m: unknown, _s: unknown, on: (t: string) => void) => { const t = replies.shift(); if (t == null) throw new Error('no reply'); on(t); },
    readJson: async (req: { body: unknown }) => req.body,
    chargeForClass: async (_req: unknown, res: ReturnType<typeof fakeRes>, info: { followUp: boolean }) => { calls.push(info); if (!charge.ok) { res.writeHead(402); res.end('{"error":"No classes left today."}'); } return charge; },
  };
};
const post = async (ctx: ReturnType<typeof ctxWith>, b: Record<string, unknown>, headers: Record<string, string> = {}) => {
  const res = fakeRes();
  const handled = await helperRoutes({ method: 'POST', headers: { host: 'h', ...headers }, socket: { remoteAddress: '1.2.3.4' }, body: b }, res, new URL('http://h/api/helper/step'), ctx);
  return { handled, res, json: res.body && res.body.startsWith('{') ? JSON.parse(res.body) : null };
};

describe('POST /api/helper/step', () => {
  beforeEach(() => __test.reset());
  it('answers one checked step, charges once per task, and counts steps', async () => {
    const ctx = ctxWith(['{"say":"Type Ada.","action":{"type":"type","target":"b0","text":"Ada"},"confirm":false}', '{"say":"Click Send.","action":{"type":"click","target":"b2"},"confirm":false}']);
    const a = await post(ctx, body());
    expect(a.res.status).toBe(200);
    expect(a.json.action).toEqual({ type: 'type', target: 'b0', text: 'Ada' });
    expect(a.json.step).toBe(1);
    const b = await post(ctx, body({ taskId: a.json.taskId }));
    expect(b.json.confirm).toBe(true);
    expect(b.json.step).toBe(2);
    expect(ctx.calls.map((c) => c.followUp)).toEqual([false, true]);
  });
  it('retries once on a bad answer, then asks in plain words', async () => {
    const ok = await post(ctxWith(['nonsense', '{"say":"Done.","action":{"type":"done"}}']), body());
    expect(ok.json.action.type).toBe('done'); expect(ok.json.tries).toBe(2);
    const bad = await post(ctxWith(['nonsense', '{"say":"x","action":{"type":"click","target":"zz"}}']), body());
    expect(bad.json.action.type).toBe('ask');
    expect(bad.json.say).toMatch(/not sure/);
  });
  it('stops after the step limit', async () => {
    const ctx = ctxWith(Array.from({ length: 30 }, () => '{"say":"Wait.","action":{"type":"wait"}}'));
    let id: string | undefined; let last;
    for (let i = 0; i <= MAX_STEPS; i++) { last = await post(ctx, body(id ? { taskId: id } : {})); id = last.json.taskId; }
    expect(last!.json.limit).toBe(true);
    expect(last!.json.action.type).toBe('ask');
  });
  it('passes on the 402 when no classes are left', async () => {
    const r = await post(ctxWith(['{}'], { ok: false }), body());
    expect(r.handled).toBe(true); expect(r.res.status).toBe(402);
  });
  it('refuses other sites, but allows the app (no Origin)', async () => {
    expect((await post(ctxWith([]), body(), { origin: 'https://evil.test' })).res.status).toBe(403);
    expect((await post(ctxWith(['{"say":"Done.","action":{"type":"done"}}']), body())).res.status).toBe(200);
  });
  it('ignores other paths', async () => {
    const res = fakeRes();
    expect(await helperRoutes({ method: 'GET', headers: {} }, res, new URL('http://h/api/helper/other'), ctxWith([]))).toBe(false);
  });
  it('decideStep reports when no provider is set up', async () => {
    const out = await decideStep({ ...ctxWith([]), providers: [] }, req());
    expect(out.status).toBe(503);
  });
});

// ---------- the desktop engine's additions: open an app, "where" from a picture, key combinations, locate ----------
describe('desktop steps', () => {
  const desk = (extra: Record<string, unknown> = {}) => cleanRequest(body({ surface: 'desktop', mode: 'auto', apps: ['Calculator', 'Files'], ...extra })).req;
  it('opens an app by its name from the list', () => {
    const v = validateStep({ say: 'I open Calculator.', action: { type: 'open', app: 'calculator' } }, desk());
    expect(v.step.action).toEqual({ type: 'open', app: 'Calculator' });
    expect(validateStep({ say: 'x', action: { type: 'open', app: 'Calculator' } }, req()).error).toBeTruthy(); // not in the browser
  });
  it('accepts key combinations on the desktop only, and never closing or printing', () => {
    expect(validateStep({ say: 'Save.', action: { type: 'key', key: 'ctrl+s' } }, desk()).step.action.key).toBe('Ctrl+S');
    expect(validateStep({ say: 'Save.', action: { type: 'key', key: 'Ctrl+S' } }, req()).error).toBeTruthy();
    for (const k of ['Alt+F4', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+P']) expect(validateStep({ say: 'x', action: { type: 'key', key: k } }, desk()).error).toBeTruthy();
    expect(CHORDS).not.toContain('Alt+F4');
  });
  it('types into the focused box when there is no target on the desktop', () => {
    expect(validateStep({ say: 'I type 12.', action: { type: 'type', text: '12' } }, desk()).step.action).toEqual({ type: 'type', text: '12' });
    expect(validateStep({ say: 'I type 12.', action: { type: 'type', text: '12' } }, req()).error).toBeTruthy();
  });
  it('with a picture: "where" instead of an id, and the rules read it', () => {
    const r = desk({ image: 'QUJD', withPicture: true });
    expect(r.image).toBe('QUJD');
    const v = validateStep({ say: 'I press Send.', action: { type: 'click', where: 'the blue Send button at the top right' } }, r, { vision: true });
    expect(v.step.action).toEqual({ type: 'click', where: 'the blue Send button at the top right' });
    const ruled = applyRules(v.step, r);
    expect(ruled.confirm).toBe(true);
    expect(ruled.reason).toBe('This sends it.');
    const pw = applyRules(validateStep({ say: 'x', action: { type: 'type', where: 'the password box', text: 'hunter2' } }, r, { vision: true }).step, r);
    expect(pw.action.type).toBe('ask'); expect(pw.secret).toBe(true);
    expect(validateStep({ say: 'x', action: { type: 'click' } }, r, { vision: true }).error).toBeTruthy();
    expect(JSON.stringify(buildMessages(r, { vision: true }))).toContain('Never make up ids');
    expect(JSON.stringify(buildMessages(r))).toContain('APPS on this computer: Calculator, Files');
  });
  it('with no places on the desktop, the brain is told to prefer the keyboard', () => {
    const r = desk({ screen: { positions: false, elements: [{ id: 'k', role: 'button', name: '7', x: 0, y: 0, w: 60, h: 40 }] } });
    expect(JSON.stringify(buildMessages(r))).toContain('prefer the keyboard');
    expect(JSON.stringify(buildMessages(desk()))).not.toContain('prefer the keyboard');
  });
  it('typing into the focused password box is refused even without a target', () => {
    const r = desk({ screen: { elements: [{ id: 'p', role: 'password', name: 'Password', focused: true, x: 0, y: 0, w: 10, h: 10 }] } });
    const s = applyRules(validateStep({ say: 'x', action: { type: 'type', text: 'hunter2' } }, r).step, r);
    expect(s.action.type).toBe('ask'); expect(s.secret).toBe(true);
  });
});

describe('locate', () => {
  beforeEach(() => __test.reset());
  it('reads boxes on the 0..1000 scale and in pixels, and refuses junk', () => {
    expect(parseBox('{"found":true,"box":[100,200,300,400]}', 1000, 500, 'norm1000')).toEqual({ x: 100, y: 100, w: 200, h: 100 });
    expect(parseBox('<think>hm</think>{"found":true,"box":[30,10,10,20]}', 100, 100, 'pixels')).toEqual({ x: 10, y: 10, w: 20, h: 10 });
    expect(parseBox('{"found":false}', 10, 10)).toBeNull();
    expect(parseBox('{"box":[1,1,1,1]}', 10, 10, 'pixels')).toBeNull();
    expect(parseBox('no', 10, 10)).toBeNull();
  });
  it('the second pass gets the first box as a hint, on the same scale', () => {
    const m = locateMessages({ target: 'the Send button', w: 500, h: 250, pass: 2, hint: { x: 50, y: 25, w: 100, h: 50 }, format: 'norm1000' });
    expect(m.sys).toContain('[100, 100, 300, 300]');
    expect(m.user).toBe('Find: the Send button');
    const o = locateMessages({ target: 'the times (×) button', w: 10, h: 10, pass: 1, others: ['close (✕)', '7'] });
    expect(o.user).toContain('NOT the one to find: close (✕); 7');
  });
  it('checks the request', () => {
    expect(cleanLocate({ target: '', w: 1, h: 1, image: 'QUJD' }).error).toBeTruthy();
    expect(cleanLocate({ target: 'x', w: 0, h: 1, image: 'QUJD' }).error).toBeTruthy();
    expect(cleanLocate({ target: 'x', w: 10, h: 10, image: 'not base64!' }).error).toBeTruthy();
    expect(cleanLocate({ target: 'x', w: 10, h: 10, image: 'QUJD', pass: 2 }).req.pass).toBe(2);
  });
  const postTo = async (ctx: ReturnType<typeof ctxWith>, pathname: string, b: Record<string, unknown>) => {
    const res = fakeRes();
    await helperRoutes({ method: 'POST', headers: { host: 'h' }, socket: { remoteAddress: '1.2.3.5' }, body: b }, res, new URL(`http://h${pathname}`), ctx);
    return { res, json: JSON.parse(res.body) };
  };
  it('the route only serves a running task and returns the box in pixels of the picture', async () => {
    const ctx = ctxWith(['{"say":"Done.","action":{"type":"done"}}', '{"found":true,"box":[500,500,600,600]}']);
    const none = await postTo(ctx, '/api/helper/locate', { target: 'Send', w: 200, h: 100, image: 'QUJD' });
    expect(none.res.status).toBe(403);
    const step = await postTo(ctx, '/api/helper/step', body());
    const loc = await postTo(ctx, '/api/helper/locate', { taskId: step.json.taskId, target: 'Send', w: 200, h: 100, image: 'QUJD', format: 'norm1000' });
    expect(loc.res.status).toBe(200);
    expect(loc.json.box).toEqual({ x: 100, y: 50, w: 20, h: 10 });
    expect(ctx.calls.length).toBe(1); // locating costs no class
  });
  it('a provider that answers 429 is skipped for a while', async () => {
    let groq = 0;
    const ctx = { ...ctxWith([]), providers: [{ name: 'Groq', model: 'm', url: 'u', key: 'k', extra: {} }, { name: 'DeepSeek', model: 'd', url: 'u', key: 'k', extra: {} }],
      streamProvider: async (p: { name: string }, _m: unknown, _s: unknown, on: (t: string) => void) => { if (p.name === 'Groq') { groq++; throw new Error('Groq HTTP 429'); } on('{"say":"Done.","action":{"type":"done"}}'); } };
    await decideStep(ctx, req());
    await decideStep(ctx, req());
    expect(groq).toBe(1);
    expect(__test.cooling.size).toBe(1);
  });
});

// ---------- what the planner is told about the app now (owner's Calculator report, 3 Dec 2026) ----------
describe('desktop app state for the planner', () => {
  const calc = (display: string) => cleanRequest(body({ task: 'add 500 and 400', surface: 'desktop', mode: 'auto', screen: { app: 'gnome-calculator', title: 'Calculator', sees: display ? `The display shows ${display}` : 'The display is empty', positions: false, elements: [
    { id: 'a0', role: 'label', name: '500+400', in: 'list', note: 'history: an earlier sum, not the display', x: 0, y: 0, w: 1, h: 1 },
    { id: 'a3', role: 'textbox', name: 'Display', value: display, focused: true, x: 0, y: 0, w: 1, h: 1 },
    { id: 'a6', role: 'button', name: 'C', desc: 'Clear Display [Escape]', x: 0, y: 0, w: 1, h: 1 },
    { id: 'a7', role: 'tab', name: 'Basic', selected: true, x: 0, y: 0, w: 1, h: 1 },
  ] } })).req;
  it('an empty display is said to be empty, history rows are marked, and NOW says what it shows', () => {
    const text = buildMessages(calc(''))[1].content as string;
    expect(text).toContain('NOW: The display is empty.');
    expect(text).toContain('a3 textbox "Display" value="" (empty) (focused)');
    expect(text).toContain('a0 label "500+400" (history: an earlier sum, not the display)');
    expect(text).toContain('a6 button "C" [Clear Display [Escape]]');
    expect(text).toContain('a7 tab "Basic" (selected)');
    expect(buildMessages(calc('84'))[1].content).toContain('a3 textbox "Display" value="84"');
    expect(buildMessages(calc(''))[0].content).toContain('there is nothing to clear');
  });
  it('a password box never carries a description or its content', () => {
    const r = cleanRequest(body({ surface: 'desktop', screen: { elements: [{ id: 'p', role: 'password', name: 'Password', desc: 'Your secret is hunter2', value: 'hunter2', x: 0, y: 0, w: 1, h: 1 }] } })).req;
    expect(JSON.stringify(r)).not.toContain('hunter2');
  });
  it('"look" asks for a picture of the app window, on the desktop only', () => {
    const r = calc('');
    expect(validateStep({ say: 'I look at the chart.', action: { type: 'look' } }, r).step.action).toEqual({ type: 'look' });
    expect(validateStep({ say: 'I look.', action: { type: 'look' } }, req()).error).toBeTruthy();
  });
  it('when Sabi cannot take a picture, the planner is told to work from the list', () => {
    const r = cleanRequest(body({ surface: 'desktop', mode: 'auto', cannotSee: 'Sabi does not know where the window is' })).req;
    expect(buildMessages(r)[1].content).toContain('Sabi cannot take a picture of this app now (Sabi does not know where the window is)');
    expect(buildMessages(req())[1].content).not.toContain('cannot take a picture');
  });
});

describe('desktop without the keyboard', () => {
  const noKeys = (extra: Record<string, unknown> = {}) => cleanRequest(body({ surface: 'desktop', mode: 'auto', canType: false, screen: { positions: false, elements: [{ id: 'k', role: 'button', name: '7', x: 0, y: 0, w: 60, h: 40 }] }, ...extra })).req;
  it('the planner is told to press things, not to type or press keys', () => {
    const text = JSON.stringify(buildMessages(noKeys()));
    expect(text).toContain('Sabi cannot use the keyboard');
    expect(text).not.toContain('prefer the keyboard');
    expect(validateStep({ say: 'Enter.', action: { type: 'key', key: 'Enter' } }, noKeys()).error).toBeTruthy();
    expect(validateStep({ say: 'Enter.', action: { type: 'key', key: 'Enter' } }, noKeys({ mode: 'show' })).step).toBeTruthy();
    expect(cleanRequest(body({ canType: false })).req.canType).toBe(true); // the browser surface types itself
  });
});

describe('the date', () => {
  it('the planner knows today (the person\'s own clock), so "tomorrow" means something', () => {
    const r = cleanRequest(body({ surface: 'desktop', today: 'Thursday 3 December 2026 at 12:45' })).req;
    expect(buildMessages(r)[1].content).toContain('TODAY: Thursday 3 December 2026 at 12:45');
    expect(cleanRequest(body({ today: '<script>' })).req.today).not.toContain('<');
  });
});

describe('owner tasks of 3 Dec 2026 (B2-B5, B8)', () => {
  const desk = (extra: Record<string, unknown> = {}) => cleanRequest(body({ surface: 'desktop', mode: 'auto', apps: ['Calculator', 'Firefox Web Browser', 'Zen Browser'], screen: { app: 'Zen', title: 'Zen', elements: [] }, ...extra })).req;
  it('B3: "answer" ends the task in words, several lines allowed, and touches nothing', () => {
    const r = desk({ task: 'what are the apps i have on my sysytem huh' });
    const v = validateStep({ say: 'Here are your apps.', action: { type: 'answer', text: 'You have:\n- **Calculator**\n- Zen Browser\n\n\n- Firefox' } }, r);
    expect(v.step.action).toEqual({ type: 'answer', text: 'You have:\n- Calculator\n- Zen Browser\n\n- Firefox' });
    expect(validateStep({ say: 'x', action: { type: 'answer' } }, r).error).toBeTruthy();
    expect(cleanAnswer('a'.repeat(5000)).length).toBe(1500);
    const text = buildMessages(r)[0].content as string;
    expect(text).toContain('- answer:');
    expect(text).toMatch(/Never click the system's own bar, Activities, dock or menus/);
  });
  it('B3: the planner gets the installed apps, the apps open now and today', () => {
    const r = desk({ running: ['Zen Browser', 'Firefox Web Browser'], today: 'Thursday 3 December 2026 at 16:00' });
    const user = buildMessages(r)[1].content as string;
    expect(user).toContain('APPS on this computer: Calculator, Firefox Web Browser, Zen Browser.');
    expect(user).toContain('OPEN NOW (apps with a window): Zen Browser, Firefox Web Browser.');
    expect(user).toContain('TODAY: Thursday 3 December 2026 at 16:00');
  });
  it('B4: the last tasks of the session reach the planner, short and bounded', () => {
    const recent = Array.from({ length: 8 }, (_, i) => ({ text: `task ${i}`, app: 'Zen Browser', result: 'done', url: 'https://oladapo.dev', answer: '' }));
    recent.push({ text: 'bad', app: '', result: 'weird', url: 'javascript:alert(1)', answer: 'x'.repeat(500) } as never);
    const r = desk({ recent });
    expect(r.recent).toHaveLength(5);
    expect(r.recent.at(-1)).toEqual({ text: 'bad', app: '', result: 'done', url: '', answer: 'x'.repeat(160) });
    const user = buildMessages(r)[1].content as string;
    expect(user).toContain('EARLIER TASKS in this session');
    expect(user).toContain('"task 4" in Zen Browser, address https://oladapo.dev: done');
    expect(buildMessages(r)[0].content).toContain('the same in Firefox');
  });
  it('B2: open with an address and a browser is one step; the site the person named needs no extra yes', () => {
    const r = desk({ task: 'open zen broser and go to oladapo.dev' });
    expect(hostsInTask(r.task)).toContain('oladapo.dev');
    const v = validateStep({ say: 'I open oladapo.dev in Zen.', action: { type: 'open', url: 'https://oladapo.dev', app: 'zen browser' } }, r);
    expect(v.step.action).toEqual({ type: 'open', url: 'https://oladapo.dev/', app: 'Zen Browser' });
    expect(applyRules(v.step, r).confirm).toBe(false);
    // a site the person did not name still asks first
    const other = applyRules(validateStep({ say: 'I open it.', action: { type: 'open', url: 'https://evil.test' } }, r).step, r);
    expect(other.confirm).toBe(true);
    // the site of an earlier task ("the same in Firefox") counts as named
    const again = desk({ task: 'open firefox and od i then', recent: [{ text: 'open zen and go to oladapo.dev', app: 'Zen Browser', result: 'done', url: 'https://oladapo.dev' }] });
    expect(applyRules(validateStep({ say: 'Same in Firefox.', action: { type: 'open', url: 'https://oladapo.dev/', app: 'Firefox Web Browser' } }, again).step, again).confirm).toBe(false);
    // only http and https, also with a browser named
    expect(validateStep({ say: 'x', action: { type: 'open', url: 'file:///etc/passwd', app: 'Zen Browser' } }, r).error).toBeTruthy();
    expect(buildMessages(r)[0].content).toMatch(/never click or type in an address bar to visit a site/);
  });
  it('B5: the planner is told to ask only for missing information, once, and never to hand Sabi\'s work to the person', () => {
    const sys = buildMessages(desk())[0].content as string;
    expect(sys).toMatch(/only for information you truly do not have/);
    expect(sys).toMatch(/Never ask the person to click, type or press something/);
  });
  it('B8: certain steps after a step pass the same rules; the batch is cut before anything that needs a yes', () => {
    const els2 = [{ id: 'k1', role: 'button', name: '1', x: 0, y: 0, w: 40, h: 40 }, { id: 'k2', role: 'button', name: '2', x: 40, y: 0, w: 40, h: 40 }, { id: 's', role: 'button', name: 'Send', x: 80, y: 0, w: 40, h: 40 }, { id: 'p', role: 'password', name: 'Password', x: 0, y: 50, w: 200, h: 30 }];
    const r = cleanRequest(body({ surface: 'desktop', mode: 'auto', screen: { app: 'calc', elements: els2 } })).req;
    const raw = { say: 'I press 1.', action: { type: 'click', target: 'k1' }, then: [{ type: 'click', target: 'k2' }, { type: 'click', target: 'k1' }, { type: 'click', target: 's' }, { type: 'click', target: 'k2' }] };
    const step = applyRules(validateStep(raw, r).step, r);
    expect(batchSteps(raw, step, r)).toEqual([{ action: { type: 'click', target: 'k2' } }, { action: { type: 'click', target: 'k1' } }]);
    // never a password, never an unknown id, never more than BATCH_MAX, never in Show me or Do one step
    expect(batchSteps({ ...raw, then: [{ type: 'type', target: 'p', text: 'x' }] }, step, r)).toEqual([]);
    expect(batchSteps({ ...raw, then: [{ type: 'click', target: 'zz' }, { type: 'click', target: 'k2' }] }, step, r)).toEqual([]);
    expect(batchSteps({ ...raw, then: Array.from({ length: 9 }, () => ({ type: 'click', target: 'k1' })) }, step, r)).toHaveLength(BATCH_MAX);
    const show = cleanRequest(body({ surface: 'desktop', mode: 'step', screen: { app: 'calc', elements: els2 } })).req;
    expect(batchSteps(raw, step, show)).toEqual([]);
    // a step that needs a yes carries no batch
    expect(batchSteps({ ...raw, action: { type: 'click', target: 's' } }, { ...step, confirm: true }, r)).toEqual([]);
  });
  it('B8: the route sends the checked batch with the step', async () => {
    __test.reset();
    const ctx = ctxWith(['{"say":"I press 1.","action":{"type":"click","target":"b2"},"then":[{"type":"click","target":"b6"}]}']);
    const a = await post(ctx, body({ surface: 'desktop', mode: 'auto' }));
    // b2 is "Send": it needs a yes, so no batch rides with it
    expect(a.json.confirm).toBe(true);
    expect(a.json.then).toBeUndefined();
    const ctx2 = ctxWith(['{"say":"I press Fruits.","action":{"type":"click","target":"b6"},"then":[{"type":"type","target":"b0","text":"Ada"}]}']);
    const b = await post(ctx2, body({ surface: 'desktop', mode: 'auto' }));
    expect(b.json.then).toEqual([{ action: { type: 'type', target: 'b0', text: 'Ada' } }]);
  });
});

// ---------- Teach me (APP_CONTRACT.md v4): POST /api/helper/lesson ----------
// @ts-expect-error server runtime JavaScript
import { cleanLessonRequest, validateLesson, lessonMessages, TOUR_MAX, PRACTICE_MAX, stripPlaces, unknownParts } from '../server/helper.mjs';

describe('lessons (Teach me)', () => {
  const sheet = [
    { id: 'a1', role: 'menubar', name: 'Menu bar', x: 0, y: 37, w: 1256, h: 27 },
    { id: 'a2', role: 'toolbar', name: 'Standard', x: 0, y: 64, w: 1262, h: 40 },
    { id: 'a3', role: 'toolbar', name: 'Formatting', x: 0, y: 104, w: 1280, h: 40 },
    { id: 'a4', role: 'textbox', name: 'Name Box', x: 4, y: 146, w: 148, h: 36, value: 'A1' },
    { id: 'a5', role: 'textbox', name: 'Input line', x: 280, y: 151, w: 938, h: 26 },
    { id: 'a6', role: 'grid', name: 'Sheet grid', x: 48, y: 210, w: 1161, h: 495, value: 'A1:O29' },
    { id: 'a7', role: 'statusbar', name: 'Status bar', x: 0, y: 744, w: 1280, h: 24 },
    { id: 'a8', role: 'password', name: 'Password', x: 0, y: 0, w: 10, h: 10, value: 'hunter2' },
  ];
  const lbody = (extra: Record<string, unknown> = {}) => ({ kind: 'plan', task: 'teach me how ot use librea office calc to do some calcuation', app: 'LibreOffice Calc', screen: { app: 'soffice', title: 'Untitled 1', w: 1280, h: 768, elements: sheet }, settings: { askWords: [] }, ...extra });
  const lreq = (extra: Record<string, unknown> = {}) => cleanLessonRequest(lbody(extra)).req;
  const part = (n: string, ids: string[], say = `This is the ${n}. It is at the top.`) => ({ name: n, ids, say });
  const goodPlan = {
    title: 'LibreOffice Calc: do sums',
    tour: [part('Menu bar', ['a1']), part('Standard toolbar', ['a2']), part('Formatting toolbar', ['a3']), part('Name Box', ['a4']), part('Input line', ['a5']), part('Grid', ['a6']), part('Status bar', ['a7'])],
    practice: [
      { name: 'Click A1', cell: 'a1', say: 'Click the cell A1, at the top left of the grid.', expect: { active: 'A1' } },
      { name: 'Type 5', cell: 'A1', say: 'Type 5, then press Enter.', expect: { cell: { address: 'A1', value: '5' } } },
      { name: 'Add them', cell: 'A3', say: 'Click A3, type =A1+A2 and press Enter.', expect: { cell: { address: 'A3', value: 12 } } },
    ],
    recap: 'The grid holds your numbers.\nA formula starts with =.',
  };

  it('cleans the request with the same password rules as a step', () => {
    const r = lreq();
    expect(r.kind).toBe('plan');
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(cleanLessonRequest({ ...lbody(), kind: 'click' }).error).toBeTruthy();
    expect(cleanLessonRequest({ ...lbody(), kind: 'ask' }).error).toBeTruthy(); // no question
    expect(cleanLessonRequest({ ...lbody(), kind: 'what' }).error).toBeTruthy(); // nothing picked
    expect(cleanLessonRequest({ ...lbody(), kind: 'what', picked: { name: 'Bold', role: 'switch', in: ['Formatting'] } }).req.picked.name).toBe('Bold');
    const msg = JSON.stringify(lessonMessages(r));
    expect(msg).toContain('Nigerian');
    expect(msg).toContain('from the top to the bottom');
    expect(lessonMessages(r)[1].content).toContain('a6 grid "Sheet grid"');
  });

  it('a plan keeps only real ids, places parts, cleans cells and expectations', () => {
    const v = validateLesson({ ...goodPlan, tour: [...goodPlan.tour, part('Made up', ['zz9'], 'A thing.')] }, lreq());
    expect(v.error).toBeUndefined();
    expect(v.lesson.tour).toHaveLength(7);                       // the made-up id with no place words is dropped
    expect(v.lesson.tour.every((t: { ids: string[] }) => t.ids.every((id) => sheet.some((e) => e.id === id)))).toBe(true);
    expect(v.lesson.practice[0].cell).toBe('A1');                // "a1" is an address, upper-cased
    expect(v.lesson.practice[2].expect).toEqual({ cell: { address: 'A3', value: '12' } });
    expect(v.lesson.recap.split('\n').length).toBeLessThanOrEqual(3);
    // too long: cut to the limits
    const many = validateLesson({ ...goodPlan, tour: Array.from({ length: 14 }, (_, i) => part(`Part ${i}`, ['a2'])), practice: Array.from({ length: 12 }, (_, i) => ({ name: `Do ${i}`, say: 'Click the grid, in the middle.' })) }, lreq());
    expect(many.lesson.tour.length).toBe(TOUR_MAX);
    expect(many.lesson.practice.length).toBe(PRACTICE_MAX);
    // too short: an error, so the server asks once more
    expect(validateLesson({ ...goodPlan, tour: goodPlan.tour.slice(0, 2) }, lreq()).error).toBeTruthy();
  });

  it('practice never asks for a password and warns before an always-ask action', () => {
    const v = validateLesson({ ...goodPlan, practice: [...goodPlan.practice, { name: 'Sign in', say: 'Type your password in the box at the top.' }, { name: 'Delete', say: 'Press Delete to delete the row, at the top.' }] }, lreq());
    expect(v.lesson.practice.some((p: { name: string }) => p.name === 'Sign in')).toBe(false);
    const del = v.lesson.practice.find((p: { name: string }) => p.name === 'Delete');
    expect(del.say).toMatch(/Careful: this deletes it/);
  });

  it('with no app named: the app the lesson needs, or a plain answer', () => {
    const r = cleanLessonRequest({ kind: 'plan', task: 'how do I make a folder', app: '', screen: { elements: [] }, apps: ['Files', 'Calculator'] }).req;
    expect(validateLesson({ app: 'files' }, r).lesson).toEqual({ app: 'Files' });
    expect(validateLesson({ answer: 'A folder keeps files together.' }, r).lesson.answer).toMatch(/folder/);
    expect(validateLesson({ app: 'Photoshop' }, r).error).toBeTruthy();
  });

  it('the route: a plan starts a task (one class), a question needs that task, answers are checked', async () => {
    const postTo = async (ctx: ReturnType<typeof ctxWith>, b: Record<string, unknown>) => {
      const res = fakeRes();
      await helperRoutes({ method: 'POST', headers: { host: 'h' }, socket: { remoteAddress: '1.2.3.9' }, body: b }, res, new URL('http://h/api/helper/lesson'), ctx);
      return { res, json: JSON.parse(res.body) };
    };
    const ctx = ctxWith(['not json', JSON.stringify(goodPlan), '{"say":"Type the sum in the Input line. It is at the top, next to the formula bar.","ids":["a5"]}', '{"name":"Bold","say":"Bold makes letters thick. It is on the Formatting toolbar."}']);
    const early = await postTo(ctx, { ...lbody(), kind: 'ask', question: 'what is this?' });
    expect(early.res.status).toBe(403);
    const plan = await postTo(ctx, lbody());
    expect(plan.res.status).toBe(200);
    expect(plan.json.tries).toBe(2);
    expect(plan.json.tour.length).toBeGreaterThanOrEqual(5);
    expect(ctx.calls).toHaveLength(1);
    const ask = await postTo(ctx, { ...lbody(), kind: 'ask', question: 'how do I add two cells?', taskId: plan.json.taskId });
    expect(ask.json.ids).toEqual(['a5']);
    expect(ask.json.say).toBe('Type the sum in the Input line.');      // G4: the model's place words are taken out
    const what = await postTo(ctx, { ...lbody(), kind: 'what', picked: { name: 'Bold', role: 'switch' }, taskId: plan.json.taskId });
    expect(what.json.name).toBe('Bold');
    expect(ctx.calls).toHaveLength(1);                         // questions cost nothing more
    expect(plan.json.action).toBeUndefined();                  // a lesson never carries an action
  });
});

// ---------- G4 (4 Dec 2026): grounded lessons. Places in words come from the engine's map, never from a model ----------
describe('grounded lessons (the owner\'s Tabbed Calc)', () => {
  // the screen map of the owner's Calc in its Tabbed interface: list things, words read on the picture, picture boxes
  const map = [
    { id: 'a3', role: 'textbox', name: 'Name Box', x: 4, y: 199, w: 120, h: 24, value: 'A1' },
    { id: 'a6', role: 'grid', name: 'Sheet grid', x: 48, y: 248, w: 1161, h: 400 },
    { id: 't1', role: 'text', name: 'File', x: 239, y: 50, w: 26, h: 14, note: 'words seen on the screen' },
    { id: 't2', role: 'text', name: 'Home', x: 330, y: 50, w: 40, h: 14, note: 'words seen on the screen' },
    { id: 't3', role: 'text', name: 'Insert', x: 431, y: 50, w: 42, h: 14, note: 'words seen on the screen' },
    { id: 't4', role: 'text', name: 'Layout', x: 528, y: 50, w: 47, h: 14, note: 'words seen on the screen' },
    { id: 'p1', role: 'group', name: 'Clipboard', x: 10, y: 80, w: 120, h: 100, note: 'seen in the picture' },
  ];
  const body = (extra: Record<string, unknown> = {}) => ({ kind: 'ask', task: 'teach me how to use LibreOffice Calc to do sums', app: 'LibreOffice Calc', question: 'where is the insert tab', taskId: 'x', screen: { app: 'soffice', title: 'Untitled 1', w: 1280, h: 694, elements: map }, ...extra });
  const req = (extra: Record<string, unknown> = {}) => cleanLessonRequest(body(extra)).req;

  it('the model\'s own place words are taken out, the rest is kept', () => {
    // the owner's real answer, 4 Dec 2026
    expect(stripPlaces('The Insert tab is on the menu bar at the top of the window, between the Format and Data tabs. It lets you add charts and pictures.')).toBe('It lets you add charts and pictures.');
    expect(stripPlaces('Click the cell A1, at the top left of the grid.')).toBe('Click the cell A1.');
    expect(stripPlaces('Click the Sum button. It is at the top, next to the formula bar.')).toBe('Click the Sum button.');
    expect(stripPlaces('Use the Name Box to jump to a cell. You can find it above the grid.')).toBe('Use the Name Box to jump to a cell.');
    expect(stripPlaces('Type 10 and press Enter. The answer is in cell A3.')).toBe('Type 10 and press Enter. The answer is in cell A3.');
    expect(stripPlaces('A formula starts with =. It adds numbers for you.')).toBe('A formula starts with =. It adds numbers for you.');
    // live, 4 Dec 2026: a cut that leaves a broken sentence drops it
    expect(stripPlaces('This group moves words inside a cell. You use it when you want your numbers to line up on the left or right.')).toBe('This group moves words inside a cell.');
  });

  it('names of parts that are not on the screen are found', () => {
    const names = map.map((e) => e.name);
    expect(unknownParts('Open the Format tab, then click "Insert". Use the Name Box.', names)).toEqual(['Format tab']);
    expect(unknownParts('Click the Insert tab and the Clipboard group. Type in cell A1.', names)).toEqual([]);
  });

  it('ask: ids not on the map are refused (one retry), named parts must be on the map', () => {
    expect(validateLesson({ say: 'The Insert tab adds charts.', ids: ['zz9'] }, req({ question: 'what does insert do' })).error).toMatch(/not in the list/);
    // on the last try the unknown id is dropped instead
    expect(validateLesson({ say: 'The Insert tab adds charts.', ids: ['zz9', 't3'] }, req({ question: 'what does insert do' }), { lastTry: true }).lesson.ids).toEqual(['t3']);
    expect(validateLesson({ say: 'Open the Format tab to change cells.', ids: [] }, req({ question: 'how do I make it bold' })).error).toMatch(/"Format tab"/);
    const last = validateLesson({ say: 'Open the Format tab to change cells. Bold makes letters thick.', ids: [] }, req({ question: 'how do I make it bold' }), { lastTry: true });
    expect(last.lesson.say).toBe('Bold makes letters thick.');
  });

  it('ask about a thing that is not there: only a "Usually," sentence, never a place on this screen', () => {
    const r = req({ question: 'where is the format tab', missing: 'format tab' });
    expect(r.missing).toBe('format tab');
    expect(JSON.stringify(lessonMessages(r))).toContain('MISSING (not on the screen now): format tab');
    expect(validateLesson({ usually: 'the Format menu is in the menu bar of the classic layout.' }, r).lesson.usually).toBe('Usually, the Format menu is in the menu bar of the classic layout.');
    expect(validateLesson({ usually: 'It is here on your screen, at the top.' }, r).lesson.usually).toBe('');
    expect(validateLesson({ usually: '' }, r).lesson.usually).toBe('');
  });

  it('found: the model says what it is for, the place is written by the engine', () => {
    const r = req({ found: { id: 't3', name: 'Insert', role: 'text' } });
    expect(JSON.stringify(lessonMessages(r))).toContain('THE THING: text \\"Insert\\" (id t3)');
    expect(validateLesson({ say: 'The Insert tab shows buttons to add charts, pictures and links. It sits between Home and Layout.' }, r).lesson.say).toBe('The Insert tab shows buttons to add charts, pictures and links.');
  });

  it('a part named from the model\'s memory gets the name the screen shows ("Menu bar" for a row of tabs)', () => {
    const tabsMap = [...map.map((e) => (['File', 'Home', 'Insert', 'Layout'].includes(e.name) ? { ...e, role: 'tab' } : e)), { id: 'r1', role: 'tabs', name: 'Tabs', x: 234, y: 46, w: 400, h: 23 }];
    const r = cleanLessonRequest(body({ kind: 'plan', question: undefined, screen: { app: 'soffice', title: 'Untitled 1', w: 1280, h: 694, elements: tabsMap } })).req;
    const part = (name: string, ids: string[], say = `This is ${name}.`) => ({ name, ids, say });
    const v = validateLesson({ title: 'Calc', tour: [part('Menu bar', ['t1', 't2', 't3', 't4'], 'This is the menu bar. Each word opens a set of buttons.'), part('Clipboard', ['p1']), part('Name Box', ['a3']), part('Grid', ['a6'])], practice: [{ name: 'a', cell: 'A1', say: 'Click A1.', expect: { active: 'A1' } }, { name: 'b', cell: 'A1', say: 'Type 2 and press Enter.', expect: { cell: { address: 'A1', value: '2' } } }] }, r);
    expect(v.lesson.tour[0].name).toBe('Tabs');
    expect(v.lesson.tour[0].say).toBe('Each word opens a set of buttons.');
  });

  it('G6: a plan that leaves out the row of tabs or most groups is asked once more', () => {
    const els = [...map, { id: 'r1', role: 'tabs', name: 'Tabs', x: 234, y: 46, w: 400, h: 23 }, { id: 'p2', role: 'group', name: 'Font', x: 140, y: 80, w: 540, h: 100 }];
    const r = cleanLessonRequest(body({ kind: 'plan', question: undefined, screen: { app: 'soffice', title: 'U', w: 1280, h: 694, elements: els } })).req;
    expect(JSON.stringify(lessonMessages(r))).toContain('SEEN FIRST');
    const part = (name: string, ids: string[]) => ({ name, ids, say: `This is ${name}.` });
    const practice = [{ name: 'a', cell: 'A1', say: 'Click A1.', expect: { active: 'A1' } }, { name: 'b', cell: 'A1', say: 'Type 2 and press Enter.', expect: { cell: { address: 'A1', value: '2' } } }];
    const lean = { title: 'C', tour: [part('Name Box', ['a3']), part('Grid', ['a6']), part('Insert', ['t3'])], practice };
    expect(validateLesson(lean, r).error).toMatch(/leaves out what the person sees first: .*r1 "Tabs"/);
    expect(validateLesson(lean, r, { lastTry: true }).lesson.tour).toHaveLength(3);
    const full = { ...lean, tour: [part('Tabs', ['r1']), part('Clipboard', ['p1']), part('Font', ['p2']), ...lean.tour] };
    expect(validateLesson(full, r).lesson.tour).toHaveLength(6);
  });

  it('a plan may only use parts on the map; a part with no ids is dropped', () => {
    const r = req({ kind: 'plan', question: undefined });
    const part = (name: string, ids: string[], say = `This is ${name}.`) => ({ name, ids, say });
    const v = validateLesson({ title: 'Calc: sums', tour: [part('Tabs', ['t1', 't2', 't3', 't4']), part('Clipboard group', ['p1']), part('Name Box', ['a3']), part('Grid', ['a6']), part('Format menu', [], 'The Format menu is at the top.'), part('Ghost', ['zz1'])], practice: [{ name: 'Click A1', cell: 'A1', say: 'Click A1, at the top left.', expect: { active: 'A1' } }, { name: 'Type 5', cell: 'A1', say: 'Type 5 and press Enter.', expect: { cell: { address: 'A1', value: '5' } } }] }, r);
    expect(v.lesson.tour.map((t: { name: string }) => t.name)).toEqual(['Tabs', 'Clipboard group', 'Name Box', 'Grid']);
    expect(v.lesson.practice[0].say).toBe('Click A1.');
  });

  it('map: boxes from the vision model are checked and turned into pixels', () => {
    const r = cleanLessonRequest({ kind: 'map', task: 'map the app window', app: 'LibreOffice Calc', image: 'QUJD', w: 1280, h: 688, screen: { elements: map } }).req;
    expect(r.pic).toEqual({ w: 1280, h: 688 });
    expect(cleanLessonRequest({ kind: 'map', task: 'x', screen: { elements: [] }, w: 10, h: 10 }).error).toBeTruthy();   // no picture
    const v = validateLesson({ items: [
      { name: 'Clipboard', kind: 'group', box: [0, 80, 100, 300] },
      { name: 'Bold', kind: 'button', box: [220, 150, 230, 180] },
      { name: 'Password', kind: 'box', box: [0, 0, 100, 100] },     // never named
      { name: 'Nothing', kind: 'button', box: [5, 5, 5, 5] },        // no size
      { name: 'Odd', kind: 'weird', box: [10, 10, 40, 40] },          // kind made safe
    ] }, r);
    expect(v.lesson.items.map((i: { name: string }) => i.name)).toEqual(['Clipboard', 'Bold', 'Odd']);
    expect(v.lesson.items[0].box).toEqual({ x: 0, y: 55, w: 128, h: 151.4 });
    expect(v.lesson.items[2].kind).toBe('button');
    expect(lessonMessages(r)[0].content).toContain('NOT already in KNOWN');
  });

  it('the route: the picture of the app (map) starts the lesson\'s task; the plan after it costs nothing more', async () => {
    const postTo = async (ctx: ReturnType<typeof ctxWith>, b: Record<string, unknown>) => {
      const res = fakeRes();
      await helperRoutes({ method: 'POST', headers: { host: 'h' }, socket: { remoteAddress: '1.2.3.10' }, body: b }, res, new URL('http://h/api/helper/lesson'), ctx);
      return { res, json: JSON.parse(res.body) };
    };
    const plan = { title: 'Calc', tour: ['File', 'Home', 'Clipboard', 'Layout', 'Name Box'].map((n, i) => ({ name: n, ids: [map.find((e) => e.name === n)!.id], say: `This is ${n} ${i}.` })), practice: [{ name: 'a', cell: 'A1', say: 'Click A1.', expect: { active: 'A1' } }, { name: 'b', cell: 'A1', say: 'Type 2 and press Enter.', expect: { cell: { address: 'A1', value: '2' } } }], recap: 'ok' };
    const ctx = ctxWith(['{"items":[{"name":"Clipboard","kind":"group","box":[0,80,100,300]}]}', JSON.stringify(plan)]);
    const m = await postTo(ctx, { kind: 'map', task: 'map the app window', app: 'LibreOffice Calc', image: 'QUJD', w: 1280, h: 688, screen: { elements: map } });
    expect(m.res.status).toBe(200);
    expect(m.json.items).toHaveLength(1);
    const p = await postTo(ctx, { kind: 'plan', task: 'teach me calc sums', app: 'LibreOffice Calc', taskId: m.json.taskId, screen: { app: 'soffice', title: 'Untitled 1', w: 1280, h: 694, elements: map } });
    expect(p.res.status).toBe(200);
    expect(p.json.tour).toHaveLength(5);
    expect(ctx.calls).toHaveLength(1);       // one class for the whole lesson
  });
});
