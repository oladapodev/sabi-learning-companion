// The step loop for one task. Electron-free so it can be tested with fakes (desktop/tests/task.test.cjs).
// Each step: read the screen, ask the brain for ONE step, show it (Sabi points), then, depending on the mode
// at that moment, wait for the person (Show me), wait for OK (Do one step) or do it after a short pause
// (Do it for me). Steps that need a yes always wait for one. The mode can change at any time.
const MAX_STEPS = 25;

class Stopped extends Error { constructor() { super('stopped'); this.stopped = true; } }

function describe(action, el) {
  const name = el?.name ? `"${el.name}"` : '';
  switch (action.type) {
    case 'click': return `press ${name || 'it'}`;
    case 'type': return `type into ${name || 'the box'}`;
    case 'key': return `press the ${action.key} key`;
    case 'scroll': return `scroll ${action.direction || 'down'}`;
    case 'open': { let h = action.url; try { h = new URL(action.url).host; } catch { /* keep */ } return `open ${h}`; }
    default: return action.type;
  }
}
/** The history line sent back to the brain (typed text is included there, never in the replay log). */
function historyAction(action, el) {
  if (action.type === 'type') return `type "${action.text}" into ${el?.name ? `"${el.name}"` : action.target}`;
  return describe(action, el);
}

function createTaskRunner({ brain, getSettings, setSettings = () => {}, replay = { record() {} }, ui, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  let run = null; // the running task, or null

  const speed = () => ({ slow: { charMs: 130, autoPauseMs: 1600 }, normal: { charMs: 65, autoPauseMs: 900 }, fast: { charMs: 25, autoPauseMs: 350 } }[getSettings().speed] || { charMs: 65, autoPauseMs: 900 });

  function publish() {
    if (!run) return ui.update({ task: null });
    const { task, where, status, lines, current, stepNo, paused } = run;
    ui.update({ task: { text: task, where, status, lines, current, stepNo, paused, mode: getSettings().mode, max: MAX_STEPS } });
  }
  const line = (who, text, extra = {}) => { run.lines.push({ who, text, ...extra }); if (run.lines.length > 80) run.lines.shift(); };
  const setCurrent = (c) => { run.current = c; publish(); };

  /** Waits for one of the allowed replies. A mode change or a stop interrupts the wait. */
  function waitReply(allowed) {
    return new Promise((resolve, reject) => { run.waiter = { allowed, resolve, reject }; });
  }
  function check() { if (!run || run.stopped) throw new Stopped(); }
  /** A sleep that ends early on stop, pause or a mode change. */
  async function pauseFor(ms) {
    const start = Date.now();
    while (Date.now() - start < ms) { check(); if (run.paused || run.modeChanged) return false; await sleep(Math.min(100, ms)); }
    return true;
  }

  async function act(r, surface, action, el) {
    run.status = 'acting'; setCurrent({ kind: 'working', say: r.say, buttons: getSettings().mode === 'auto' ? ['pause'] : [] });
    ui.press?.();
    replay.record('action', { step: run.stepNo, mode: getSettings().mode, type: action.type, target: el?.name || null, role: el?.role || null, text: action.text });
    const res = await surface.act(action, { charMs: speed().charMs, shouldStop: () => !run || run.stopped, el });
    check();
    await surface.settle?.(action);
    replay.record('result', { step: run.stepNo, ok: !!res.ok, error: res.error || null });
    return res;
  }

  function waitForPerson(surface, screen, action, el, spot) {
    const reply = waitReply(['did', 'again', 'lost', 'observed', 'changed']);
    if (!surface.observe || screen.image) return reply;
    const active = run;
    const waiter = active.waiter;
    let timer;
    const observe = async () => {
      if (run !== active || active.waiter !== waiter) return;
      try {
        const outcome = await surface.observe(screen, action, el, spot);
        if (run !== active || active.waiter !== waiter) return;
        if (outcome?.spot) {
          if (JSON.stringify(spot) !== JSON.stringify(outcome.spot)) {
            spot = outcome.spot;
            ui.point(spot, active.current?.say);
            setCurrent({ ...active.current, place: spot });
          }
        }
        else if (outcome) {
          active.waiter = null;
          waiter.resolve(typeof outcome === 'string' ? { kind: outcome } : outcome);
          return;
        }
      } catch { /* Leave the manual controls available if reading fails. */ }
      if (run === active && active.waiter === waiter) timer = setTimeout(observe, 1200);
    };
    if (surface.observe && !screen.image) timer = setTimeout(observe, 1200);
    return reply.finally(() => clearTimeout(timer));
  }

  async function handleStep(r, surface, screen) {
    const action = r.action;
    const el = action.target ? screen.elements.find((e) => e.id === action.target) : null;
    const spot = el ? await surface.spotFor(el, screen) : null;
    const place = spot?.kind === 'map' ? spot : action.approximate ? { kind: 'approximate', frame: { w: screen.w, h: screen.h }, rect: { x: action.x - 12, y: action.y - 12, w: 24, h: 24 } } : null;
    check();
    ui.point(spot, r.say);
    ui.say(r.say);
    replay.record('step', { step: run.stepNo, mode: getSettings().mode, say: r.say, ms: r.ms, action: { type: action.type, target: el?.name || null, role: el?.role || null, text: action.text }, confirm: !!r.confirm });

    if (action.type === 'ask') {
      if (r.secret) {
        setCurrent({ kind: 'secret', say: r.say, buttons: ['did'] });
        await waitReply(['did']);
        return { result: 'the person typed it themselves', note: 'You typed it yourself.' };
      }
      if (r.limit) return { end: 'limit' };
      setCurrent({ kind: 'ask', say: r.say, input: true, buttons: ['did'] });
      const rep = await waitReply(['answer', 'did']);
      if (rep.kind === 'answer') { line('you', rep.text); return { result: `the person answered: ${rep.text}` }; }
      return { result: 'the person did it themselves' };
    }
    if (action.type === 'done') return { end: 'done' };
    if (action.type === 'wait') { await pauseFor(900); return { result: 'waited' }; }

    for (;;) {
      check();
      run.modeChanged = false;
      const mode = getSettings().mode;
      const can = mode === 'show' ? 'person' : surface.canAct?.(action) ?? true;
      if (can === 'person') {
        setCurrent({ kind: 'show', say: r.say, buttons: surface.observe ? ['did', 'again', 'lost'] : ['did', 'again'], place });
        const rep = await waitForPerson(surface, screen, action, el, spot);
        if (rep.kind === 'mode' && !surface.observe) continue;
        if (rep.kind === 'changed') {
          const note = 'The window changed. Let’s look at what you see now.';
          return { result: 'the window changed; completion is uncertain, re-check the current state', note, replan: true, changed: true };
        }
        if (rep.kind === 'lost' || rep.kind === 'mode') {
          return { result: 'the person has not confirmed this step; look again', note: 'Let’s look at this window again.', replan: true };
        }
        if (rep.kind === 'again') { ui.point(spot, r.say); ui.say(r.say); continue; }
        await surface.settle?.({ type: 'person' });
        return { result: rep.difference || 'the person did it', note: 'You did it.' };
      }
      // Do one step / Do it for me
      if (can === 'ask-app') {
        setCurrent({ kind: 'permission', say: `May Sabi press buttons in ${surface.name}? Sabi uses the app's own buttons, not your mouse.`, buttons: ['allow', 'showme'] });
        const rep = await waitReply(['allow', 'showme']);
        if (rep.kind === 'allow') setSettings({ allowApps: [...getSettings().allowApps, String(surface.name).toLowerCase()] });
        if (rep.kind === 'showme') setSettings({ mode: 'show' });
        continue;
      }
      if (r.confirm) {
        const reason = r.reason ? ` ${r.reason}` : '';
        // the same always-ask action again right after it worked: say so plainly (a second Send is a second message)
        const question = r.again ? `Sabi already did this: ${describe(action, el)}. Do it a second time?` : `Sabi wants to ${describe(action, el)}.${reason} Is that OK?`;
        setCurrent({ kind: 'confirm', say: r.say, question, buttons: ['yes', 'no'] });
        ui.point(spot, question); // the caption by Sabi asks the same question, not "I am clicking..." 
        replay.record('confirm', { step: run.stepNo, asked: true, what: describe(action, el) });
        const rep = await waitReply(['yes', 'no']);
        if (rep.kind === 'mode') continue;
        replay.record('confirm', { step: run.stepNo, answer: rep.kind });
        if (rep.kind === 'no') return { result: 'the person said no, so Sabi did not do it', note: 'You said no. Sabi did not do it.' };
      } else if (mode === 'step') {
        setCurrent({ kind: 'ok', say: r.say, buttons: ['ok', 'skip'] });
        const rep = await waitReply(['ok', 'skip']);
        if (rep.kind === 'mode') continue;
        if (rep.kind === 'skip') return { result: 'the person skipped this step', note: 'Skipped.' };
      } else {
        setCurrent({ kind: 'working', say: r.say, buttons: ['pause'] });
        const full = await pauseFor(speed().autoPauseMs);
        if (run.paused) { setCurrent({ kind: 'paused', say: r.say, buttons: ['resume'] }); await waitReply(['resume']); run.paused = false; continue; }
        if (!full) continue; // the mode changed during the pause
      }
      const res = await act(r, surface, action, el);
      if (res.ok) return { result: 'done', note: 'Done.' };
      if (res.error === 'password') return { result: 'refused: password box', note: 'That is a password box. Please type it yourself.' };
      return { result: `failed: ${res.error || 'unknown'}`, note: 'That did not work. Sabi will look again.' };
    }
  }

  async function loop(surface) {
    const history = [];
    let taskId = null;
    for (;;) {
      check();
      if (run.stepNo >= MAX_STEPS) { line('sabi', `That was ${MAX_STEPS} steps. I stop here so nothing goes wrong.`); return 'limit'; }
      run.status = 'thinking'; setCurrent({ kind: 'thinking', say: '', buttons: [] });
      ui.thinking?.();
      let screen;
      try { screen = await surface.snapshot(); } catch (e) { log('snapshot failed', e.message); screen = null; }
      check();
      if (!screen) {
        setCurrent({ kind: 'error', say: 'Sabi cannot read this screen right now.', buttons: ['retry'] });
        await waitReply(['retry']); continue;
      }
      const t0 = Date.now();
      const { image, ...data } = screen;
      if (surface.kind === 'desktop') {
        const editor = screen.app === 'gnome-text-editor';
        data.title = editor && /\(Draft\)/.test(screen.title) ? '(Draft)' : '';
        if (editor && !screen.popup && screen.title) {
          const documentName = screen.title.replace(/(?: \(Draft\))? - Text Editor$/, '');
          data.elements = screen.elements.filter((element) => element.role !== 'label' || element.name !== documentName);
        }
      }
      const r = await brain.step({ image, task: run.task, mode: getSettings().mode, surface: surface.kind, screen: data, history: history.slice(-8).map(({ key, confirmed, ...h }) => h), taskId, settings: { askWords: getSettings().extraAskWords } }, run.abort.signal);
      check();
      if (r.error) {
        if (r.status === 402) { line('sabi', r.error); setCurrent({ kind: 'error', say: r.error, buttons: [] }); return 'no-credit'; }
        setCurrent({ kind: 'error', say: r.error, buttons: ['retry'] });
        await waitReply(['retry']); continue;
      }
      if (r.action.type === 'done' && screen.app === 'gnome-text-editor' && /\bsav(?:e|ing)\b/i.test(run.task)
          && (/\(Draft\)/.test(screen.title || '') || (screen.popup && /save/i.test(screen.title || '')))) {
        r.action = { type: 'ask' };
        r.say = 'I can’t see a saved file yet. What do you see?';
      }
      taskId = r.taskId || taskId;
      run.stepNo = r.step || run.stepNo + 1;
      // Never do the same thing a third time in a row without asking: the page may not show that it worked.
      const key = JSON.stringify([r.action.type, r.action.target, r.action.text, r.action.key, r.action.url]);
      const same = history.length >= 2 && history.slice(-2).every((h) => h.key === key && h.result === 'done');
      const last = history.at(-1);
      if (r.confirm && last && last.key === key && last.confirmed && last.result === 'done') r.again = true;
      if (same && !['ask', 'done', 'wait', 'scroll'].includes(r.action.type)) {
        r.say = 'I already did this twice. Is the task finished? Tell me what you see, or press Stop.';
        r.action = { type: 'ask' }; r.confirm = false;
      }
      r.ms = Date.now() - t0;
      log(`step ${run.stepNo} ${r.action.type} in ${r.ms} ms`);
      run.status = 'waiting';
      const out = await handleStep(r, surface, screen);
      if (out.end) {
        if (out.end === 'done' && run.changedStep) run.recap.push(run.changedStep);
        run.finalSay = r.say;
        return out.end;
      }
      run.changedStep = out.changed ? r.say : null;
      line('sabi', r.say, { note: out.note || null });
      if (!out.replan && out.note && !/skipped|failed|refused|said no/i.test(out.result)) run.recap.push(r.say);
      history.push({ say: r.say, action: historyAction(r.action, screen.elements.find((e) => e.id === r.action.target)), result: out.result, key, confirmed: !!r.confirm });
    }
  }

  return {
    get running() { return !!run; },
    async start({ task, surface, where }) {
      if (run && !['done', 'stopped', 'error', 'limit', 'no-credit'].includes(run.status)) return 'busy';
      run = { task, where, surface, status: 'thinking', lines: [{ who: 'you', text: task }], current: null, stepNo: 0, paused: false, stopped: false, waiter: null, recap: [], modeChanged: false, abort: new AbortController() };
      const me = run;
      replay.record('task', { mode: getSettings().mode, surface: surface.kind, where: where || surface.name || null, task });
      publish();
      let end;
      try { end = await loop(surface); } catch (e) { end = e.stopped ? 'stopped' : 'error'; if (!e.stopped) log('task failed', e.stack || e.message); }
      if (run !== me) return end; // replaced by a newer task
      replay.record('end', { how: end, steps: run.stepNo, ...(end === 'done' ? { recap: run.recap } : {}) });
      run.status = end === 'done' ? 'done' : end;
      if (end === 'done') { run.current = { kind: 'done', say: run.finalSay || 'Done.', recap: run.recap, buttons: ['close'] }; ui.celebrate?.(); }
      else if (end === 'error') run.current = { kind: 'error', say: 'Something went wrong. Sabi stopped.', buttons: ['close'] };
      else if (end === 'limit') run.current = { kind: 'limit', say: `Sabi stops after ${MAX_STEPS} steps. Start the task again to go on.`, buttons: ['close'] };
      else if (end === 'stopped') run.current = { kind: 'stopped', say: 'Stopped. Sabi will not do anything else.', buttons: ['close'] };
      else if (end === 'no-credit') run.current = { kind: 'error', say: run.lines.at(-1)?.text, buttons: ['close'] };
      ui.home();
      publish();
      return end;
    },
    reply(rep) {
      if (!run) return false;
      if (rep.kind === 'close' && ['done', 'stopped', 'error', 'limit', 'no-credit'].includes(run.status)) { run = null; publish(); return true; }
      if (rep.kind === 'pause') { run.paused = true; publish(); return true; }
      const w = run.waiter;
      if (!w || !w.allowed.includes(rep.kind)) return false;
      run.waiter = null; w.resolve(rep); return true;
    },
    modeChanged() {
      if (!run) return;
      run.modeChanged = true;
      replay.record('mode', { mode: getSettings().mode, during: run.stepNo });
      const w = run.waiter;
      if (w && !w.allowed.includes('resume')) { run.waiter = null; w.resolve({ kind: 'mode' }); }
      publish();
    },
    stop(reason = 'button') {
      if (!run || run.stopped) return false;
      run.stopped = true; run.abort.abort();
      replay.record('stop', { reason });
      const w = run.waiter; run.waiter = null; w?.reject(new Stopped());
      return true;
    },
    state: () => run,
  };
}

module.exports = { createTaskRunner, describe, historyAction, MAX_STEPS };
