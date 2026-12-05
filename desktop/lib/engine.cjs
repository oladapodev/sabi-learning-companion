// The engine behind APP_CONTRACT.md: every `window.sabi.call` the interface makes lands in `call()`, and every
// change goes out as a `state` or `task` event. Electron-free, so the whole loop runs in tests with fakes
// (desktop/tests/engine.test.cjs) and in a dry run on a virtual display (desktop/scripts/contract-check.cjs).
//
// One task: open the app it names, then observe -> choose -> locate -> show -> act -> check, one step at a time,
// until the brain says done or 25 steps. "Do one step" waits for OK before acting; "Show me" never acts.
const { matchApp, windowMatchesApp, looksLikeWeb, isSystemWindow, isBrowserApp, addressIn, looksLikeQuestion } = require('./apps.cjs');
const { centre, spaces, inside } = require('./locate.cjs');
const { locateOnScreen } = require('./vision.cjs');
const { expectedChange } = require('./expected-change.cjs');
const { SPEED, STOP_KEYS, appOnList } = require('./settings.cjs');
const { goodList, appWindowRect, elementOnScreen, cropFor, masksFor, needPicture, fillsWorkArea, ringRect } = require('./look.cjs');
const { appHints, seesLine, mayLeaveUnchanged, actionKey } = require('./judge.cjs');
const { wantsLesson, refusedInLesson, union, orderParts, activeCell, judgePractice, lessonPublic, lessonForHistory } = require('./teach.cjs');
const { createPicker } = require('./pick.cjs');
const { createMapper } = require('./mapper.cjs');
const { placeWords: placeInMap, placeSentence, namedQuestion, findByName, mapForBrain, frameOf, phrases, mapLogLine } = require('./screenmap.cjs');
const { NO_TELEMETRY, REASONS, appKind } = require('./telemetry.cjs');
/** A reason code from the one list (lib/telemetry.cjs REASONS); a typo throws in tests instead of sending nonsense. */
const R = new Proxy({ ...REASONS }, { get: (o, k) => { if (!(k in o)) throw new Error(`unknown reason code ${String(k)}`); return k; } });
/** A plain failure the person sees, with the fixed code that is reported instead of the sentence. */
const fail = (message, code) => Object.assign(new Error(message), { plain: true, code });

const MAX_STEPS = 25;
const KIND = { click: 'click', type: 'type', key: 'key', scroll: 'scroll', open: 'open', wait: 'wait', ask: 'ask', done: 'done', answer: 'done' };
const MEMORY = 5;                 // B4: the last tasks of this session the planner hears about
// B5: a question that hands Sabi's own work to the person ("Please click the address bar and type it yourself")
const HANDS_ON = /\b(please|kindly|can you|could you|would you|you (?:need|have) to|you should|you must)\b[^.?!]{0,40}\b(click|tap|press|type|enter|select|drag|scroll|switch to|bring|open|focus|check|look at)\b|\byourself\b/i;
const DATE_TIME = /\b(date|time|start|end|from|until|day|month|year|hour|minute|when)\b/i;
const DATE_TIME_VALUE = /^\s*(\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|\d{1,2}:\d{2}(\s?[ap]m)?)\s*$/i;
const WORD = { click: 'Click', type: 'Type', key: 'Press', scroll: 'Scroll', open: 'Open' };
const ENDED = ['done', 'stopped', 'error'];
const MODES = ['auto', 'step', 'show', 'teach'];
// Teach me: the big parts of a window the reader lists as one element each (never pressed)
const LANDMARK_ROLES = new Set(['menubar', 'toolbar', 'statusbar', 'grid', 'tablist', 'document']);
const CONTAINER_ROLES = /^(root pane|panel|filler|frame|window|scroll pane|viewport|layered pane|split pane|section|grouping|unknown)$/;
const PRESSABLE = new Set(['button', 'link', 'menuitem', 'tab', 'option', 'switch', 'checkbox', 'radio', 'cell', 'textbox', 'combobox', 'spinbutton', 'password']);
const CHECK_MS = { slow: 1800, normal: 1300, fast: 900 };
const PERM_TIMEOUT_MS = 120000;   // the system's permission window: after this Sabi gives up and comes back
const PERM_SLOW_MS = 900;         // a restore that takes longer than this is showing the system's window

class Stopped extends Error { constructor() { super('stopped'); this.stopped = true; } }

/** A short fingerprint of a screen list: when it changes, something happened. */
const listKey = (s) => !s ? '' : JSON.stringify([s.title, s.popup, (s.elements || []).map((e) => [e.role, e.name, e.value, e.focused ? 1 : 0, e.enabled === false ? 0 : 1, e.expanded ? 1 : 0])]);
const sigDiff = (a, b) => (!a || !b || a.length !== b.length ? 0 : a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length);

function createEngine(d) {
  const {
    platform = process.platform, settings, history, control, reader, brain, ring = {}, emit = () => {},
    log = () => {}, replay = { record() {} }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now,
    tokenFile = null, browserApi = {}, selfWindows = () => [], stepAside = () => {}, displayFor = null, cursor = null,
    browserSurface = null, isSelf = () => false,
    // E1: every Sabi window out of the way while the system asks, and back after (main.cjs)
    beforePermission = () => {}, afterPermission = () => {},
    // E6: read a step's words out loud (main.cjs plays the server's /api/tts)
    speak = null,
    hasToken = () => false,
    // G3: the text reader that runs on this computer (lib/ocr.cjs); null = words from the vision model only
    ocr = null,
    // usage and error reports (lib/telemetry.cjs): names, counts, timings and fixed codes, never the task's words
    telemetry = NO_TELEMETRY, version = null,
  } = d;
  const perms = { see: 'needed', control: 'needed', point: ring.canShow?.() === false ? 'unavailable' : 'ok' };
  let run = null;            // the running task (internal)
  let lastTask = null;       // the last task shown (contract Task)
  let installed = null;      // installed apps, cached
  let lastFocus = null;      // the last window the person used that is not Sabi
  let seq = 0;
  let last = null;           // timings of the last task, for the live check and the report
  const memory = [];         // B4: the last few tasks of this session (text, app, result, address, answer)
  const picker = createPicker({ ring, log });   // Teach me: "What is this?" catches one click on the ring window
  const mapper = createMapper({ control, ocr, brain, log, now });   // G2/G3: the screen map of the app window

  // ---------------------------------------------------------------- state and events
  const state = () => ({
    platform, settings: settings.public(), perms: { ...perms }, task: lastTask ? copy(lastTask) : null, history: history.list(),
    browser: { on: settings.get().browserOn, imported: settings.get().imported },
    shape: d.shape?.() || 'app', server: settings.get().server, version,
  });
  const copy = (t) => JSON.parse(JSON.stringify(t));
  const pushState = () => emit('state', state());
  const pushTask = () => { if (lastTask) emit('task', copy(lastTask)); };

  async function init({ restore = true } = {}) {
    const p = await control.ping().catch(() => ({ ok: false }));
    if (!p.ok) { perms.see = perms.control = 'unavailable'; }
    else if (!p.dry && p.portal === false && p.ydotool === false) { perms.see = perms.control = 'unavailable'; }
    else if (p.path === 'portal' || p.path === 'ydotool' || (p.dry && p.path === 'dry' && p.session)) { perms.see = perms.control = 'ok'; }
    control.events?.on('session', (m) => { if (m.status === 'closed') { perms.see = perms.control = 'needed'; log('control session closed by the system'); pushState(); } });
    control.events?.on('shortcut', (m) => { if (m.id === 'stop') stop('stop key'); });
    pushState();
    // the person said yes before: open the same session again from the restore token, without asking
    if (restore && perms.control === 'needed' && hasToken()) await restoreSession('start-up');
    return p;
  }

  // ---------------------------------------------------------------- permissions (E1)
  // ONE portal session gives both: pictures of the screen and the mouse and keyboard. The system shows its own
  // window to ask; while it does, no Sabi window may cover it (beforePermission), and everything comes back after
  // the answer, a timeout or a stop (afterPermission). The restore token means the person is asked once.
  let asking = null;          // the session request in flight (shared by perm.ask see + control)
  let refusedAt = 0;          // a "no" a moment ago: the second perm.ask of the same press does not ask again
  async function openSession({ why, quietFirst = false } = {}) {
    if (asking) return asking;
    asking = (async () => {
      let aside = false;
      const out = () => { if (!aside) { aside = true; try { beforePermission(); } catch (e) { log('step aside failed', e.message); } } };
      // a silent restore should answer at once; when it does not, the system is showing its window
      const slow = quietFirst ? setTimeout(out, PERM_SLOW_MS) : null;
      if (!quietFirst) out();
      replay.record('permission', { asked: true, why });
      let timer = null;
      const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ status: 'timeout' }), PERM_TIMEOUT_MS); });
      try {
        const r = await Promise.race([control.startSession(tokenFile), timeout]);
        if (r.status === 'timeout') control.cancelSession?.().catch?.(() => {});
        return r;
      } finally {
        clearTimeout(timer); if (slow) clearTimeout(slow);
        if (aside) { try { afterPermission(); } catch (e) { log('restore windows failed', e.message); } }
        asking = null;
      }
    })();
    return asking;
  }
  function applySession(r) {
    const status = r.status === 'ok' ? 'ok' : r.status === 'unavailable' ? 'unavailable' : 'needed';
    perms.see = perms.control = status;
    if (r.status === 'refused' || r.status === 'cancelled' || r.status === 'timeout') refusedAt = now();
    replay.record('permission', { answer: r.status, path: r.path || null });
    log(`control session: ${r.status} (${r.path || r.error || '-'})`);
    pushState();
    if (status === 'ok' && !r.dry && r.path === 'portal' && platform === 'linux' && !stopKeyBound) {
      // the stop key through the system, so it works while another app has the keyboard (the system may ask once)
      stopKeyBound = true;
      control.bindStopKey?.(STOP_KEYS[settings.get().stopKey]?.gnome).then((b) => log('stop key through the system:', b.status || b.error)).catch(() => {});
    }
    return status;
  }
  let stopKeyBound = false;
  /** Opens the session again from the restore token. Never throws; true when Sabi may see and act. */
  async function restoreSession(why) {
    if (perms.control === 'ok') return true;
    if (perms.control === 'unavailable' || !hasToken()) return false;
    const r = await openSession({ why, quietFirst: true }).catch((e) => ({ status: 'error', error: e.message }));
    applySession(r);
    return perms.control === 'ok';
  }
  const PERM_WORDS = {
    refused: 'Your computer did not allow it, so Sabi cannot see or use this computer yet. Press Allow again when you are ready, then choose Share (or Allow) in the window your computer shows.',
    cancelled: 'Sabi stopped asking your computer. Press Allow again when you are ready.',
    timeout: 'Your computer did not answer in time. Press Allow again, then answer the window your computer shows.',
    unavailable: 'Sabi cannot use the mouse and keyboard on this computer yet.',
  };
  async function askPerm(kind) {
    if (kind === 'point') { perms.point = ring.canShow?.() === false ? 'unavailable' : 'ok'; pushState(); telemetry.track('perm_result', { kind, status: perms.point, ms: 0 }); return { status: perms.point }; }
    if (kind !== 'see' && kind !== 'control') throw new Error('Sabi does not know that permission.');
    if (perms[kind] === 'unavailable') return { status: 'unavailable' };
    if (perms.control === 'ok') return { status: 'ok' };
    // the page asks "see" then "control" in one press: after a "no" the second one does not ask again
    if (now() - refusedAt < 4000) throw new Error(PERM_WORDS.refused);
    const t0 = now();
    const r = await openSession({ why: kind });
    const status = applySession(r);
    telemetry.track('perm_result', { kind, status: status === 'ok' ? 'ok' : r.status === 'timeout' ? 'timeout' : status === 'unavailable' ? 'unavailable' : 'refused', ms: now() - t0 });
    if (status === 'ok') return { status };
    throw new Error(PERM_WORDS[r.status] || PERM_WORDS[status] || 'Your computer did not allow it. Press Allow again when you are ready.');
  }
  function focusChanged(win) {
    if (!win || isSelf(win) || isSystemWindow(win)) return;
    lastFocus = win;
  }

  async function apps() {
    if (installed) return installed;
    const r = await control.apps();
    installed = r.ok ? r.apps : [];
    return installed;
  }

  // ---------------------------------------------------------------- task bookkeeping
  function newTask(text, mode) {
    return { id: `t${now().toString(36)}${(++seq).toString(36)}`, text, mode, app: null, status: 'starting', steps: [], question: null, error: null, startedAt: now(), endedAt: null, sees: null, answer: null, lesson: null };
  }
  const check = (r) => { if (!r || r.stopped || run !== r) throw new Stopped(); };
  function setStatus(r, status) { check(r); r.task.status = status; pushTask(); }
  function addStep(r, step) {
    check(r);
    const s = { n: r.task.steps.length + 1, say: step.say, kind: step.kind, target: step.target ?? null, status: step.status || 'doing', ms: null, saw: step.saw ?? null };
    r.task.steps.push(s); pushTask();
    if (step.kind !== 'look') say(r, step.say);
    return s;
  }
  function endStep(r, s, status, t0) { s.status = status; s.ms = t0 != null ? now() - t0 : s.ms; if (run === r) pushTask(); }

  /** Waits for the person: resolves with { kind } from task.ok / skip / did / again / answer, or a change seen. */
  function waitFor(r, allowed) {
    return new Promise((resolve, reject) => { r.waiter = { allowed, resolve, reject }; });
  }
  function reply(kind, extra = {}) {
    const r = run; if (!r || !r.waiter) return false;
    const w = r.waiter; if (!w.allowed.includes(kind)) return false;
    r.waiter = null; w.resolve({ kind, ...extra }); return true;
  }
  /**
   * Asks the person. kind 'yesno' (default) resolves true/false; kind 'text' resolves { yes, text } (text is what
   * they typed, '' when they only pressed Yes). A mode change resolves with { kind: 'mode' }.
   */
  async function question(r, text, extra = {}) {
    check(r);
    const kind = extra.kind === 'text' ? 'text' : 'yesno';
    r.task.question = { text, kind }; r.task.status = 'asking'; pushTask();
    ring.send?.('clear');
    say(r, text);
    try {
      const a = await waitFor(r, ['answer', 'mode', ...(extra.allow || [])]);
      if (a.kind !== 'answer') return a;
      return kind === 'text' ? { yes: !!a.yes, text: typeof a.text === 'string' ? a.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '' } : !!a.yes;
    } finally { if (run === r) { r.task.question = null; if (r.task.status === 'asking') r.task.status = 'thinking'; } }
  }
  /** Reads Sabi's words out loud when the person turned the voice on. Never waits for it. */
  function say(r, text) {
    if (!speak || !settings.get().voice || !text || r?.spoken === text) return;
    if (r) r.spoken = text;
    try { Promise.resolve(speak(String(text).slice(0, 400))).catch(() => {}); } catch { /* no voice */ }
  }
  /** A sleep that ends at once on stop. */
  async function pause(r, ms) { const end = now() + ms; while (now() < end) { check(r); await sleep(Math.min(40, end - now())); } check(r); }

  function finish(r, status, error = null, code = null) {
    if (r.ended) return;
    r.ended = true;
    last = { timings: r.timings, launchMs: r.timing.launchMs ?? null, task: copy(r.task) };
    if (r.cursorTimer) clearInterval(r.cursorTimer);
    const t = r.task;
    for (const s of t.steps) if (s.status === 'doing') { s.status = status === 'done' ? 'done' : status === 'stopped' ? 'skipped' : 'failed'; }
    t.status = status; t.error = error; t.question = null; t.endedAt = now();
    if (picker.active) picker.cancel('end');
    if (r.lesson) { r.lesson.picking = false; if (status !== 'done') r.lesson.parts.forEach((p) => { if (p.status === 'now') p.status = 'todo'; }); t.lesson = lessonPublic(r.lesson); }
    ring.send?.('clear'); ring.hide?.();
    leaveNoEdit(r);
    history.add(t, { redact: r.typed || [], lesson: lessonForHistory(r.lesson) });
    memory.push({ text: t.text, app: t.app || '', result: status === 'done' ? 'done' : status === 'stopped' ? 'stopped' : 'error', url: r.url || '', answer: t.answer ? String(t.answer).replace(/\s+/g, ' ').slice(0, 160) : '' });
    while (memory.length > MEMORY) memory.shift();
    replay.record('end', { how: status, steps: t.steps.length, ms: t.endedAt - t.startedAt });
    log(`[task] end: ${status}, ${t.steps.length} steps, ${t.endedAt - t.startedAt} ms${t.app ? `, app ${t.app}` : ''}${error ? ` (${String(error).slice(0, 80)})` : ''}${code ? ` [${code}]` : ''}`);
    reportEnd(r, status, code);
    if (run === r) run = null;
    pushTask(); pushState();
  }

  /** task_ended (and lesson_ended): counts, timings and a fixed code; never the task's words or what was typed. */
  function reportEnd(r, status, code) {
    const t = r.task;
    const thinks = r.plannerMs || [];
    telemetry.track('task_ended', {
      mode: t.mode, result: status, steps: t.steps.length, failedSteps: t.steps.filter((s) => s.status === 'failed').length,
      ms: t.endedAt - t.startedAt, app: r.appName, pictures: r.pictures || 0,
      plannerMs: thinks.length ? Math.round(thinks.reduce((a, b) => a + b, 0) / thinks.length) : undefined,
      realInput: !!r.usedReal, reason: status === 'error' ? code || 'other' : undefined,
    });
    const L = r.lesson;
    if (L) {
      telemetry.track('lesson_ended', {
        result: status, reached: Math.min(L.parts.length, (r.reached ?? -1) + 1), of: L.parts.length, picks: r.picks || 0,
        questions: r.questions || 0, seen: r.seen || 0, ms: now() - (r.lessonT0 || t.startedAt),
      });
    }
  }
  /** A step that failed: the step's kind and a fixed code (step_failed). */
  function stepFailed(r, kind, code) { telemetry.track('step_failed', { kind, reason: code, app: r.appName }); }
  /** endStep(..., 'failed') plus the report. */
  function failStep(r, s, code, t0) { endStep(r, s, 'failed', t0); stepFailed(r, s.kind, code); }

  function stop(reason = 'button') {
    const r = run; if (!r) return false;
    if (picker.active) picker.cancel('stop');
    r.stopped = true;
    r.abort.abort();
    control.releaseAll().catch(() => {});
    if (asking) control.cancelSession?.()?.catch?.(() => {});
    replay.record('stop', { reason });
    const w = r.waiter; r.waiter = null; w?.reject(new Stopped());
    finish(r, 'stopped');
    return true;
  }

  // ---------------------------------------------------------------- seeing (E3)
  // The accessibility list first, no picture. A picture only when needPicture() says so, and only of the app's
  // window (never the whole screen, never Sabi's windows, never the top bar or dock).
  async function readList(r, target) {
    if (!target) return { ok: false, error: 'no window' };
    const snap = await (r.surface ? r.surface.snapshot() : reader.snapshot(target.window, { pid: target.pid, title: target.title })).catch((e) => ({ ok: false, error: e.message }));
    // keep the window's title fresh: browsers change it while a page loads, and the reader finds windows by it
    if (!r.surface && snap?.ok && snap.window === target.window && snap.title && snap.title !== target.title) target.title = snap.title;
    return snap;
  }
  function frameFor(snap) {
    // the GNOME add-on's window rectangle, only when the person installed it
    return d.windowFrame ? d.windowFrame(snap) : null;
  }
  /** Where the app's window is (L), or null. Updates r.win. */
  function windowOf(r, snap) {
    if (r.surface) { r.win = null; return null; }
    const w = appWindowRect({ snap, addonFrame: snap?.ok ? frameFor(snap) : null, fitted: r.fitted });
    if (w || snap?.ok) r.win = w;
    return r.win;
  }
  /**
   * B6: the window of an app that gives no list. Sabi may take a picture of it only when it is sure which window
   * it is and that nothing covers it: an X11 (XWayland) window of that app that is the active one has a real
   * screen place. A native Wayland window of an app that gives no list has no place Sabi can check (GNOME does
   * not tell other programs where windows are), so no picture is taken and the planner is told why.
   */
  async function noListWindow(r, target) {
    const x = await x11WindowOf(target);
    if (x?.active && x.w > 0 && x.h > 0) { r.win = { rect: { x: x.x, y: x.y, w: x.w, h: x.h }, how: 'x11' }; r.noListWhy = null; return r.win; }
    r.win = null;
    r.noListWhy = x ? `${target.app} is not the active window` : `${target.app} does not let Sabi read it and Sabi cannot be sure where its window is. To let Sabi read it, close ${target.app} and ask again: Sabi then starts it itself`;
    return null;
  }
  /** A picture of the app's window only. Returns { shot } or { shot: null, why }. */
  async function windowPicture(r, opts = {}) {
    const s = settings.get();
    if (!r.win?.rect) {
      if (s.windowOnly || r.target?.noList) return { shot: null, why: r.noListWhy || 'Sabi does not know where the window is' };
      const shot = await control.shot({ maxWidth: 1280, quality: 70, mask: selfMask(null), ...opts });
      return { shot: shot?.ok ? shot : null, crop: null };
    }
    const disp = display(r.win.rect);
    const mon = control.info.monitor || { w: Math.round(disp.bounds.width * (disp.scaleFactor || 1)), h: Math.round(disp.bounds.height * (disp.scaleFactor || 1)) };
    const crop = cropFor(r.win.rect, disp, mon);
    if (!crop) return { shot: null, why: 'the window is not on the screen Sabi can see' };
    const shot = await control.shot({ maxWidth: Math.min(1280, crop.w), quality: 70, crop, mask: selfMask(disp), ...opts });
    return { shot: shot?.ok ? shot : null, crop };
  }
  /** Read the app. `want`: { mustSee, notInList, needPlace } asks for a picture when the rules allow one. */
  async function observe(r, target, want = {}) {
    const t0 = now();
    if (target?.noList && target.appInfo) {
      // a slow app (LibreOffice, Calendar on a busy computer) may show its window after Sabi stopped waiting:
      // as soon as a window of it is in the list, Sabi reads that window
      const ws = await windowsOf(target.appInfo).catch(() => []);
      const w = ws.find((x) => x.active) || ws[0];
      if (w) { Object.assign(target, w, { noList: false }); log(`${target.appInfo.name} shows its window now`); await settleList(r, target, 2000); }
    }
    const snap = target?.noList ? { ok: false, error: 'not readable', app: target.app } : await readList(r, target);
    check(r);
    if (target?.noList) await noListWindow(r, target);
    else windowOf(r, snap);
    const s = settings.get();
    const decision = r.surface ? { picture: false, why: 'Sabi reads its own browser' } : needPicture({
      snap, ...want, canSee: perms.see === 'ok', useVision: s.useVision, windowKnown: !!r.win?.rect, windowOnly: s.windowOnly,
    });
    let shot = null, why = target?.noList && !r.win ? (r.noListWhy || decision.why) : decision.why;
    if (decision.picture) {
      const p = await windowPicture(r).catch((e) => ({ shot: null, why: e.message }));
      shot = p.shot; if (!shot && p.why) why = p.why;
      if (shot) r.pictures = (r.pictures || 0) + 1;
      check(r);
    }
    const positions = snap.ok && snap.coords !== 'none' && !(snap.coords === 'window' && !r.win);
    return { snap, shot, positions, saw: shot ? 'picture' : snap.ok ? 'list' : null, why, blocked: !!decision.blocked && !shot, ms: now() - t0, at: now() };
  }

  /** The screen list in the brain's shape: positions inside the window (so "top right" means the window's). */
  function screenForBrain(obs, target) {
    const s = obs.snap;
    if (!s?.ok) return { app: target?.app || '', title: target?.title || '', elements: [], positions: false };
    const [fx, fy, fw, fh] = s.frame || [0, 0, 0, 0];
    // Some toolkits mark every button "not enabled" while their window does not have the keyboard (GTK 4 with no
    // focus): when (almost) all of them say so, the flag means nothing and would make the brain wait for ever.
    const pressable = s.elements.filter((e) => ['button', 'menuitem', 'link', 'tab'].includes(e.role));
    const blindEnabled = pressable.length >= 4 && pressable.filter((e) => e.enabled === false).length >= pressable.length * 0.9;
    const named = appHints(s);
    const elements = named.slice(0, 150).map(({ actions, ...e }) => {
      const out = s.coords === 'screen' ? { ...e, x: e.x - fx, y: e.y - fy } : { ...e };
      if (blindEnabled) delete out.enabled;
      return out;
    });
    return { app: s.app, title: s.title, url: s.url, popup: s.popup, w: fw || undefined, h: fh || undefined, positions: s.coords !== 'none', elements, sees: seesLine(s, named) };
  }

  // ---------------------------------------------------------------- finding the thing (L = logical screen pixels)
  async function locateThing(r, obs, action, el) {
    const t0 = now();
    if (r.surface) {
      const spot = el ? await r.surface.spotFor(el, obs.snap).catch(() => null) : null;
      return { rect: spot?.kind === 'screen' ? spot.rect : null, how: spot ? 'page' : 'none', ms: now() - t0 };
    }
    if (el) {
      const rect = elementOnScreen(el, obs.snap, r.win);
      if (rect) return { rect, how: obs.snap.coords === 'screen' ? 'list' : `list+${r.win?.how || 'window'}`, ms: now() - t0 };
    }
    // not placed by the list: a picture of the window, only when the rules allow it
    const what = action.where || (el ? describeForPicture(el, obs.snap) : null);
    const s = settings.get();
    const decision = needPicture({ snap: obs.snap, notInList: !el, needPlace: !!el, canSee: perms.see === 'ok', useVision: s.useVision, windowKnown: !!r.win?.rect, windowOnly: s.windowOnly });
    if (!what || !decision.picture || !brain.locate) return { rect: null, how: decision.blocked ? 'no-window' : 'none', why: decision.why, ms: now() - t0 };
    const disp = display(r.win?.rect || null);
    // the other controls of the window, so the model does not take a look-alike (the "×" key and the close "✕")
    const others = el ? (obs.snap.elements || []).filter((e) => e !== el && e.name && PRESSABLE.has(e.role) && e.name !== el.name).slice(0, 30).map((e) => SYMBOL[e.name] || e.name) : [];
    const ask = (body) => brain.locate({ ...body, others, taskId: r.taskId }, r.abort.signal);
    const mon = control.info.monitor || obs.shot?.monitor;
    const crop = r.win?.rect && mon ? cropFor(r.win.rect, disp, mon) : null;
    if (!crop && s.windowOnly) return { rect: null, how: 'no-window', ms: now() - t0 };
    // one pass on a full-size picture is the most accurate (desktop/proofs/locate-result-*.json); two passes
    // (coarse, then a zoomed crop of the same frame) only when the window is too big to send at full size
    const monW = crop?.w || mon?.w || 1920;
    const maxWidth = Math.min(1920, Math.round(monW));
    const passes = monW > 1920 * 1.3 ? 2 : 1;
    const reuse = obs.shot && crop && obs.shot.region && obs.shot.region.x === crop.x && obs.shot.region.y === crop.y && obs.shot.w >= Math.min(crop.w, 1920) ? obs.shot : null;
    const res = await locateOnScreen({ control, ask, target: what, shot: reuse, crop: crop || undefined, mask: selfMask(disp), passes, maxWidth, taskId: r.taskId });
    check(r);
    r.sawPicture = true;
    if (!res.box) return { rect: null, how: 'vision-miss', ms: now() - t0, saw: 'picture' };
    const L = spaces(disp, res.monitor || mon || control.info.monitor).toL(res.box);
    return { rect: L, how: `vision-${res.passes}${res.sure === false ? '-unsure' : ''}`, sure: res.sure !== false, ms: now() - t0, saw: 'picture' };
  }
  function display(rect) {
    const p = rect ? centre(rect) : null;
    const disp = displayFor ? displayFor(p) : { bounds: { x: 0, y: 0, width: control.info.monitor?.w || 1280, height: control.info.monitor?.h || 720 }, scaleFactor: 1 };
    return disp.workArea ? disp : { ...disp, workArea: disp.bounds };
  }
  function toM(rectL) { return spaces(display(rectL), control.info.monitor).toM(rectL); }
  /** Sabi's own windows in monitor pixels: blacked out in every picture, so the model never reads Sabi's words. */
  function selfMask(disp) {
    const dd = disp || display(null);
    return masksFor(selfWindows(), dd, control.info.monitor || { w: dd.bounds.width * (dd.scaleFactor || 1), h: dd.bounds.height * (dd.scaleFactor || 1) });
  }

  // ---------------------------------------------------------------- fitting the app (E3: know where it is)
  /**
   * With settings.fitApp, a native Wayland app whose place on the screen is unknown is made to fill the work
   * area, so its window IS the work area and its in-window positions map to the screen exactly. First its own
   * Maximize button through the accessibility service (quiet, no mouse); else Super+Up through the control
   * session when real input is allowed. Then checked: the window size must match the work area.
   */
  async function fitApp(r, target, { ask = true, askText = null, askFirst = false } = {}) {
    const s = settings.get();
    if (!s.fitApp || r.surface || !target) return null;
    const t0 = now();
    const snap = await readList(r, target);
    check(r);
    if (!snap.ok || snap.coords === 'screen' || frameFor(snap)) { windowOf(r, snap); return null; }
    const disp = display(null);
    const wa = disp.workArea;
    const fitted = (ok, how) => telemetry.track('fit_app', { ok, how, ms: now() - t0 });
    if (fillsWorkArea(snap, wa)) { r.fitted = wa; windowOf(r, snap); log('the app already fills the screen'); fitted(true, 'already'); return 'already'; }
    const restore = (snap.elements || []).find((e) => e.role === 'button' && /^(restore|unmaximi[sz]e|restore down)$/i.test(e.name || ''));
    const max = (snap.elements || []).find((e) => e.role === 'button' && /^maximi[sz]e$/i.test(e.name || '') && (e.actions || []).length);
    let how = null;
    if (restore) how = 'already';
    else if (max && (!askFirst || r.realAllowed || (await question(r, askText || 'May Sabi make the app fill the screen?')) === true)) {
      if (askFirst) r.realAllowed = true;
      const res = await reader.act(max.id, 'press').catch(() => ({ ok: false }));
      if (res.ok) how = 'its Maximize button';
    }
    // GNOME shows only a Close button by default: then Super+Up (the system's own "fill the screen"), through the
    // control session, only when real input is allowed and only when the app's window is the active one, so it can
    // never act on another window
    if (!how && perms.control === 'ok' && s.realInput !== 'no' && !d.selfFocused?.()) {
      const active = (await windowsOf(null)).find((w) => w.window === target.window || (w.pid === target.pid && w.title === target.title));
      const allowed = ask ? () => realInputOk(r, askText) : async () => s.realInput === 'yes' || !!r.realAllowed;
      if (active?.active && await allowed()) {
        check(r);
        r.lastKey = { key: 'Super+Up', at: now() }; r.lastInputAt = now();
        const res = await control.key('Super+Up').catch(() => ({ ok: false }));
        if (res.ok) { how = 'Super+Up'; r.usedReal = true; }
      } else if (!active?.active) log('the app is not the active window: Sabi does not press Super+Up');
    }
    if (!how) { log('could not make the app fill the screen'); fitted(false, 'none'); return null; }
    const howCode = how === 'Super+Up' ? 'super_up' : how === 'already' ? 'already' : 'button';
    for (let i = 0; i < 15; i++) {
      await pause(r, 100);
      const s2 = await readList(r, target);
      check(r);
      if (fillsWorkArea(s2, wa)) {
        r.fitted = wa; windowOf(r, s2);
        log(`the app fills the screen (${how}) in ${now() - t0} ms`);
        fitted(true, howCode);
        return how;
      }
    }
    log(`asked the app to fill the screen (${how}), but its size did not match the work area`);
    fitted(false, howCode);
    return null;
  }

  // ---------------------------------------------------------------- pointing (E4)
  function showRing(rect, label, kind) {
    if (!rect || perms.point !== 'ok') return false;
    const disp = display(rect);
    const p = settings.get().pointer;
    ring.show?.(disp);
    ring.send?.('style', { color: p.color, size: p.size, ring: p.ring });
    ring.send?.('ring', { ...ringRect(rect, disp), label, kind });
    return true;
  }

  // ---------------------------------------------------------------- acting
  async function realInputOk(r, askText = null) {
    const pref = settings.get().realInput;
    if (pref === 'no') return false;
    if (pref === 'yes' || r.realAllowed) return true;
    // B5: asked once per task, as a plain yes/no; the answer holds for the rest of the task
    const yes = await question(r, askText || `This needs the real mouse and keyboard. May I use them for this task? You can press ${settings.get().stopKey} or Stop at any time.`);
    if (yes === true) { r.realAllowed = true; return true; }
    r.realRefused = true;
    return false;
  }
  async function typeText(r, text) {
    (r.typed ||= []).push(text);
    // in small pieces, so Stop is never stuck behind a long text
    const pace = SPEED[settings.get().speed]?.charMs || 0;
    for (let i = 0; i < text.length; i += pace ? 1 : 12) {
      check(r);
      const res = await control.type(text.slice(i, i + (pace ? 1 : 12)));
      if (!res.ok) return res;
      if (pace) await sleep(pace);
    }
    return { ok: true };
  }
  const obs0 = (r) => r.lastObs || null;
  /**
   * B5d: is the keyboard in the app Sabi works in? The owner's Ctrl+L went nowhere: the person had typed an
   * answer into Sabi's bar, Sabi took the keyboard away from its bar, and the key was sent while no window of
   * Firefox had it. Now keys are sent only when the app's own window is the active one.
   */
  async function keyboardIn(r, target) {
    if (d.selfFocused?.()) {
      d.unfocusSelf?.();
      for (let i = 0; i < 8 && d.selfFocused?.(); i++) await pause(r, 50);
      if (d.selfFocused?.()) return { ok: false, why: "Sabi's own window had the keyboard, so the keys were not sent" };
    }
    const name = target?.app || 'the app';
    if (!target) return { ok: false, why: 'there is no app to send the keys to, so they were not sent' };
    if (target.noList) {
      const x = await x11WindowOf(target);
      return x?.active ? { ok: true } : { ok: false, why: `Sabi cannot tell whether ${name} has the keyboard, so the keys were not sent` };
    }
    for (let i = 0; i < 6; i++) {
      const w = (await windowsOf(null)).find((v) => v.window === target.window || (v.pid === target.pid && v.title === target.title));
      if (w?.active) return { ok: true };
      if (!w) break;
      await pause(r, 100);
    }
    return { ok: false, why: `${name} did not have the keyboard, so the keys were not sent` };
  }
  /** The X11 (XWayland) window of an app Sabi cannot read: by window class or program. Only X11 windows have a
   *  place Sabi can trust without the accessibility list. */
  async function x11WindowOf(target) {
    const app = target?.appInfo;
    if (!app || !control.x11Windows) return null;
    const res = await control.x11Windows().catch(() => null);
    if (!res?.ok) return null;
    const keys = [app.wm, app.exec, String(app.id || '').replace(/\.desktop$/, '').split('.').pop()].filter((k) => k && k.length >= 3).map((k) => k.toLowerCase());
    const mine = res.windows.filter((w) => (target.pid && w.pid === target.pid) || (w.cls && keys.some((k) => w.cls.toLowerCase().split(',').map((c) => c.trim().replace(/"/g, '')).includes(k))));
    return mine.find((w) => w.active) || mine[0] || null;
  }
  /**
   * T8: never type blind (the owner's sheet: "type A1" failed, then Sabi typed "into the box" anyway and the numbers
   * went down a diagonal). Text goes in only when the place for it is known to have the cursor: the named box after
   * Sabi put the cursor there (checked in a fresh list), or, with no name, a box (or a spreadsheet cell) the fresh
   * list shows has the cursor. Otherwise nothing is typed and the step fails.
   */
  async function typingTarget(r, el, pt, loc) {
    const target = r.target;
    const name = el?.name ? `"${el.name}"` : 'the box';
    const has = (snap) => {
      if (!snap?.ok) return false;
      const els = snap.elements || [];
      if (el.role === 'cell') return activeCell(snap) === el.name || els.some((e) => e.role === 'cell' && e.name === el.name && (e.focused || e.selected));
      return els.some((e) => e.focused && e.role === el.role && (e.name === el.name || (Math.abs(e.x - el.x) < 3 && Math.abs(e.y - el.y) < 3)));
    };
    if (el) {
      const first = await readList(r, target);
      check(r);
      if (!has(first)) {
        if (!pt) return { ok: false, why: `Sabi does not know where ${name} is on the screen, so it could not put the cursor there. Nothing was typed`, code: R.no_place };
        r.expectCursor = loc?.rect || null;
        const c = await control.click(Math.round(pt.x), Math.round(pt.y));
        if (!c.ok) return { ok: false, why: `Sabi could not click ${name}, so nothing was typed`, code: c.error === 'timeout' ? R.timeout : R.action_failed };
        let ok = false;
        for (let i = 0; i < 6 && !ok; i++) { await pause(r, i ? 120 : 80); ok = has(await readList(r, target)); }
        if (!ok) return { ok: false, why: `Sabi could not put the cursor in ${name}, so nothing was typed`, code: R.no_cursor };
      }
      return { ok: true, into: el };
    }
    if (target?.noList) return { ok: false, why: `Sabi cannot see which box has the cursor in ${target.app}, so nothing was typed`, code: R.no_cursor };
    const snap = await readList(r, target);
    check(r);
    const box = (snap?.elements || []).find((e) => e.focused && ['textbox', 'spinbutton', 'combobox'].includes(e.role) && !e.readonly);
    if (box) return { ok: true, into: box };
    const cell = snap?.ok && (snap.elements || []).some((e) => e.role === 'grid') ? activeCell(snap) : null;
    if (cell) return { ok: true, into: { role: 'cell', name: cell } };
    return { ok: false, why: 'no box in the app had the cursor, so nothing was typed. Name the box to type into (type with its id)', code: R.no_cursor };
  }
  /** After typing into a spreadsheet cell or a box with real keys, the app may still be "editing" it. */
  const editKind = (into, snap) => !!into && (into.role === 'cell' || /soffice|libreoffice/i.test(String(snap?.app || '')));
  /**
   * T8: a task never ends with a cell or a field left half-typed (the owner's E7 "=2+3*410" stayed in edit mode).
   * Escape, only when real input is allowed, the control session is there and the app has the keyboard.
   */
  function leaveNoEdit(r) {
    if (!r.editOpen || r.task.mode === 'teach') return;
    r.editOpen = false;
    const target = r.target;
    if (perms.control !== 'ok' || r.realRefused || !(settings.get().realInput === 'yes' || r.realAllowed)) return;
    (async () => {
      const w = (await windowsOf(null)).find((v) => v.window === target?.window || (v.pid === target?.pid && v.title === target?.title));
      if (!w?.active || d.selfFocused?.()) { log('left an edit open: the app does not have the keyboard, so no Escape'); return; }
      const res = await control.key('Escape');
      log(`Escape to leave the edit: ${res.ok ? 'sent' : res.error}`);
    })().catch(() => {});
  }
  /** Do the step. Returns { ok, how, error }. */
  async function act(r, action, el, loc) {
    // Teach me: Sabi never clicks, types, presses keys or scrolls in the app, whatever the planner says (in code)
    if (r.task.mode === 'teach' && refusedInLesson(action.type)) {
      log(`refused in a lesson: ${action.type}`);
      return { ok: false, refused: true, error: 'in a lesson Sabi does not click or type in the app', code: R.refused_by_rule };
    }
    r.stage = 'act';
    r.lastInputAt = now();
    if (r.surface) return r.surface.act(action, { charMs: 0, shouldStop: () => r.stopped, el });
    const pt = loc?.rect ? centre(toM(loc.rect)) : null;
    const canReal = perms.control === 'ok' && !r.realRefused;
    const needReal = action.type === 'key' || action.type === 'scroll' || (pt && action.type === 'click') || (action.type === 'type' && (pt || !el));
    const real = needReal && canReal ? await realInputOk(r) : false;
    check(r);
    if (real) r.usedReal = true;
    const noRealCode = R.not_allowed;
    // why Sabi cannot do it itself, in words for the step and the planner (B5: never "please do it yourself")
    const noReal = !needReal || real ? null : perms.control !== 'ok' ? 'Sabi has no permission to use the mouse and keyboard' : settings.get().realInput === 'no' ? 'the real mouse and keyboard are off in settings' : 'you said no to the real mouse and keyboard for this task';
    // keys and typing without a place go to whatever has the keyboard: only when that is the app (B5d)
    if (real && (action.type === 'key' || (action.type === 'type' && !pt))) {
      const k = await keyboardIn(r, r.target);
      if (!k.ok) return { ok: false, notSent: true, error: k.why, code: R.no_keyboard };
    }
    if (action.type === 'click') {
      if (pt && real) { r.expectCursor = loc.rect; const res = await control.click(Math.round(pt.x), Math.round(pt.y)); return { ...res, how: 'pointer' }; }
      // a text box: clicking it means putting the cursor in it
      if (el && ['textbox', 'spinbutton', 'password'].includes(el.role)) return { ...(await reader.act(el.id, 'focus')), how: 'accessibility' };
      if (el?.actions?.length) return { ...(await reader.act(el.id, 'press')), how: 'accessibility' };
      return { ok: false, error: noReal || 'it has no place on the screen and cannot be pressed quietly', person: true, code: noReal ? noRealCode : R.no_place };
    }
    if (action.type === 'type') {
      const when = isDateTimeBox(el);
      if (real) {
        const ready = await typingTarget(r, el, pt, loc);
        check(r);
        if (!ready.ok) return { ok: false, notSent: true, error: ready.why, code: ready.code };
        if (editKind(ready.into, obs0(r)?.snap)) r.editOpen = true;
        // B7: a date or time box takes its value on Tab, Enter or leaving it (GNOME Calendar): replace what is in
        // it (Ctrl+A in a one-line box), type with real keys, then Tab
        if (when && (pt || el?.focused)) { const a = await control.key('Ctrl+A'); if (!a.ok) return { ...a, how: 'keyboard' }; }
        const res = await typeText(r, action.text);
        if (res.ok && when) { r.lastKey = { key: 'Tab', at: now() }; const tab = await control.key('Tab'); return { ...tab, how: 'keyboard', committed: tab.ok }; }
        return { ...res, how: 'keyboard' };
      }
      // no keyboard: put the text into the box through the accessibility service (the named box, or the one with the cursor)
      const box = el || (!action.target ? (obs0(r)?.snap?.elements || []).find((e) => e.focused && ['textbox', 'spinbutton', 'combobox'].includes(e.role)) : null);
      if (box && ['textbox', 'spinbutton', 'combobox'].includes(box.role)) {
        (r.typed ||= []).push(action.text);
        const res = await reader.act(box.id, 'set_text', action.text);
        if (res.ok && isDateTimeBox(box)) {
          // quietly leave the box so the app takes the value (focus-out), by putting the cursor in the next box
          const els = obs0(r)?.snap?.elements || [];
          const next = els.slice(els.findIndex((e) => e.id === box.id) + 1).find((e) => ['textbox', 'spinbutton', 'combobox'].includes(e.role) && !e.readonly && e.enabled !== false);
          const left = next ? await reader.act(next.id, 'focus').catch(() => ({ ok: false })) : { ok: false };
          return { ...res, how: 'accessibility', committed: !!left.ok };
        }
        return { ...res, how: 'accessibility' };
      }
      return { ok: false, error: noReal || 'there is no text box to type into', person: true, code: noReal ? noRealCode : R.no_box };
    }
    if (action.type === 'key') {
      if (!real) return { ok: false, person: true, error: noReal, code: noRealCode };
      r.lastKey = { key: action.key, at: now() };
      if (/^(Enter|Tab|Shift\+Tab|Escape|Arrow(Up|Down|Left|Right))$/.test(action.key)) r.editOpen = false;
      return { ...(await control.key(action.key)), how: 'keyboard' };
    }
    if (action.type === 'scroll') {
      if (!real) return { ok: false, person: true, error: noReal, code: noRealCode };
      const f = r.win?.rect; const c = f ? centre(toM(f)) : null;
      return { ...(await control.scroll(action.direction === 'up' ? -3 : 3, c?.x, c?.y)), how: 'pointer' };
    }
    return { ok: false, error: 'not supported', code: R.not_supported };
  }

  /** Did something change after the step? Polls the list (and the picture when there is no list) for a short while. */
  async function checkChange(r, before, action, el, target) {
    r.stage = 'judge';
    const t0 = now(), limit = CHECK_MS[settings.get().speed] || 1300;
    const keyBefore = listKey(before.snap);
    let last = null;
    while (now() - t0 < limit) {
      await pause(r, now() - t0 < 300 ? 60 : 120);
      const obs = await observe(r, target, before.shot ? { mustSee: true } : {});
      last = obs;
      const expected = obs.snap.ok && before.snap.ok ? expectedChange(before.snap, obs.snap, action, el) : null;
      if (expected) return { changed: true, how: expected, obs, ms: now() - t0 };
      if (obs.snap.ok && listKey(obs.snap) !== keyBefore) return { changed: true, how: 'the screen list changed', obs, ms: now() - t0 };
      if (obs.shot && before.shot && sigDiff(obs.shot.sig, before.shot.sig) > 2.5) return { changed: true, how: 'the picture changed', obs, ms: now() - t0 };
      if (!obs.snap.ok && before.snap.ok) return { changed: true, how: 'the window changed', obs, ms: now() - t0 };
    }
    return { changed: false, obs: last, ms: now() - t0 };
  }

  // ---------------------------------------------------------------- windows and apps
  async function windowsOf(app) {
    const l = await reader.list().catch(() => ({ ok: false }));
    return l.ok ? l.windows.filter((w) => !isSelf(w) && !isSystemWindow(w) && (!app || windowMatchesApp(w, app))) : [];
  }
  /** The installed apps that have a window now (names only), for questions like "what is open?" (B3). */
  async function runningNames() {
    const ws = await windowsOf(null);
    const list = installed || [];
    const names = ws.map((w) => list.find((a) => windowMatchesApp(w, a))?.name || w.app).filter(Boolean);
    return [...new Set(names)].slice(0, 40);
  }
  /**
   * Waits (bounded) for the app's window: polls the window list, which costs a few ms each time. Returns at once
   * when a new window appears or a window that was there becomes the active one (a running app showed itself).
   * `settle`: after this long any window of the app will do.
   */
  async function waitWindow(r, app, before, ms = 10000, alive = () => true, settle = 1500) {
    const t0 = now();
    const known = new Map(before.map((w) => [w.window, w.active]));
    while (now() - t0 < ms && alive()) {
      const ws = await windowsOf(app);
      check(r);
      const fresh = ws.find((w) => !known.has(w.window));
      const raised = ws.find((w) => w.active && known.get(w.window) === false);
      if (fresh || raised) return fresh || raised;
      if (ws.length && now() - t0 > settle) return ws.find((w) => w.active) || ws[0];
      await pause(r, 100);
    }
    return null;
  }
  /**
   * A window that has just appeared often has no controls in the list yet (a browser builds its list after its
   * window shows). Wait for the first ones, briefly, so the planner does not see an empty window.
   */
  async function settleList(r, win, ms = 3000) {
    const t0 = now();
    while (now() - t0 < ms) {
      const snap = await readList(r, win);
      check(r);
      if (snap.ok && (snap.elements || []).some((e) => e.name && e.role !== 'label')) return snap;
      await pause(r, 150);
    }
    log(`the window of ${win.app} shows no controls after ${ms} ms`);
    return null;
  }
  /** Is the app running (process list), whatever the accessibility list says? null when Sabi cannot tell. */
  async function isRunning(app) {
    if (!control.running) return null;
    const res = await control.running(app.id).catch(() => null);
    return res?.ok ? { running: !!res.running, pids: res.pids || [] } : null;
  }
  /**
   * Opens an app (B1), or an address in a browser (B2, `uri`), the way the shell does: through its desktop entry,
   * with accessibility on. Success is judged by more than the accessibility list: a new or raised window, else
   * the launcher's own answer and the process list. An app that runs but does not show itself to the
   * accessibility service is still open: Sabi goes on with pictures of its window (target.noList).
   */
  async function openApp(r, app, say, { uri = null } = {}) {
    const t0 = now();
    r.stage = 'open';
    r.appName = app.name;   // the desktop entry's display name: the only app detail reported
    const opened = (ok, how) => telemetry.track('open_app', { ok, ms: now() - t0, how, kind: appKind(app) });
    const host = uri ? hostOf(uri) : null;
    const s = addStep(r, { say: say || (uri ? `I am opening ${host} in ${app.name}.` : `I am opening ${app.name}.`), kind: 'open', target: uri ? host : app.name });
    r.task.app = app.name; pushTask();
    if (!uri && !r.openedName) r.openedName = app.name;
    if (appOnList(settings.get().neverApps, app.name) || appOnList(settings.get().neverApps, app.exec)) {
      failStep(r, s, R.never_list, t0); throw fail(`${app.name} is on your "never touch" list.`, R.never_list);
    }
    const before = await windowsOf(app);
    const mode = r.task.mode;
    if (mode === 'show') {
      s.say = uri ? `Open ${app.name}, click its address bar, type ${host}, then press Enter.` : `Open ${app.name}. Press the Super key, type ${app.name}, then press Enter.`;
      setStatus(r, 'waiting');
      let waiting = true;
      const win = await Promise.race([waitWindow(r, app, before, 120000, () => waiting), waitFor(r, ['did', 'skip', 'again', 'mode']).then(() => null)]);
      waiting = false; r.waiter = null;
      endStep(r, s, 'done', t0);
      return win || (await windowsOf(app))[0] || null;
    }
    if (mode === 'step') {
      setStatus(r, 'waiting');
      const a = await waitFor(r, ['ok', 'skip', 'mode']);
      if (a.kind === 'skip') { endStep(r, s, 'skipped', t0); return (await windowsOf(app))[0] || null; }
    }
    setStatus(r, 'acting');
    // already open and readable, and no address to open: use the window that is there (no second copy)
    if (!uri && before.length) {
      const win = before.find((w) => w.active) || before[0];
      s.say = `${app.name} is already open.`;
      r.timing.launchMs = 0;
      endStep(r, s, 'done', t0);
      opened(true, 'already_open');
      return win;
    }
    const was = before.length ? { running: true, pids: [] } : await isRunning(app);
    check(r);
    if (!uri && was?.running) {
      // running, but not in the accessibility list (it was started without accessibility): do not start a
      // second copy; go on with pictures of its window when Sabi can be sure where it is
      s.say = `${app.name} is already open, but it does not let Sabi read it.`;
      endStep(r, s, 'done', t0);
      log(`${app.name} runs (${was.pids.join(',') || '?'}) but is not in the accessibility list`);
      opened(true, 'already_open');
      return { app: app.name, window: null, pid: was.pids[0] ?? null, title: '', noList: true, appInfo: app };
    }
    const launchT = now();
    // a browser that is open gets a new window for the address, so Sabi knows which window is the page
    const res = await control.launch(app.id, uri ? { uri, newWindow: !!(was?.running) && !r.opened?.has(app.id) } : {});
    (r.opened ||= new Set()).add(app.id);
    check(r);
    if (!res.ok) {
      const code = res.error === 'timeout' ? R.timeout : R.launch_failed;
      failStep(r, s, code, t0); opened(false, undefined);
      throw fail(`Sabi could not open ${app.name}${res.error && res.error !== 'timeout' ? ` (${res.error})` : ''}.`, code);
    }
    // an app that was running before and is not readable will not show up in the list: do not wait long for it
    const quick = was?.running && !before.length;
    let win = await waitWindow(r, app, before, quick ? 1500 : 10000, () => true, uri && before.length ? 600 : 1500);
    if (!win && !quick) {
      // a slow app (LibreOffice took 13.9 s on the owner's desktop): while it is still starting, wait longer
      const still = res.exited === false || (await isRunning(app))?.running;
      check(r);
      if (still) { log(`${app.name} is still starting: waiting up to 25 s more`); win = await waitWindow(r, app, before, 25000, () => true, 1500); }
    }
    r.timing.launchMs = now() - launchT;
    if (uri) r.url = new URL(uri).origin;
    if (win) {
      log(`opened ${uri ? `${host} in ` : ''}${app.name} in ${r.timing.launchMs} ms`);
      await settleList(r, win);
      endStep(r, s, 'done', t0);
      opened(true, 'window');
      return win;
    }
    // not in the list: is it running? (the launcher's answer and the process list decide)
    const now2 = await isRunning(app);
    check(r);
    const launcherFailed = res.exited && res.code != null && res.code !== 0;
    if (now2?.running || (res.dry && !launcherFailed)) {
      log(`${app.name} runs but shows no window in the accessibility list (launcher ${res.exited ? `exited ${res.code}` : 'still running'})`);
      s.say = uri ? `I gave ${host} to ${app.name}. ${app.name} does not let Sabi read it.` : `${app.name} is open, but it does not let Sabi read it.`;
      endStep(r, s, 'done', t0);
      opened(true, 'process');
      return { app: app.name, window: null, pid: now2?.pids?.[0] ?? res.pid ?? null, title: '', noList: true, appInfo: app };
    }
    const code = launcherFailed ? R.launch_failed : R.no_window;
    failStep(r, s, code, t0); opened(false, undefined);
    throw fail(launcherFailed ? `${app.name} did not start (its launcher stopped with code ${res.code}).` : `${app.name} did not open a window.`, code);
  }

  // ---------------------------------------------------------------- Teach me (APP_CONTRACT.md v4)
  // A lesson: Sabi opens the app, may make it fill the screen (one yes), then walks the person through its parts
  // with a ring on each one and plain words, lets them point at things and ask, and watches them practise. It NEVER
  // clicks or types in the app: act() refuses it in code, and nothing here calls it.
  function syncLesson(r) { if (run !== r || !r.lesson) return; r.task.lesson = lessonPublic(r.lesson); pushTask(); }
  const lessonErr = (msg) => Object.assign(new Error(msg), { plain: true });
  /** The screen in the planner's shape, plus what a lesson call needs. */
  function lessonBody(r, kind, obs, extra = {}) {
    let screen = screenForBrain(obs, r.target);
    // G4: the planner sees the screen MAP (the list, the words and the picture's boxes), and may name only those
    const map = r.map?.entries?.length ? r.map : null;
    if (map) { const f = map.frame; screen = { ...screen, app: screen.app || r.task.app || '', elements: mapForBrain(map.entries, map.snap), w: f.w || screen.w, h: f.h || screen.h, positions: true }; }
    return {
      kind, task: r.task.text, app: r.task.app || '', mode: 'show', surface: 'desktop', screen, today: today(now()), taskId: r.taskId,
      settings: { askWords: settings.get().askWords },
      history: (r.lesson?.said || []).slice(-6),
      ...(obs.shot && (!map || extra.picture) ? { image: obs.shot.jpeg, withPicture: true, screen: { ...screen, w: obs.shot.w, h: obs.shot.h, positions: false } } : {}),
      ...extra,
    };
  }
  /** The snapshot used for the map: an app with no list gets an empty one over its (checked) window. */
  function snapForMap(r, snap) {
    if (snap?.ok) return snap;
    const w = r.win?.rect;
    return w ? { ok: true, coords: 'screen', frame: [w.x, w.y, w.w, w.h], elements: [], app: r.task.app || '', title: '' } : snap;
  }
  /** What makes a new map necessary: the window's place and size, a dialog, the bars and tabs the list shows. */
  function mapKey(r, snap) {
    const f = frameOf(snap);
    const bars = (snap?.elements || []).filter((e) => ['toolbar', 'menubar', 'statusbar', 'tablist', 'tab', 'grid'].includes(e.role)).map((e) => `${e.role}:${e.name}:${e.w}x${e.h}`).join('|');
    return JSON.stringify([r.win?.rect || null, f.w, f.h, !!snap?.popup, (snap?.elements || []).length > 0, bars]);
  }
  /**
   * G2/G3: the screen map of the app window, cached per window. A new one when the window moved or changed size, a
   * dialog opened, the bars changed, the person acted since a picture was taken (practice), or `why` asks for one.
   */
  async function mapOf(r, obs, { why = null, force = false, wordsOnly = false, pictureParts = false } = {}) {
    r.stage = 'map';
    const snap = snapForMap(r, obs?.snap);
    const key = mapKey(r, snap);
    const c = r.map;
    // after the person acted, a picture-based map is old only for the parts found in the picture (pictureParts)
    const stale = c && c.picture && pictureParts && (r.actedAt || 0) > c.at;
    if (!force && c && c.key === key && !stale) return c;
    const s = settings.get();
    const disp = display(r.win?.rect || null);
    const mon = control.info.monitor || { w: Math.round(disp.bounds.width * (disp.scaleFactor || 1)), h: Math.round(disp.bounds.height * (disp.scaleFactor || 1)) };
    const can = !s.useVision ? { ok: false, why: 'pictures are off in settings' } : perms.see !== 'ok' ? { ok: false, why: 'Sabi may not see the screen (no permission)' } : !r.win?.rect ? { ok: false, why: r.noListWhy || 'Sabi does not know where the window is' } : { ok: true };
    const whyNow = why || (c && c.key !== key ? null : stale ? 'the person acted since the last picture' : null);
    if (c) log(`[look] new map: ${why || (c.key !== key ? 'the window or its bars changed' : whyNow || 'asked')}`);
    const keep = wordsOnly && c && c.key === key ? c.entries.filter((e) => e.source === 'picture').map((e) => ({ name: e.name, kind: e.role, x: e.x, y: e.y, w: e.w, h: e.h })) : [];
    const m = await mapper.build({ snap, win: r.win?.rect || null, disp, mon, canPicture: can, selfMasks: selfMask(disp), app: r.task.app || '', taskId: r.taskId, signal: r.abort.signal, why: whyNow || (c && c.picture ? 'the window changed since the last picture' : null), vision: !(wordsOnly && c && c.key === key), keep });
    check(r);
    if (m.taskId) r.taskId = m.taskId;
    if (m.picture) {
      r.sawPicture = true; r.pictures = (r.pictures || 0) + 1;
      telemetry.track('screen_map', { reason: why ? 'asked' : m.quality?.code === 'empty_list' ? 'empty_list' : 'blind_band', ms: m.ms?.total, words: (m.words || []).length, boxes: (m.boxes || []).length, ocrMs: m.ms?.ocr, visionMs: m.ms?.vision });
    }
    r.map = { key, entries: m.entries, picture: m.picture, at: now(), quality: m.quality, frame: frameOf(snap), snap, why: m.why, ms: m.ms, model: m.model, shot: m.shot || null };
    (r.timing.maps ||= []).push({ picture: m.picture, ms: m.ms, parts: m.entries.length, why: m.why });
    return r.map;
  }
  /** A map entry -> the screen rectangle (L) to ring, or null when it must not be ringed (low confidence). */
  function entryRect(r, e, snap) {
    if (!e || e.ring === false) return null;
    return elementOnScreen(e, e.source && e.source !== 'list' ? r.map?.snap || snap : snap, r.win);
  }
  /** Where a thing is, in words written by code from the map's rectangles (G4), or ''. */
  function placeOf(r, entry) {
    if (!entry || !r.map) return '';
    return placeSentence(entry, r.map.entries, r.map.frame);
  }
  async function askLesson(r, body) {
    if (body?.kind === 'plan') r.stage = 'plan';
    const t0 = now();
    const b = await brain.lesson(body, r.abort.signal);
    (r.plannerMs ||= []).push(now() - t0);
    check(r);
    if (b?.taskId) r.taskId = b.taskId;
    return b || { error: 'no answer' };
  }
  /** The rectangle of a lesson part on the screen (L), and how Sabi knows it. Cached per window place. */
  async function placeFor(r, part, obs) {
    const winKey = r.win?.rect ? JSON.stringify(r.win.rect) : 'none';
    const key = `${part.name}|${part.cell || ''}|${(part.refs || []).map((x) => x.name).join(',')}`;
    const cached = r.places.get(key);
    if (cached && cached.winKey === winKey && !part.cell) return cached;
    let rect = null, how = 'none';
    const snap = obs?.snap;
    const entries = r.map?.entries || [];
    if (part.refs?.length && (snap?.ok || entries.length)) {
      // the plan's ids, found again: list things by role and name (ids move when the list changes), words and
      // picture boxes on the map by id, then by name
      const near = (list, ref) => list.filter((e) => e.role === ref.role && e.name === ref.name).sort((a, b) => Math.hypot(a.x - ref.x, a.y - ref.y) - Math.hypot(b.x - ref.x, b.y - ref.y))[0];
      const els = part.refs.map((ref) => {
        if (ref.source && ref.source !== 'list') return entries.find((e) => e.id === ref.id && e.name === ref.name) || near(entries, ref) || null;
        const inList = (snap?.elements || []).find((e) => e.id === ref.id && e.role === ref.role && e.name === ref.name) || near(snap?.elements || [], ref);
        const onMap = entries.find((e) => e.listId && e.role === ref.role && e.name === ref.name);
        return inList ? { ...inList, source: 'list', conf: 1, ring: onMap ? onMap.ring !== false : true } : onMap || null;
      }).filter(Boolean);
      const ringable = els.filter((e) => e.ring !== false);
      rect = union(ringable.map((e) => entryRect(r, e, snap)));
      const srcs = [...new Set(els.map((e) => e.source || 'list'))];
      if (rect) how = srcs.map((x) => (x === 'list' ? (snap?.coords === 'screen' ? 'accessibility (screen places)' : `accessibility (window places + ${r.win?.how || '?'} window)`) : x === 'text' ? 'words read on the picture' : 'vision model box')).join(' + ') + ` conf ${Math.min(...els.map((e) => e.conf ?? 1))}`;
      else if (els.length && !ringable.length) how = 'found, but not sure enough of its place for a ring';
      else if (els.length) how = r.win?.rect ? 'found, but its place is not on the screen' : 'found, but Sabi does not know where the window is';
      // where it is, in words written by code from the map (G4), for every part (also with a ring)
      const local = union(els);
      if (local) {
        const pseudo = els.length === 1 ? els[0] : { ...local, id: '_part', name: part.name, role: 'group', source: 'list' };
        part.inWindow = placeInMap(pseudo, entries.length ? entries : (snap?.elements || []), r.map?.frame || frameOf(snap));
        part.placeText = part.inWindow ? `It is ${part.inWindow}.` : '';
      }
    }
    if (!rect && part.cell && r.target?.window && reader.cell) {
      const c = await reader.cell(r.target.window, part.cell, { pid: r.target.pid, title: r.target.title }).catch(() => null);
      check(r);
      if (c?.ok && c.shows && snap?.ok) { rect = elementOnScreen({ ...c, role: 'cell' }, { ...snap, coords: c.coords }, r.win); if (rect) how = 'accessibility (spreadsheet cell)'; }
    }
    if (!rect && part.where && !r.map?.entries?.length) {
      const loc = await locateThing(r, obs, { type: 'click', where: part.where }, null).catch(() => ({ rect: null, how: 'error' }));
      check(r);
      if (loc.rect) { rect = loc.rect; how = `picture (${loc.how})`; }
    }
    const out = { rect, how, winKey };
    r.places.set(key, out);
    part.how = how; part.rect = rect;
    return out;
  }
  /** Rings a part (or takes the ring away), says its words, and shows them in Task.lesson. */
  function showPart(r, part, placed, text = part.say) {
    const L = r.lesson;
    ring.send?.('clear');
    const pointed = placed?.rect ? showRing(placed.rect, part.kind === 'do' ? `You do · ${part.name}` : part.name, part.kind === 'do' ? 'do' : 'look') : false;
    // G5: never silently no ring: without one the words say where it is (code-written) or that it was not found
    if (!pointed && !/\bIt is (?:at|on|in|across|down|over|between|just|under)\b|could not find|cannot see/.test(text)) text = `${text} ${part.placeText || 'Sabi could not find it on the screen, so there is no ring.'}`.trim();
    const why = pointed ? `drawn at ${Math.round(placed.rect.x)},${Math.round(placed.rect.y)} ${Math.round(placed.rect.w)}x${Math.round(placed.rect.h)}` : !placed?.rect ? `none: ${placed?.how || 'no place'}` : perms.point !== 'ok' ? 'none: the ring layer is not there' : 'none';
    log(`[ring] ${part.kind === 'do' ? 'practice' : 'part'} "${String(part.name).slice(0, 40)}": ${why}`);
    L.say = text; L.pointed = pointed;
    say(r, text);
    syncLesson(r);
  }
  /** Waits for the person in a lesson: next, back, again, did, ask, point, or a change Sabi watches for. */
  function lessonWait(r, allowed) {
    if (r.asks?.length) return Promise.resolve({ kind: 'ask', text: r.asks.shift() });
    if (r.wantPoint) { r.wantPoint = false; return Promise.resolve({ kind: 'point' }); }
    return waitFor(r, allowed);
  }
  /**
   * G4 "locate that name": the vision model looks for one named thing in a fresh picture of the app window; the
   * box is kept only when the text reader, on this computer, reads that name inside it (a model that answers a box
   * for a thing that is not there, "the Format tab", is not believed). Returns a map entry or null.
   */
  async function lookFor(r, name) {
    const s = settings.get();
    if (!ocr || !brain.locate || !s.useVision || perms.see !== 'ok' || !r.win?.rect || !r.map) return null;
    const bare = String(name).replace(/\b(tab|tabs|button|menu|icon|box|bar|toolbar|group)$/i, '').trim();
    if (!bare) return null;
    const disp = display(r.win.rect);
    // the picture of the fresh map is used again: no second picture for the same look
    const loc = await locateThing(r, { ...(r.lastObs || {}), snap: r.lastObs?.snap || r.map.snap, shot: r.map.shot }, { type: 'click', where: `the "${bare}" ${/\btab\b/i.test(name) ? 'tab' : 'thing'}` }, null).catch(() => ({ rect: null }));
    check(r);
    if (!loc.rect) { log(`[look] looked for "${bare.slice(0, 40)}" in a picture: not found`); return null; }
    const m = spaces(disp, control.info.monitor).toM(loc.rect);
    const pad = { x: Math.round(m.x - 6), y: Math.round(m.y - 4), w: Math.round(m.w + 12), h: Math.round(m.h + 8) };
    const png = await control.shot({ crop: pad, reuse: true, format: 'png', zoom: 2, invert: 'auto' }).catch(() => null);
    const words = png?.ok ? (await ocr.read(png.png)).words : [];
    const said = phrases(words.map((w) => ({ ...w })) ).map((p) => p.text.toLowerCase()).join(' ');
    if (!said.includes(bare.toLowerCase())) { log(`[look] the vision model put "${bare.slice(0, 40)}" at a place where the text reader reads "${said.slice(0, 40)}": not believed`); return null; }
    const S = r.map.snap, f = frameOf(S);
    const local = S.coords === 'screen' ? loc.rect : { x: loc.rect.x - r.win.rect.x + f.x, y: loc.rect.y - r.win.rect.y + f.y, w: loc.rect.w, h: loc.rect.h };
    const e = { id: `p${r.map.entries.length + 1}`, name: bare, role: /\btab\b/i.test(name) ? 'tab' : 'button', source: 'picture', x: Math.round(local.x), y: Math.round(local.y), w: Math.round(local.w), h: Math.round(local.h), conf: 0.8, ring: true };
    r.map.entries.push(e);
    log(`[look] found "${bare.slice(0, 40)}" in a picture, confirmed by the text reader: ${mapLogLine(e)}`);
    return e;
  }
  /** "How do I add two cells?" in the middle of the lesson. The lesson stays where it was. */
  async function answerQuestion(r, asked) {
    const L = r.lesson, part = L.parts[L.at];
    const q = String(asked || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!q) return;
    r.questions = (r.questions || 0) + 1;
    const s = addStep(r, { say: `You asked: ${q}`, kind: 'explain', target: part?.name || null });
    setStatus(r, 'thinking');
    const t0 = now();
    const obs = await observe(r, r.target);
    r.lastObs = obs;
    await mapOf(r, obs);
    const ctx = { question: q, part: part ? { name: part.name, say: part.say } : undefined, picked: r.picked || undefined };
    // G4: a question about one named thing ("where is the insert tab") is answered from the map, by code
    const named = namedQuestion(q);
    if (named) {
      let hit = findByName(r.map?.entries || [], named.name);
      if (!hit) {
        // not on the map: look again (a fresh picture of the app window, with this reason in the log)
        const fresh = await observe(r, r.target);
        r.lastObs = fresh;
        await mapOf(r, fresh, { why: `the person asked about "${named.name.slice(0, 40)}" and it is not on the map`, force: true, wordsOnly: true });
        hit = findByName(r.map?.entries || [], named.name) || await lookFor(r, named.name);
      }
      if (hit) {
        log(`[answer] "${named.name.slice(0, 40)}": found ${mapLogLine(hit)}`);
        const b = await askLesson(r, lessonBody(r, 'ask', r.lastObs || obs, { ...ctx, found: { id: hit.id, name: hit.name, role: hit.role } }));
        const where = placeOf(r, hit);
        const text = `${b.error ? `This is "${hit.name}".` : b.say} ${where}`.trim();
        const rect = entryRect(r, hit, r.lastObs?.snap);
        s.say = text; s.target = hit.name; endStep(r, s, 'done', t0);
        r.task.answer = text;
        (L.said ||= []).push({ say: `Question: ${q}`, result: text.slice(0, 110) });
        showPart(r, { kind: 'part', name: hit.name, placeText: where }, { rect, how: rect ? null : hit.ring === false ? 'found, but not sure enough of its place for a ring' : 'found, but its place is not on the screen' }, text);
        setStatus(r, 'waiting');
        return;
      }
      log(`[answer] "${named.name.slice(0, 40)}": not on the screen after a fresh look${r.map?.picture ? '' : ` (no picture: ${r.map?.why || 'not allowed'})`}`);
      const b = await askLesson(r, lessonBody(r, 'ask', r.lastObs || obs, { ...ctx, missing: named.name }));
      const label = named.name.replace(/^./, (c) => c.toUpperCase());
      const text = `Sabi cannot see "${label}" on your screen now.${b.usually ? ` ${b.usually}` : ''}`;
      s.say = text; endStep(r, s, 'done', t0);
      r.task.answer = text;
      (L.said ||= []).push({ say: `Question: ${q}`, result: text.slice(0, 110) });
      ring.send?.('clear');
      log('[ring] answer: none: the thing is not on the screen');
      L.say = text; say(r, text); syncLesson(r);
      setStatus(r, 'waiting');
      return;
    }
    const b = await askLesson(r, lessonBody(r, 'ask', obs, ctx));
    if (b.error) { s.say = `You asked: ${q} Sabi could not answer just now (${b.error}).`; failStep(r, s, brainCode(b), t0); setStatus(r, 'waiting'); return; }
    const answer = { kind: 'part', name: part?.name || 'Answer', say: b.say, refs: refsOf(b.ids, obs), cell: b.cell || null, where: null };
    const placed = (answer.refs.length || answer.cell) ? await placeFor(r, answer, obs) : null;
    const text = `${b.say}${answer.placeText ? ` ${answer.placeText}` : ''}`;
    s.say = text; endStep(r, s, 'done', t0);
    r.task.answer = text;
    (L.said ||= []).push({ say: `Question: ${q}`, result: text.slice(0, 110) });
    if (placed) showPart(r, { ...answer, name: 'Answer' }, placed, text);
    else { ring.send?.('clear'); log('[ring] answer: none: the answer names no part of the screen'); L.say = text; say(r, text); syncLesson(r); }
    setStatus(r, 'waiting');
  }
  /** "What is this?": one click on the ring window, then the thing under it, ringed and explained. */
  async function pointAndAsk(r) {
    const L = r.lesson;
    r.stage = 'pick'; r.picks = (r.picks || 0) + 1;
    if (perms.point !== 'ok' || !ring.pick) { L.say = 'Sabi cannot catch a click on this screen, so you cannot point at things here. Ask in words instead.'; syncLesson(r); return; }
    const disp = display(r.win?.rect || null);
    ring.send?.('clear');
    L.picking = true; L.say = 'Click the thing you want to know about. Press Esc to stop.';
    r.task.status = 'waiting'; syncLesson(r);
    const p = await picker.start(disp);
    L.picking = false; syncLesson(r);
    check(r);
    if (!p || p.cancel || p.timeout) { L.say = p?.timeout ? 'Sabi stopped waiting for your click.' : 'You did not pick anything.'; syncLesson(r); return; }
    const t0 = now();
    const pt = { x: disp.bounds.x + p.x, y: disp.bounds.y + p.y };   // L
    const app = r.task.app || 'the app';
    const s = addStep(r, { say: 'You asked: what is this?', kind: 'explain', target: null });
    if (!r.win?.rect) { s.say = `Sabi does not know where ${app} is on the screen, so it cannot tell what you clicked. Ask in words instead.`; failStep(r, s, R.no_place, t0); L.say = s.say; syncLesson(r); return; }
    const w = r.win.rect;
    if (pt.x < w.x || pt.y < w.y || pt.x >= w.x + w.w || pt.y >= w.y + w.h) {
      s.say = `That was outside ${app}. Sabi only explains the parts of ${app}. Click "What is this?" again and click inside ${app}.`;
      endStep(r, s, 'skipped', t0); L.say = s.say; say(r, s.say); syncLesson(r); return;
    }
    setStatus(r, 'thinking');
    const obs = await observe(r, r.target);
    r.lastObs = obs;
    const snap = obs.snap;
    // the point in the list's own places: screen places, or places inside the window
    const fx = snap?.frame?.[0] || 0, fy = snap?.frame?.[1] || 0;
    const lp = snap?.coords === 'screen' ? pt : { x: pt.x - w.x + fx, y: pt.y - w.y + fy };
    let thing = null, how = null;
    if (snap?.ok && reader.at && r.target?.window) {
      const hit = await reader.at(r.target.window, Math.round(lp.x), Math.round(lp.y), { pid: r.target.pid, title: r.target.title }).catch(() => null);
      check(r);
      // a named thing; or a small named box around an unnamed button (LibreOffice's sidebar: panel "Styles")
      const small = hit?.w > 0 && hit?.h > 0 && hit.w * hit.h <= 120 * 120 && hit.name && hit.name !== r.target?.title;
      if (hit?.ok && hit.found && hit.name && !LANDMARK_ROLES.has(hit.role) && (!CONTAINER_ROLES.test(hit.role) || small)) { thing = hit; how = 'accessibility hit test'; }
      else if (hit?.ok && hit.found) thing = { ...hit, weak: true };
    }
    if (!thing || thing.weak) {
      // the smallest named thing in the list under the point (LibreOffice answers its toolbars, not the box in them)
      const named = appHints(snap).filter((e) => e.w > 0 && e.h > 0 && (e.name || e.value) && !LANDMARK_ROLES.has(e.role) && lp.x >= e.x && lp.y >= e.y && lp.x < e.x + e.w && lp.y < e.y + e.h)
        .sort((a, b) => a.w * a.h - b.w * b.h)[0];
      if (named) { thing = { role: named.role, name: named.name, x: named.x, y: named.y, w: named.w, h: named.h, desc: named.desc, value: named.value, in: thing?.in || [named.in].filter(Boolean) }; how = 'accessibility list'; }
    }
    // the same thing in the list, when it is there: its place there is the checked one (GTK 4 corrections)
    // (GTK 4's hit test answers a key's label: the button with the same name stands for it)
    const same = thing && !thing.weak ? (snap?.elements || []).filter((e) => (e.role === thing.role || thing.role === 'label') && e.name === thing.name && e.w > 0) : [];
    const under = same.find((e) => lp.x >= e.x && lp.y >= e.y && lp.x < e.x + e.w && lp.y < e.y + e.h);
    const listed = under || same.sort((a, b) => Math.hypot(a.x - thing.x, a.y - thing.y) - Math.hypot(b.x - thing.x, b.y - thing.y))[0] || null;
    const near = !!under || (listed && Math.hypot(listed.x - thing.x, listed.y - thing.y) < 40);
    if (near && thing.role === 'label') thing = { ...thing, role: listed.role };
    let rect = thing && !thing.weak ? elementOnScreen(near ? listed : { ...thing }, snap, r.win) : null;
    let b = null;
    let mapped = null;
    if (!thing || thing.weak) {
      // G3: the map has words and picture boxes where the list is blind (the ribbon): the smallest one under the click
      await mapOf(r, obs);
      const S = r.map?.snap;
      const sp = S?.coords === 'screen' ? pt : S ? { x: pt.x - w.x + frameOf(S).x, y: pt.y - w.y + frameOf(S).y } : null;
      mapped = sp ? (r.map.entries || []).filter((e) => e.source !== 'list' && sp.x >= e.x - 3 && sp.y >= e.y - 3 && sp.x < e.x + e.w + 3 && sp.y < e.y + e.h + 3).sort((a, b2) => a.w * a.h - b2.w * b2.h)[0] || null : null;
      // a group or a row is not the thing clicked (an icon in the Font group): the picture check names it, with the
      // group as context; the group itself is the answer only when no picture can be taken
      const box = ['group', 'area', 'tabs'].includes(mapped?.role) ? mapped : null;
      const canLook = settings.get().useVision && perms.see === 'ok';
      if (mapped && (!box || !canLook)) {
        thing = { role: mapped.role, name: mapped.name, x: mapped.x, y: mapped.y, w: mapped.w, h: mapped.h, in: [] };
        how = mapped.source === 'text' ? 'words read on the picture' : 'vision model box';
        rect = entryRect(r, mapped, S);
      } else if (box) mapped = null;
    }
    if (thing && !thing.weak) {
      r.picked = { name: thing.name || '', role: thing.role, in: thing.in || [], desc: thing.desc || '', value: thing.value || '' };
      b = await askLesson(r, lessonBody(r, 'what', obs, { picked: r.picked }));
    } else {
      // no list there: a picture of the app window around the click, with the click marked, to the vision model
      const s2 = settings.get();
      const mon = control.info.monitor || { w: Math.round(disp.bounds.width * (disp.scaleFactor || 1)), h: Math.round(disp.bounds.height * (disp.scaleFactor || 1)) };
      const crop = s2.useVision && perms.see === 'ok' ? cropFor(w, disp, mon) : null;
      const m = crop ? spaces(disp, mon).toM({ x: pt.x, y: pt.y, w: 0, h: 0 }) : null;
      if (crop && m) {
        // a close-up (240 x 160 around the click, made bigger): a small icon fills the picture, so the model names it
        // and not the box above it (live, 4 Dec 2026: a 520 x 340 crop around Bold was named "Font Name box")
        const around = { x: Math.max(crop.x, Math.round(m.x - 120)), y: Math.max(crop.y, Math.round(m.y - 80)) };
        around.w = Math.min(crop.x + crop.w, around.x + 240) - around.x; around.h = Math.min(crop.y + crop.h, around.y + 160) - around.y;
        const shot = await control.shot({ crop: around, mark: { x: Math.round(m.x), y: Math.round(m.y) }, maxWidth: 768, upscale: true, quality: 85, mask: selfMask(disp) }).catch(() => null);
        check(r);
        if (shot?.ok) {
          r.sawPicture = true; s.saw = 'picture';
          how = 'picture of the app window';
          // the click's neighbours on the map, written by code, so the model names the marked thing and not another
          const S = r.map?.snap;
          const sp = S ? (S.coords === 'screen' ? pt : { x: pt.x - w.x + frameOf(S).x, y: pt.y - w.y + frameOf(S).y }) : null;
          const around = sp ? placeInMap({ id: '_click', name: 'click', role: 'button', source: 'list', conf: 1, x: sp.x - 8, y: sp.y - 8, w: 16, h: 16 }, r.map.entries, r.map.frame) : '';
          r.picked = { name: '', role: '', in: [], desc: '', value: '', where: `the thing marked with a red ring in the picture${around ? `, ${around}` : ''}` };
          b = await askLesson(r, lessonBody(r, 'what', { ...obs, shot }, { picked: r.picked, picture: true }));
          if (b?.name) r.picked.name = b.name;
          rect = { x: pt.x - 22, y: pt.y - 22, w: 44, h: 44 };
        }
      }
    }
    if (!b || b.error) {
      s.say = b?.error ? `Sabi could not tell what that is just now (${b.error}).` : 'Sabi could not tell what is there: the app does not say, and Sabi may not take a picture of it.';
      failStep(r, s, b?.error ? brainCode(b) : R.not_found, t0); L.say = s.say; syncLesson(r); return;
    }
    const name = (thing && !thing.weak ? thing.name : '') || b.name || 'This part';
    const where = mapped ? placeOf(r, mapped) : '';
    const text = `${b.say}${where ? ` ${where}` : ''}`;
    s.target = name; s.say = text; endStep(r, s, 'done', t0);
    r.task.answer = text;
    (L.said ||= []).push({ say: `They clicked ${name}`, result: b.say.slice(0, 110) });
    log(`what is this: ${name} (${how})`);
    showPart(r, { kind: 'part', name, placeText: where || 'It is where you clicked.' }, rect ? { rect } : { how: 'no place for a ring' }, text);
    setStatus(r, 'waiting');
  }
  /** A step that names one thing in its words ("Click the 7 button", 'press "Bold"'): that thing's id, if unique. */
  function namedIn(text, obs) {
    const els = appHints(obs?.snap).filter((e) => e.name && e.w > 0 && PRESSABLE.has(e.role));
    const said = [...String(text || '').matchAll(/["“]([^"”]{1,30})["”]|\bthe\s+(\S{1,20})\s+(?:button|key|tab|box)\b|\b(?:button|key)\s+(\S{1,3})\b/gi)].map((m) => (m[1] || m[2] || m[3]).replace(/[.,]$/, ''));
    for (const w of said) {
      const hits = els.filter((e) => e.name.toLowerCase() === w.toLowerCase() || SYMBOL[e.name]?.startsWith(`${w.toLowerCase()} `));
      if (hits.length === 1) return [hits[0].id];
    }
    return [];
  }
  /** Ids of the planner's answer -> references Sabi can find again in a later list (role, name, place). */
  function refsOf(ids, obs) {
    const els = run?.map?.entries?.length ? run.map.entries : obs?.snap?.elements || [];
    return (ids || []).map((id) => els.find((e) => e.id === id)).filter(Boolean).map((e) => ({ id: e.id, role: e.role, name: e.name, x: e.x, y: e.y, source: e.source || 'list' }));
  }
  /** What a practice step can be checked against now: the cell with the cursor, the expected cell's text, the list. */
  async function practiceNow(r, part, before) {
    const obs = await observe(r, r.target).catch(() => null);
    if (!obs?.snap?.ok) return null;
    const named = { ...obs.snap, elements: appHints(obs.snap) };
    const out = { active: activeCell(named), key: listKey(obs.snap), snap: named };
    const addr = part.expect?.cell?.address;
    if (addr && reader.cell && r.target?.window) {
      const c = await reader.cell(r.target.window, addr, { pid: r.target.pid, title: r.target.title }).catch(() => null);
      out.cell = c?.ok ? { address: addr, value: c.value || '' } : null;
      if (c?.ok && c.active) out.active = c.active;
    }
    if (before?.snap && part.expect && !part.expect.active && !part.expect.cell) {
      out.expected = expectedChange(before.snap, named, { type: 'click', expect: part.expect }, null);
      // "8 +" is what the display shows as "8+": spaces and the forms of a sign do not matter
      const v = part.expect.value;
      if (!out.expected && v) {
        const flat = (x) => String(x ?? '').replace(/\s+/g, '').replace(/[\u2212\u2013]/g, '-').replace(/[\u00d7x*]/gi, '*').replace(/\u00f7/g, '/').toLowerCase();
        const el = (named.elements || []).find((e) => e.name === v.name && e.role !== 'password');
        const was = (before.snap.elements || []).find((e) => e.name === v.name);
        if (el && flat(el.value) === flat(v.equals) && flat(was?.value) !== flat(v.equals)) out.expected = `${v.name} shows ${el.value}`;
      }
    }
    out.changed = !!before && out.key !== before.key;
    return out;
  }
  /** A practice step: the person does it; Sabi watches for the change it expects (as in Show me). */
  async function practise(r, part) {
    const L = r.lesson;
    let before = await practiceNow(r, part, null);
    check(r);
    // already so before they act (the cursor is in A1 and the step says "click A1"): nothing Sabi can see will
    // change, so the person moves on with "I did it"
    const already = judgePractice(part, null, before)?.done;
    if (already) { L.say = `${L.say} (It is already so: press "I did it" when you have done it.)`; syncLesson(r); }
    let watching = true, warned = false, away = !already;
    (async () => {
      while (watching && run === r && !r.stopped) {
        await sleep(450);
        if (!watching || run !== r || r.stopped || L.picking || r.task.status !== 'waiting') continue;
        const nowState = await practiceNow(r, part, before).catch(() => null);
        if (!watching || !nowState) continue;
        const j = judgePractice(part, before, nowState);
        if (!j?.done) away = true;
        if (j?.done && away) { reply('did', { how: j.how, seen: true }); return; }
        if (!part.expect && nowState.changed) { reply('did', { how: 'the screen changed', seen: true }); return; }
        if (j?.wrong && !warned) {
          warned = true;
          // one kind sentence, then the step goes on (no restart); the ring stays on the thing to use
          L.say = j.wrong; say(r, j.wrong); syncLesson(r);
          (L.said ||= []).push({ say: `Practice: ${part.name}`, result: `not yet: ${j.wrong}`.slice(0, 110) });
        }
        if (nowState.changed) before = { ...nowState, active: before?.active, cell: before?.cell };
      }
    })().catch(() => {});
    try { return await lessonWait(r, ['next', 'back', 'again', 'did', 'ask', 'point', 'skip']); }
    finally { watching = false; }
  }

  async function teachLoop(r) {
    const t = r.task;
    r.stage = 'lesson'; r.lessonT0 = now();
    r.places = new Map(); r.asks ||= [];
    // pictures need the person's yes from before (the system's session, opened again quietly); the list does not
    if (perms.see !== 'ok' && perms.see !== 'unavailable' && hasToken()) await restoreSession('lesson');
    // 1. the app: the one the words name; "calc" alone is asked; else the planner picks one from APPS
    const list = await apps();
    let hit = matchApp(t.text, list);
    if (hit?.ambiguous) {
      const [a, b] = hit.choices;
      const yes = await question(r, `Do you want to learn ${a.name}? Press No for ${b.name}.`);
      hit = { app: yes === true ? a : b };
    }
    let app = hit?.app || null;
    if (!app) {
      setStatus(r, 'thinking');
      const b = await askLesson(r, { kind: 'plan', task: t.text, app: '', mode: 'show', surface: 'desktop', screen: { app: '', title: '', elements: [] }, today: today(now()), apps: list.map((a) => a.name), settings: { askWords: settings.get().askWords } });
      if (b.answer) { t.answer = String(b.answer).slice(0, 1500); addStep(r, { say: 'Sabi answered in words.', kind: 'done', status: 'done' }); return 'done'; }
      app = b.app ? matchApp(`open ${b.app}`, list)?.app : null;
      if (!app) throw Object.assign(lessonErr(b.error ? `Sabi could not plan this lesson: ${b.error}` : 'Sabi could not tell which app you want to learn. Name the app, for example: "teach me LibreOffice Calc".'), { code: b.error ? brainCode(b) : R.lesson_no_app });
    }
    const target = await openApp(r, app, `I am opening ${app.name} for your lesson.`);
    t.app = app.name; pushTask();
    r.target = target;
    // 2. know where the window is: fill the screen when Sabi cannot know it otherwise (one yes, real input)
    if (target && !target.noList) {
      r.timing.fit = await fitApp(r, target, { ask: true, askFirst: true, askText: `To draw around the parts of ${app.name}, ${app.name} must fill the screen. May Sabi make it fill the screen now? Sabi will not click or type in ${app.name}.` });
    }
    // 3. the plan: one planner call, from what is really on the screen (the list; a picture when the list is poor)
    setStatus(r, 'looking');
    let obs = await observe(r, target);
    r.lastObs = obs;
    // G2/G3: the screen map. A poor list (a band of the window with nothing listed, like LibreOffice's ribbon) means
    // a picture of the app window before the plan; the plan may name only what is on the map (G4)
    const map = await mapOf(r, obs);
    if (!map.entries.length && !obs.shot && (target?.noList || !obs.snap?.ok)) obs = await observe(r, target, { mustSee: true });
    if (map.picture) { const st = addStep(r, { say: `Sabi looked at a picture of ${app.name}.`, kind: 'look', saw: 'picture' }); endStep(r, st, 'done', null); }
    t.sees = screenForBrain(obs, target).sees || null;
    setStatus(r, 'thinking');
    const t0 = now();
    const plan = await askLesson(r, lessonBody(r, 'plan', obs));
    r.timing.planMs = now() - t0;
    log(`[model] plan: ${plan.provider || '-'} in ${r.timing.planMs} ms${plan.error ? ` (error: ${String(plan.error).slice(0, 80)})` : ''}`);
    if (plan.error) throw Object.assign(lessonErr(plan.status === 402 ? plan.error : `Sabi could not plan this lesson: ${plan.error}`), { code: plan.status === 402 || plan.status === 0 ? brainCode(plan) : R.lesson_plan_failed });
    if (!Array.isArray(plan.tour) || !plan.tour.length) throw Object.assign(lessonErr('Sabi could not plan this lesson. Try again in a moment.'), { code: R.lesson_plan_failed });
    // a practice step that types into a cell is ringed on that cell even when the plan gave no "cell"
    const mk = (p, kind) => ({ kind, name: p.name, say: p.say, refs: refsOf(p.ids?.length || p.cell || p.where ? p.ids : namedIn(p.say, obs), obs), cell: p.cell || p.expect?.cell?.address || p.expect?.active || null, where: p.where || null, expect: p.expect || null, status: 'todo' });
    let tour = plan.tour.map((p) => mk(p, 'part'));
    // where each part is (cached per window), then the order a teacher walks the screen in
    for (const p of tour) { if (p.refs.length || p.cell) await placeFor(r, p, obs); }
    tour = orderParts(tour);
    const practice = (plan.practice || []).map((p) => mk(p, 'do'));
    const L = r.lesson = { title: plan.title, phase: 'tour', parts: [...tour, ...practice], at: 0, say: '', picking: false, recap: plan.recap || '', said: [] };
    log(`lesson: ${tour.length} parts, ${practice.length} practice steps, planned in ${r.timing.planMs} ms, map ${r.map?.entries?.length || 0} parts${r.map?.picture ? ' (with a picture)' : ' (list only)'}`);
    telemetry.track('lesson_started', { app: r.appName, parts: tour.length, practice: practice.length, mapUsed: !!r.map?.entries?.length, rings: perms.point === 'ok' && !!r.win?.rect });
    r.stage = 'lesson';
    syncLesson(r);
    // 4. the tour and the practice, one part at a time; the person moves on (next), back, asks, or points
    let i = 0, step = null, stepT0 = 0;
    while (i < L.parts.length) {
      check(r);
      const part = L.parts[i];
      L.at = i; L.phase = part.kind === 'do' ? 'practice' : 'tour';
      r.reached = Math.max(r.reached ?? -1, i);
      if (part.status !== 'done') part.status = 'now';
      if (!step) {
        stepT0 = now();
        const fresh = part.kind === 'do' || part.where ? await observe(r, target) : r.lastObs;
        if (fresh) r.lastObs = fresh;
        if (fresh && part.kind === 'do') await mapOf(r, fresh, { pictureParts: (part.refs || []).some((x) => x.source && x.source !== 'list') });
        const placed = await placeFor(r, part, fresh || obs);
        // G4/G5: where it is, written by code from the map; without a place, the words say it was not found
        const text = `${part.say} ${part.placeText || (part.cell || placed.rect ? '' : 'Sabi could not find it on the screen, so there is no ring.')}`.trim();
        step = addStep(r, { say: text, kind: part.kind === 'do' ? 'do' : 'explain', target: part.name, saw: fresh?.saw || obs.saw });
        log(`lesson part ${i + 1} ${part.name}: ${placed.rect ? JSON.stringify(placed.rect) : 'no ring'}${part.expect ? ` expects ${Object.keys(part.expect)[0]}` : ''} (${placed.how})`);
        showPart(r, part, placed, text);
        part.shown = { rect: placed.rect, how: placed.how, text };
      }
      setStatus(r, 'waiting');
      const a = part.kind === 'do' ? await practise(r, part) : await lessonWait(r, ['next', 'back', 'again', 'did', 'ask', 'point', 'skip']);
      check(r);
      if (a.kind === 'ask') { await answerQuestion(r, a.text); continue; }
      if (a.kind === 'point') { await pointAndAsk(r); continue; }
      if (a.kind === 'again') { showPart(r, part, { rect: part.shown?.rect }, part.shown?.text || part.say); continue; }
      if (a.kind === 'back') {
        part.status = part.status === 'now' ? 'todo' : part.status;
        endStep(r, step, 'skipped', stepT0); step = null;
        i = Math.max(0, i - 1); L.parts[i].status = 'todo';
        continue;
      }
      // next / skip / did
      const skipped = part.kind === 'do' && (a.kind === 'next' || a.kind === 'skip');
      part.status = skipped ? 'skipped' : 'done';
      if (part.kind === 'do') {
        step.say = skipped ? `${step.say} (skipped)` : a.seen ? `${step.say} You did it: ${a.how}.` : `${step.say} You said you did it.`;
        (L.said ||= []).push({ say: `Practice: ${part.name}`, result: skipped ? 'skipped' : a.seen ? `done: ${a.how}` : 'they said they did it' });
      }
      endStep(r, step, skipped ? 'skipped' : 'done', stepT0); step = null;
      if (part.kind === 'do' && !skipped) r.actedAt = now();
      if (part.kind === 'do' && !skipped && a.seen) r.seen = (r.seen || 0) + 1;
      i++;
    }
    // 5. the end: a short recap in words
    ring.send?.('clear');
    L.phase = 'done'; L.at = L.parts.length - 1;
    const done = L.parts.filter((p) => p.kind === 'do' && p.status === 'done').length, all = L.parts.filter((p) => p.kind === 'do').length;
    t.answer = (L.recap || `You learned the main parts of ${app.name}.`).slice(0, 1500);
    L.say = t.answer; syncLesson(r); say(r, t.answer);
    addStep(r, { say: `The lesson is finished. You did ${done} of ${all} practice steps.`, kind: 'done', status: 'done' });
    return 'done';
  }

  // ---------------------------------------------------------------- the loop
  async function loop(r) {
    const t = r.task;
    if (t.mode === 'teach') return teachLoop(r);
    const s0 = settings.get();
    // 0. acting needs the person's OK once (the system asks). A restore token opens it again without asking.
    if (t.mode !== 'show' && perms.control !== 'ok' && perms.control !== 'unavailable' && !r.surface) {
      if (!(await restoreSession('task'))) {
        const yes = await question(r, 'Sabi needs to use the mouse and keyboard and see the screen for this. Your computer will ask you once. Is that OK?');
        if (yes !== true) throw fail('Sabi did not get your OK to use the mouse and keyboard.', R.no_permission);
        try { await askPerm('control'); } catch (e) { throw fail(e.message, R.no_permission); }
      }
    }
    // 1. the app the task names. A question is answered in words first (B3): no app is opened for it up front.
    // A browser is opened up front only with the address the task names, in one step (B2); otherwise the planner
    // decides (it knows the earlier tasks: "the same in Firefox").
    let target = null;
    const hist = [];
    const askedInWords = !r.surface && looksLikeQuestion(t.text);
    if (r.surface) {
      target = { window: 'browser', app: "Sabi's browser" };
      t.app = "Sabi's browser"; pushTask();
      r.appName = "Sabi's browser";
    } else {
      const list = await apps();
      let hit = askedInWords ? null : matchApp(t.text, list);
      if (hit?.ambiguous && hit.choices?.length === 2 && t.mode !== 'show') {
        // T2: "calc" alone is Calculator or the spreadsheet: ask, never open both
        const [a, b] = hit.choices;
        const yes = await question(r, `Do you mean ${a.name}? Press No for ${b.name}.`);
        hit = { app: yes === true ? a : b };
      }
      const uri = hit && !hit.ambiguous && isBrowserApp(hit.app) ? addressIn(t.text) : null;
      r.browser = !!(hit && !hit.ambiguous && isBrowserApp(hit.app));
      if (hit && !hit.ambiguous) {
        target = await openApp(r, hit.app, null, { uri });
        t.app = hit.app.name; pushTask();
        if (uri) hist.push({ say: `I opened ${hostOf(uri)} in ${hit.app.name}.`, action: `open ${uri} in ${hit.app.name}`, result: target?.noList ? `${hit.app.name} got the address; Sabi cannot read ${hit.app.name}` : 'opened' });
      } else if (!askedInWords && lastFocus && !isSystemWindow(lastFocus)) {
        target = lastFocus;
        t.app = target.app; pushTask();
        // reported only as the desktop entry's name, when one matches the window
        r.appName = list.find((a) => windowMatchesApp(target, a))?.name;
      }
    }
    // a browser is not fitted with a question up front: opening an address needs no mouse or keyboard
    if (target && !target.noList && t.mode !== 'show') { r.timing.fit = await fitApp(r, target, { ask: !r.browser }); }
    // 2. observe -> choose -> locate -> show -> act -> check
    let noChange = 0, obs = null, lastDud = null, wantSee = false;
    const recent = [];   // action keys of the last steps: the same thing 3 times in 6 steps is going round in circles
    for (let n = 0; ; n++) {
      check(r);
      r.target = target;
      if (n >= MAX_STEPS) throw fail(`Sabi stops after ${MAX_STEPS} steps so nothing goes wrong. Start the task again to go on.`, R.max_steps);
      const tm = { n: n + 1 };
      const stepT0 = now();
      setStatus(r, 'looking');
      if (!obs || now() - obs.at > 250 || (wantSee && !obs.shot)) obs = await observe(r, target, wantSee ? { mustSee: true } : {});
      wantSee = false;
      tm.observe = obs.ms; tm.saw = obs.saw; r.lastObs = obs;
      const screen = screenForBrain(obs, target);
      if (screen.sees !== t.sees) { t.sees = screen.sees || null; }
      setStatus(r, 'thinking');
      const thinkT0 = now();
      const body = {
        task: t.text, mode: t.mode, surface: r.surface ? 'browser' : 'desktop', screen, today: today(now()),
        history: hist.slice(-8), taskId: r.taskId, settings: { askWords: s0.askWords },
        ...(obs.shot ? { image: obs.shot.jpeg, withPicture: true, screen: { ...screen, w: obs.shot.w, h: obs.shot.h, positions: false } } : {}),
        ...(obs.blocked ? { cannotSee: obs.why } : {}),
        // the keyboard only through the system session, when the person allows real input
        ...(!r.surface ? { canType: perms.control === 'ok' && settings.get().realInput !== 'no' && !r.realRefused } : {}),
        ...(!target || n === 0 ? { apps: (installed || []).map((a) => a.name) } : {}),
        // B3/B4: the apps open now and the last tasks of this session, so plain questions get plain answers and
        // "the same in Firefox" means something
        ...(!r.surface && (n === 0 || !target) ? { running: r.running || (r.running = await runningNames().catch(() => [])) } : {}),
        ...(memory.length ? { recent: memory.slice(-MEMORY) } : {}),
      };
      // B8: certain steps the planner sent with its last answer run without asking it again, while each one still
      // finds its thing in a fresh list (same role and name) and goes through every check below
      let b = r.queue?.length ? queued(r, obs) : null;
      if (!b) { r.queue = null; b = await askBrain(r, body); r.queue = Array.isArray(b.then) && t.mode === 'auto' ? b.then.map((q) => ({ ...q, from: elOf(obs, q.action) })) : null; }
      r.taskId = b.taskId || r.taskId;
      // never the very same action on the very same thing right after it changed nothing: ask for another way
      for (let k = 0; k < 2 && lastDud && actionKey(b.action, elOf(obs, b.action)) === lastDud.key; k++) {
        body.history = [...hist.slice(-7), { say: b.say, action: lastDud.text, result: 'that changed nothing just now. Do not do it again. Choose another way, or use done if the task is already finished.' }];
        r.queue = null;
        b = await askBrain(r, body);
        r.taskId = b.taskId || r.taskId;
      }
      {
        const k = actionKey(b.action, elOf(obs, b.action));
        if (['click', 'type', 'key', 'scroll'].includes(b.action.type) && recent.slice(-6).filter((x) => x === k).length >= 2) {
          body.history = [...hist.slice(-7), { say: b.say, action: describe(b.action, elOf(obs, b.action)?.name, b.action.text), result: 'Sabi has done this twice in the last steps already: you are going round in circles. Choose a different control, or use done and say what blocked you.' }];
          r.queue = null;
          b = await askBrain(r, body);
          r.taskId = b.taskId || r.taskId;
        }
      }
      if (b.action.type === 'ask' && !b.secret && t.mode === 'auto' && HANDS_ON.test(b.say || '')) {
        // B5: the planner asked the person to click or type something: Sabi does that itself (or says why not)
        body.history = [...hist.slice(-7), { say: b.say, action: 'ask', result: 'not asked: never ask the person to click, type, press or open something. Sabi does it. If the window shows no controls yet, use wait. If Sabi truly cannot do it, use done and say plainly what blocked it.' }];
        r.queue = null;
        b = await askBrain(r, body);
        r.taskId = b.taskId || r.taskId;
        if (b.action.type === 'ask' && !b.secret && HANDS_ON.test(b.say || '')) throw fail(`Sabi stopped: ${b.say.replace(/\s*Please\b.*$/i, '').trim() || 'it could not go on by itself'}`, R.needs_person);
      }
      if (b.action.type === 'ask' && !b.secret && t.mode === 'auto' && r.asked >= 1) {
        // B5: one question per task. A second need: the planner picks a sensible default or ends plainly.
        body.history = [...hist.slice(-7), { say: b.say, action: 'ask', result: 'not asked: you asked the person once in this task already. Do not ask again. Choose a sensible default and go on, or use done and say plainly what blocked you.' }];
        r.queue = null;
        b = await askBrain(r, body);
        r.taskId = b.taskId || r.taskId;
        if (b.action.type === 'ask' && !b.secret) throw fail(`Sabi stopped because it needs more from you: ${b.say}`, R.needs_person);
      }
      tm.think = now() - thinkT0;
      const action = b.action;
      recent.push(actionKey(action, elOf(obs, action)));
      const el = elOf(obs, action);
      const name = el?.name || action.where || action.app || action.key || (action.url ? hostOf(action.url) : null);
      replay.record('step', { n: n + 1, mode: t.mode, type: action.type, target: name || null, confirm: !!b.confirm, ms: tm.think, saw: obs.saw });
      if (lastDud && actionKey(action, el) === lastDud.key) {
        // B5: in Do it for me the person is not asked to sort it out: Sabi stops and says what happened
        if (t.mode === 'auto') throw fail(`Sabi stopped: it did "${lastDud.text}" and nothing changed, and it found no other way.`, R.no_change);
        // the planner keeps choosing it: the person decides
        const a = await question(r, `I did "${lastDud.text}" and nothing changed. What should I do?`, { kind: 'text' });
        if (a?.yes !== true) return 'stopped';
        hist.push({ say: b.say, action: lastDud.text, result: a.text ? `the person said: ${a.text}` : 'the person said go on' });
        lastDud = null; obs = null; continue;
      }

      if (action.type === 'done') { addStep(r, { say: b.say, kind: 'done', status: 'done', saw: obs.saw }); r.timings.push({ ...tm, total: now() - stepT0 }); return 'done'; }
      if (action.type === 'answer') {
        // B3: a plain answer in words. Nothing on the computer is touched.
        t.answer = String(action.text || b.say).slice(0, 1500);
        addStep(r, { say: b.say, kind: 'done', status: 'done', saw: obs.saw });
        r.timings.push({ ...tm, total: now() - stepT0 });
        return 'done';
      }
      // B3: never press, type or scroll in the system's own bar, Activities, dock or menus, or in Sabi's windows
      if (['click', 'type', 'key', 'scroll'].includes(action.type) && !r.surface && (isSystemWindow(obs.snap) || isSelf(obs.snap) || !target)) {
        hist.push({ say: b.say, action: describe(action, name), result: isSystemWindow(obs.snap) || isSelf(obs.snap) ? 'refused: Sabi never presses things in the system\'s own bar, Activities, dock or menus, or in Sabi\'s windows. Answer in words with "answer", or open an app with "open".' : 'refused: there is no app to work in yet. Open one with "open", or answer in words with "answer".' });
        addStep(r, { say: b.say, kind: KIND[action.type] || 'click', target: name, status: 'skipped', saw: obs.saw });
        if (++noChange >= 3) throw fail('Sabi stopped: it was about to use the system\'s own bar or menus, which it never does.', R.refused_by_rule);
        obs = null; continue;
      }
      if (action.type === 'look') {
        // the planner must see the app (a chart, a drawing, a result the list cannot give)
        const s = addStep(r, { say: b.say, kind: 'look' });
        const why = !settings.get().useVision ? 'pictures are off in settings' : perms.see !== 'ok' ? 'Sabi may not see the screen' : r.sawFor === n - 1 ? 'you saw the picture just now' : null;
        const p = why ? null : await observe(r, target, { mustSee: true });
        if (!p?.shot) {
          endStep(r, s, 'skipped', stepT0);
          hist.push({ say: b.say, action: 'look', result: `no picture: ${why || p?.why || 'it did not work'}. Decide from the list, use the keyboard, or ask the person.` });
          obs = p; continue;
        }
        r.sawFor = n; s.saw = 'picture';
        endStep(r, s, 'done', stepT0);
        hist.push({ say: b.say, action: 'look at a picture of the app', result: 'the picture of the app window is attached now' });
        obs = p; continue;
      }
      if (action.type === 'ask') {
        const s = addStep(r, { say: b.say, kind: 'ask', target: el?.name || null, saw: obs.saw });
        if (el) { const loc = await locateThing(r, obs, action, el); showRing(loc.rect, b.secret ? 'You type here' : 'Look', 'ask'); }
        if (b.secret) {
          const yes = await question(r, `${b.say.replace(/ Press "I did it".*$/, '')} Press Yes when you are done.`);
          if (yes !== true) { endStep(r, s, 'skipped', stepT0); return 'stopped'; }
          endStep(r, s, 'done', stepT0);
          hist.push({ say: b.say, action: 'ask', result: 'the person typed it themselves' });
        } else {
          // a real question: the person may answer in words (task.answer { yes, text }); once per task in auto
          r.asked = (r.asked || 0) + 1;
          const a = await question(r, b.say, { kind: 'text' });
          if (a?.kind === 'mode') { endStep(r, s, 'skipped', stepT0); obs = null; continue; }
          if (a?.yes !== true) { endStep(r, s, 'skipped', stepT0); return 'stopped'; }
          endStep(r, s, 'done', stepT0);
          hist.push({ say: b.say, action: 'ask', result: a.text ? `the person answered: ${a.text}` : 'the person said yes' });
        }
        obs = null; continue;
      }
      if (action.type === 'wait') {
        const s = addStep(r, { say: b.say, kind: 'wait', saw: obs.saw });
        await pause(r, 700); endStep(r, s, 'done', stepT0);
        hist.push({ say: b.say, action: 'wait', result: 'waited' }); obs = null; continue;
      }
      if (action.type === 'open') {
        if (action.app && !action.url) {
          const app = matchApp(`open ${action.app}`, await apps())?.app;
          if (!app) { hist.push({ say: b.say, action: `open ${action.app}`, result: 'that app is not on this computer' }); obs = null; continue; }
          // T2: one request never opens two apps: a second app only when the person's words name it
          if (r.openedName && r.openedName !== app.name && !r.surface && !matchApp(t.text, [app])) {
            hist.push({ say: b.say, action: `open ${app.name}`, result: `refused: Sabi already opened ${r.openedName} for this task and the person did not ask for ${app.name}. Work in ${r.openedName}, or use done and say which app is needed.` });
            addStep(r, { say: `${b.say} Not done: you asked for ${r.openedName}, so Sabi does not open a second app.`, kind: 'open', target: app.name, status: 'failed', saw: obs.saw });
            stepFailed(r, 'open', R.refused_by_rule);
            if (++noChange >= 3) throw fail(`Sabi stopped: it kept wanting another app than ${r.openedName}.`, R.refused_by_rule);
            obs = null; continue;
          }
          target = await openApp(r, app, b.say); obs = null; r.fitted = null; r.running = null;
          r.browser = isBrowserApp(app);
          if (t.mode !== 'show' && !target?.noList) await fitApp(r, target, { ask: !r.browser });
          hist.push({ say: b.say, action: `open ${app.name}`, result: target?.noList ? `${app.name} is open, but Sabi cannot read it: it sees it only in pictures` : 'the app is open' });
          continue;
        }
        if (b.confirm && t.mode !== 'show') {
          const yes = await question(r, `Sabi wants to open ${hostOf(action.url)}. ${b.reason || 'It opens a new site.'} Is that OK?`);
          if (yes !== true) { hist.push({ say: b.say, action: `open ${action.url}`, result: 'the person said no' }); addStep(r, { say: b.say, kind: 'open', target: hostOf(action.url), status: 'skipped' }); obs = null; continue; }
        }
        if (r.surface) {
          const s = addStep(r, { say: b.say, kind: 'open', target: hostOf(action.url) });
          if (t.mode === 'show') { setStatus(r, 'waiting'); await waitFor(r, ['did', 'skip', 'again', 'mode']); }
          else { setStatus(r, 'acting'); await r.surface.act(action, {}); }
          endStep(r, s, 'done', stepT0); hist.push({ say: b.say, action: `open ${action.url}`, result: 'opened' }); obs = null;
          continue;
        }
        // B2: the address in the browser the person named, or their usual browser: one step, open or not
        const list = await apps();
        let browserApp = action.app ? matchApp(`open ${action.app}`, list)?.app : null;
        if (action.app && !browserApp) { hist.push({ say: b.say, action: `open ${action.url} in ${action.app}`, result: `${action.app} is not on this computer. Use a browser from APPS, or leave "app" out for the usual browser.` }); obs = null; continue; }
        if (!browserApp) {
          const def = await control.defaultBrowser?.().catch(() => null);
          browserApp = def?.ok && def.app ? list.find((a) => a.id === def.app) || null : null;
        }
        if (browserApp) {
          target = await openApp(r, browserApp, b.say, { uri: action.url });
          r.browser = true; r.fitted = null; r.running = null;
          hist.push({ say: b.say, action: `open ${action.url} in ${browserApp.name}`, result: target?.noList ? `${browserApp.name} got the address; Sabi cannot read ${browserApp.name}, so it cannot check the page` : 'opened' });
        } else {
          const s = addStep(r, { say: b.say, kind: 'open', target: hostOf(action.url) });
          if (t.mode === 'show') { setStatus(r, 'waiting'); await waitFor(r, ['did', 'skip', 'again', 'mode']); endStep(r, s, 'done', stepT0); }
          else {
            setStatus(r, 'acting');
            const res = await control.openUri(action.url);
            if (res.ok) endStep(r, s, 'done', stepT0); else failStep(r, s, res.error === 'timeout' ? R.timeout : R.action_failed, stepT0);
            if (res.ok) r.url = new URL(action.url).origin;
            hist.push({ say: b.say, action: `open ${action.url}`, result: res.ok ? 'opened in the usual browser' : `failed: ${res.error || 'the browser did not start'}` });
          }
        }
        obs = null;
        continue;
      }

      // click / type / key / scroll
      const before = obs;
      const s = addStep(r, { say: b.say, kind: KIND[action.type] || 'click', target: name, saw: obs.saw });
      const locT0 = now();
      const loc = ['click', 'type'].includes(action.type) ? await locateThing(r, obs, action, el) : { rect: null, how: 'none', ms: 0 };
      if (loc.saw === 'picture') { s.saw = 'picture'; pushTask(); }
      tm.locate = now() - locT0; tm.how = loc.how;
      if (!loc.rect && !el && ['click', 'type'].includes(action.type) && action.where) {
        // the thing is only in a picture Sabi may not take or did not find: tell the planner, do not guess
        const code = loc.how === 'no-window' ? R.no_place : R.not_found;
        failStep(r, s, code, stepT0);
        hist.push({ say: b.say, action: describe(action, name), result: loc.how === 'no-window' ? 'Sabi cannot see the app window, so it cannot find things that are not in the list. Use ids from the list, the keyboard, or ask the person.' : 'Sabi could not find that in the picture. Use ids from the list, the keyboard, or ask the person.' });
        if (++noChange >= 3) throw fail(`Sabi could not find ${action.where}.`, code);
        obs = null; continue;
      }
      const label = `${WORD[action.type] || 'Click'}${name ? ` · ${name}` : ''}`;
      // Sabi steps aside when its own window covers the thing
      if (loc.rect) { const c = centre(loc.rect); if (selfWindows().some((w) => inside(c, w))) stepAside(c); }
      const pointed = showRing(loc.rect, label, action.type);

      // yes-questions: always-ask words, new sites, anything the brain marks
      if (b.confirm && t.mode !== 'show') {
        const yes = await question(r, `Sabi wants to ${describe(action, name)}. ${b.reason || ''} Is that OK?`.replace(/\s+/g, ' '));
        if (yes !== true) {
          endStep(r, s, 'skipped', stepT0);
          hist.push({ say: b.say, action: describe(action, name), result: 'the person said no, so Sabi did not do it' });
          obs = null; continue;
        }
        if (pointed) showRing(loc.rect, label, action.type);
      }
      if (t.mode === 'step') {
        setStatus(r, 'waiting');
        const a = await waitFor(r, ['ok', 'skip', 'again', 'mode']);
        if (a.kind === 'skip') { endStep(r, s, 'skipped', stepT0); hist.push({ say: b.say, action: describe(action, name), result: 'the person skipped this step' }); obs = null; continue; }
        if (a.kind === 'again') { obs = null; endStep(r, s, 'skipped', stepT0); continue; }
      }
      let res;
      if (t.mode === 'show' || r.task.mode === 'show') {
        setStatus(r, 'waiting');
        res = await personDoes(r, obs, action, el, target, loc, label);
      } else {
        // act about 150 ms after the ring shows (0 when fast, longer when slow); never wait for animations
        const lead = SPEED[settings.get().speed]?.leadMs ?? 150;
        if (pointed && lead) await pause(r, lead);
        await guardPerson(r);
        setStatus(r, 'acting');
        const actT0 = now();
        if (pointed && action.type === 'click' && loc.rect) { const p = centre(loc.rect); const rr = ringRect({ ...p, w: 0, h: 0 }, display(loc.rect)); ring.send?.('press', { x: rr.x, y: rr.y }); }
        if (pointed && action.type === 'type') ring.send?.('type', { text: action.text });
        res = await act(r, action, el, loc);
        check(r);
        tm.act = now() - actT0; tm.input = res.how;
        if ((res.person || res.notSent) && t.mode === 'auto') {
          // B5: in Do it for me the person is never asked to do Sabi's work. The step says honestly what was not
          // done and why; the planner hears it and chooses another way (or ends and says what blocked it).
          s.say = `${b.say} Not done: ${res.error || 'Sabi could not do this here'}.`;
          const code = res.code || R.not_allowed;
          failStep(r, s, code, stepT0);
          hist.push({ say: b.say, action: describe(action, name, action.text), result: `NOT done: ${res.error || 'Sabi could not do this here'}. Do not ask the person to do it. Choose another way that works here, or use done and say what blocked you.` });
          lastDud = { key: actionKey(action, el), text: describe(action, name, action.text) };
          if (++noChange >= 3) throw fail(`Sabi stopped: ${res.error || 'it could not do this step here'}.`, code);
          obs = null; continue;
        } else if (res.person || res.notSent) {
          // Sabi cannot do this step itself here: the person does it, Sabi watches
          s.say = `${b.say} Please do this one yourself.`;
          setStatus(r, 'waiting');
          res = await personDoes(r, obs, action, el, target, loc, label);
        } else if (!res.ok) {
          const code = res.code || (res.error === 'timeout' ? R.timeout : R.action_failed);
          failStep(r, s, code, stepT0);
          hist.push({ say: b.say, action: describe(action, name), result: `failed: ${res.error || 'unknown'}` });
          lastDud = { key: actionKey(action, el), text: describe(action, name, action.text) };
          if (++noChange >= 2) throw fail(`That did not work: ${b.say}`, code);
          obs = null; continue;
        } else {
          if (obs.shot) ring.send?.('clear'); // the ring must not be in the pictures that are compared
          const chk = await checkChange(r, obs, action, el, target);
          tm.check = chk.ms;
          res = { ...res, changed: chk.changed, how2: chk.how };
          obs = chk.obs && chk.changed ? chk.obs : null;
        }
      }
      ring.send?.('clear');
      if (res.changed === false) {
        // "Nothing changed" is right for steps that may leave things as they are (Clear on an empty display...)
        const fine = mayLeaveUnchanged(action, el, before.snap);
        const text = describe(action, name, action.text);
        lastDud = { key: actionKey(action, el), text };
        r.timings.push({ ...tm, total: now() - stepT0 });
        if (fine) {
          endStep(r, s, 'done', stepT0);
          hist.push({ say: b.say, action: text, result: `nothing changed because ${fine}. That is fine: go on with the next step.` });
          log(`step ${n + 1} ${action.type} ${name || ''}: nothing changed, ${fine}`);
          obs = null; continue;
        }
        noChange++;
        if (noChange >= 2) failStep(r, s, R.no_change, stepT0); else endStep(r, s, 'done', stepT0);
        hist.push({ say: b.say, action: text, result: 'nothing changed on the screen. Do not do the same again; choose another way.' });
        if (noChange >= 2) throw fail(`That did not work: ${b.say} Nothing changed on the screen.`, R.no_change);
        addStep(r, { say: 'Nothing changed. I look again.', kind: 'look', status: 'done' });
        obs = null; continue;
      }
      noChange = 0; lastDud = null;
      endStep(r, s, res.skipped ? 'skipped' : 'done', stepT0);
      hist.push({ say: b.say, action: describe(action, name, action.text), result: res.skipped ? 'the person skipped this step' : res.how2 || 'done' });
      r.timings.push({ ...tm, total: now() - stepT0 });
      log(`step ${n + 1} ${action.type} ${name || ''}: observe ${tm.observe} (${tm.saw}) think ${tm.think} locate ${tm.locate} act ${tm.act ?? '-'} (${tm.input || '-'}) check ${tm.check ?? '-'} = ${now() - stepT0} ms (${loc.how})`);
    }
  }
  const elOf = (obs, action) => (action?.target ? obs?.snap?.elements?.find((e) => e.id === action.target) || null : null);
  /**
   * B8: the next certain step the planner sent with its last answer, or null (then the planner is asked). Its
   * thing must be in the fresh list with the same role and name, once: ids can move when the list changes.
   */
  function queued(r, obs) {
    const q = r.queue?.shift();
    if (!q) return null;
    const action = { ...q.action };
    if (action.target) {
      if (!q.from || !obs?.snap?.ok) { r.queue = null; return null; }
      const same = (obs.snap.elements || []).filter((e) => e.role === q.from.role && e.name === q.from.name);
      if (same.length !== 1) { r.queue = null; return null; }
      action.target = same[0].id;
    }
    return { say: `I ${describe(action, q.from?.name, action.text)}.`, action, confirm: false, taskId: r.taskId, queued: true };
  }
  /** One brain call, with one retry on a passing error. Throws a plain error when it cannot answer. */
  async function askBrain(r, body) {
    r.stage = 'plan';
    const t0 = now();
    let b = await brain.step(body, r.abort.signal);
    check(r);
    if (b.error && b.status !== 402 && !/stopped/.test(b.error)) { await pause(r, 300); b = await brain.step(body, r.abort.signal); check(r); }
    (r.plannerMs ||= []).push(now() - t0);
    if (b.error) throw fail(b.error, brainCode(b));
    return b;
  }
  /** The planner's failure as a code: no answer, no classes left, or an error it answered with. */
  const brainCode = (b) => (b.status === 402 ? R.out_of_credits : !b.status ? R.server_unreachable : R.planner_error);

  /** Show me (or a step Sabi cannot do): the person does it. Ends on "I did it", skip, or the change Sabi expects. */
  async function personDoes(r, obs, action, el, target, loc, label) {
    let watching = true;
    (async () => {
      const keyBefore = listKey(obs.snap);
      while (watching && run === r && !r.stopped) {
        await sleep(400);
        if (!watching || run !== r || r.stopped) return;
        const o = await observe(r, target).catch(() => null);
        if (!o || !watching) continue;
        const exp = o.snap.ok && obs.snap.ok ? expectedChange(obs.snap, o.snap, action, el) : null;
        if ((exp || (o.snap.ok && obs.snap.ok && listKey(o.snap) !== keyBefore)) && reply('did', { how: exp || 'the screen changed' })) return;
      }
    })().catch(() => {});
    try {
      for (;;) {
        const a = await waitFor(r, ['did', 'skip', 'again', 'mode']);
        if (a.kind === 'again') { if (loc?.rect) showRing(loc.rect, label, action.type); continue; }
        if (a.kind === 'mode') { if (r.task.mode === 'show') continue; return { ok: true, skipped: true, changed: true, how2: 'the mode changed' }; }
        if (a.kind === 'skip') return { ok: true, skipped: true, changed: true };
        return { ok: true, changed: true, how2: a.how || 'the person did it' };
      }
    } finally { watching = false; }
  }

  /** The person took the mouse (or pressed Escape) during a task: pause and ask. */
  async function guardPerson(r) {
    if (!r.personMoved) return;
    r.personMoved = false;
    const yes = await question(r, 'You used the mouse or pressed Escape. Should Sabi go on?');
    if (yes !== true) { stop('the person took over'); throw new Stopped(); }
  }
  function watchCursor(r) {
    if (!cursor) return;
    let last = cursor();
    r.cursorTimer = setInterval(() => {
      if (run !== r || r.stopped) return clearInterval(r.cursorTimer);
      const p = cursor(); if (!p) return;
      const moved = Math.hypot(p.x - last.x, p.y - last.y) > 12;
      const ours = r.expectCursor && inside(p, { x: r.expectCursor.x - 6, y: r.expectCursor.y - 6, width: r.expectCursor.w + 12, height: r.expectCursor.h + 12 });
      if (moved && !ours && now() - (r.lastInputAt || 0) > 500 && r.task.status !== 'asking' && r.task.mode === 'auto') r.personMoved = true;
      last = p;
    }, 150);
  }
  function personKey(key) {
    const r = run; if (!r) return;
    if (key === 'Escape' && r.lastKey?.key === 'Escape' && now() - r.lastKey.at < 500) return; // Sabi's own Escape
    if (r.task.mode === 'auto' && ['acting', 'looking', 'thinking'].includes(r.task.status)) r.personMoved = true;
  }

  /** A question typed while a lesson runs is a question, never a new task (Teach me). */
  function askInLesson(text) {
    const r = run;
    if (!r || r.task.mode !== 'teach') return false;
    const q = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!q) throw new Error('Please say what you want to know.');
    if (!reply('ask', { text: q })) (r.asks ||= []).push(q);
    return true;
  }
  async function start({ text, mode }) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!clean) throw new Error('Please say what you want Sabi to do.');
    if (run && run.task.mode === 'teach' && askInLesson(clean)) return { id: run.task.id, asked: true };
    if (run) throw new Error('Sabi is still busy. Stop this task first.');
    const chosen = MODES.includes(mode) ? mode : settings.get().mode;
    // T1: a lesson when the person chose Teach me, or when their words ask to be taught (decided here, in code)
    const m = chosen === 'teach' || wantsLesson(clean) ? 'teach' : chosen;
    const t = newTask(clean, m);
    const r = { task: t, abort: new AbortController(), waiter: null, stopped: false, taskId: null, timings: [], timing: {}, surface: null };
    if (m !== 'teach' && browserSurface && settings.get().browserOn && looksLikeWeb(clean)) {
      try { r.surface = await browserSurface(); } catch (e) { log('browser not available', e.message); }
    }
    run = r; lastTask = t;
    replay.record('task', { mode: m, task: clean });
    telemetry.track('task_started', { mode: m, lesson: m === 'teach' });
    log(`[task] start, mode ${m}${m !== chosen ? ` (chosen ${chosen})` : ''}`);
    pushTask(); pushState();
    watchCursor(r);
    (async () => {
      let end;
      try { end = await loop(r); finish(r, end === 'done' ? 'done' : 'stopped'); }
      catch (e) {
        if (e.stopped) { if (!r.ended) finish(r, 'stopped'); return; }
        log('task failed:', e.stack || e.message);
        // a bug (not a plain failure the person is told about): its stack goes in the report, with the stage
        if (!e.plain) telemetry.error(e, { source: 'main', handled: true, component: r.stage || null });
        finish(r, 'error', e.plain ? e.message : 'Something went wrong. Sabi stopped.', e.plain ? e.code || R.other : R.unexpected);
      }
    })();
    return { id: t.id };
  }

  // ---------------------------------------------------------------- the contract calls
  async function call(name, p = {}) {
    switch (name) {
      case 'state': return state();
      case 'task.start': return start(p || {});
      case 'task.stop': stop('button'); return undefined;
      case 'task.answer': reply('answer', { yes: !!p?.yes, text: typeof p?.text === 'string' ? p.text : undefined }); return undefined;
      case 'task.ok': reply('ok'); return undefined;
      case 'task.skip': reply('skip'); return undefined;
      case 'task.did': reply('did'); return undefined;
      case 'task.again': reply('again'); return undefined;
      // Teach me (v4)
      case 'task.next': if (!reply('next')) reply('skip'); return undefined;
      case 'task.back': reply('back'); return undefined;
      case 'task.ask': {
        if (!run || run.task.mode !== 'teach') throw new Error('There is no lesson running. Start one, for example: "teach me LibreOffice Calc".');
        askInLesson(p?.text);
        return undefined;
      }
      case 'task.point': {
        if (!run || run.task.mode !== 'teach' || !run.lesson) throw new Error('"What is this?" works during a lesson.');
        if (perms.point !== 'ok') throw new Error('Sabi cannot catch a click on this screen.');
        if (picker.active) return undefined;
        if (!reply('point')) run.wantPoint = true;
        return undefined;
      }
      case 'task.point.cancel': picker.cancel('person'); return undefined;
      case 'ring.picked': picker.picked(p || {}); return undefined;
      case 'perm.ask': return askPerm(p?.kind);
      case 'settings.set': {
        const before = settings.get();
        const patch = { ...(p || {}) };
        settings.set(patch);
        const after = settings.get();
        // only the NAME of a setting that changed, never its value
        const pub = settings.public();
        for (const k of Object.keys(patch)) if (k in pub && JSON.stringify(before[k]) !== JSON.stringify(after[k])) telemetry.track('setting_changed', { key: k });
        // a lesson stays a lesson (Sabi never starts clicking in the middle of one); the other modes switch
        if (run && 'mode' in patch && run.task.mode !== after.mode && run.task.mode !== 'teach' && after.mode !== 'teach') { run.task.mode = after.mode; reply('mode'); pushTask(); }
        replay.record('settings', { changed: Object.keys(patch) });
        d.onSettings?.(after, before);
        pushState();
        return settings.public();
      }
      case 'history.open': { const h = history.get(p?.id); if (!h) throw new Error('That task is not in the list any more.'); return h; }
      case 'history.clear': history.clear(); pushState(); return undefined;
      case 'history.again': { const h = history.get(p?.id); if (!h) throw new Error('That task is not in the list any more.'); return start({ text: h.text, mode: h.mode }); }
      case 'voice.sample': if (speak) await speak('Hello. I am Sabi. I will say each step as I do it.'); return undefined;
      case 'ring.ready': ring.ready?.(); return undefined;
      default: {
        if (browserApi[name]) return browserApi[name](p);
        throw new Error('Sabi does not know how to do that yet.');
      }
    }
  }

  return {
    call, state, init, stop, focusChanged, personKey, restoreSession, get running() { return !!run; }, get task() { return lastTask; }, report: () => (run ? { timings: run.timings, launchMs: run.timing.launchMs ?? null } : last), perms,
    // the live checks (tests/sandbox/teach-map.cjs) read the screen map of the running task: parts, sources, places
    get map() { return run?.map ? { entries: run.map.entries.map((e) => ({ ...e })), frame: run.map.frame, coords: run.map.snap?.coords, win: run.win?.rect || null, picture: run.map.picture, why: run.map.why, ms: run.map.ms, model: run.map.model, maps: run.timing.maps || [] } : null; },
  };
}

// Symbols read badly to a vision model ("×" looks like a close button): say them in words as well.
const SYMBOL = { '×': 'times (×)', '÷': 'divide (÷)', '−': 'minus (−)', '-': 'minus (-)', '+': 'plus (+)', '=': 'equals (=)', '⌫': 'backspace (⌫)', '✕': 'close (✕)', '%': 'percent (%)', '√': 'square root (√)', '.': 'decimal point (.)' };
const ROLE_WORD = { button: 'button', menuitem: 'menu entry', tab: 'tab', link: 'link', textbox: 'text box', checkbox: 'tick box', radio: 'round choice', option: 'item', cell: 'item', combobox: 'drop-down', switch: 'switch' };
/** A box that holds a date or a time (by its name or the value it shows). */
function isDateTimeBox(el) {
  if (!el || !['textbox', 'spinbutton', 'combobox'].includes(el.role)) return false;
  return DATE_TIME.test(el.name || '') || DATE_TIME.test(el.desc || '') || DATE_TIME_VALUE.test(String(el.value || ''));
}
function describeForPicture(el, snap) {
  const where = snap?.title ? ` in the "${String(snap.title).slice(0, 40)}" window` : snap?.app ? ` in ${snap.app}` : '';
  const role = ROLE_WORD[el.role] || el.role || 'thing';
  if (['textbox', 'spinbutton', 'combobox'].includes(el.role)) return `the ${el.name ? `"${el.name}" ` : ''}${role}${el.value ? ` that shows "${String(el.value).slice(0, 30)}"` : ''}${where}`;
  const name = SYMBOL[el.name] || (el.name ? `"${el.name}"` : '');
  return `the ${name ? `${name} ` : ''}${role}${where}`;
}
/** The person's own date and time, so "tomorrow at 3" means something to the planner. */
const today = (ms) => { try { return new Date(ms).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return new Date(ms).toISOString(); } };
const hostOf = (u) => { try { return new URL(u).host; } catch { return String(u || ''); } };
function describe(action, name, text) {
  switch (action.type) {
    case 'click': return `press ${name ? `"${name}"` : 'it'}`;
    case 'type': return text ? `type "${text}" into ${name ? `"${name}"` : 'the box'}` : `type into ${name ? `"${name}"` : 'the box'}`;
    case 'key': return `press the ${action.key} key`;
    case 'scroll': return `scroll ${action.direction || 'down'}`;
    default: return action.type;
  }
}

module.exports = { createEngine, describe, describeForPicture, listKey, goodList, isDateTimeBox, MAX_STEPS };
