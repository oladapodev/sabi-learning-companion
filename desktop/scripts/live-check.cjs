// LIVE CHECK, for the owner to run on the real desktop (it moves the real mouse and types):
//   cd desktop && npm run helper:live-check
// It asks the system for control once (the system's own window: choose the screen, then Share / Allow), then runs
// three tasks in "Do it for me" and measures every step:
//   1. "Open Calculator and work out 12 times 7"                (PASS when the display shows 84)
//   2. a line of text in a Text Editor started here with a throwaway profile (PASS when the text is in the window)
//   3. a new folder in a temp directory with Files               (PASS when the folder exists on disk)
// Writes desktop/live-check-report.json. Press Ctrl+Alt+Esc (or move the mouse) at any time to stop or pause.
// Needs the Sabi server on 127.0.0.1:8787 (npm run server in the repo root).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REPORT = path.join(__dirname, '..', 'live-check-report.json');

module.exports = async (ctx) => {
  const { engine, settings, log } = ctx;
  const report = { started: new Date().toISOString(), session: process.env.XDG_SESSION_TYPE, tasks: [] };
  const save = () => fs.writeFileSync(REPORT, JSON.stringify(report, null, 1));
  const started = [];
  const waitEnd = async (ms = 180000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const t = engine.task; if (t && ['done', 'stopped', 'error'].includes(t.status)) return t; if (t?.status === 'asking') log('Sabi asks:', t.question?.text); await sleep(100); } engine.stop('live check timeout'); return engine.task; };
  async function runTask(name, text, check) {
    const t0 = Date.now();
    log(`---- ${name}: ${text}`);
    await engine.call('task.start', { text, mode: 'auto' });
    const t = await waitEnd();
    const rep = engine.report() || {};
    let pass = false, detail = null;
    try { [pass, detail] = await check(t); } catch (e) { detail = e.message; }
    const row = { name, text, result: pass ? 'PASS' : 'FAIL', status: t?.status, error: t?.error, detail, totalMs: Date.now() - t0, launchMs: rep.launchMs ?? null,
      steps: (t?.steps || []).map((s) => ({ kind: s.kind, target: s.target, status: s.status, ms: s.ms })), timings: rep.timings || [] };
    report.tasks.push(row); save();
    log(`${row.result} ${name} in ${row.totalMs} ms`);
    return row;
  }
  try {
    settings.set({ mode: 'auto', realInput: 'yes', speed: 'normal', useVision: true });
    log('Asking the system for control. Choose your screen and allow it in the system window.');
    const perm = await engine.call('perm.ask', { kind: 'control' }).catch((e) => ({ status: 'error', error: e.message }));
    report.permission = perm;
    report.path = ctx.control.info.path;
    save();
    if (perm.status !== 'ok') throw new Error(`control was not allowed: ${perm.error || perm.status}`);

    // 1. Calculator
    await runTask('calculator', 'Open Calculator and work out 12 times 7', async () => {
      const w = (await ctx.reader.list()).windows?.find((x) => /calculator/i.test(x.app));
      const snap = w ? await ctx.reader.snapshot(w.window, { pid: w.pid, title: w.title }) : null;
      const shown = snap?.elements?.filter((e) => e.role === 'textbox').map((e) => e.value).filter(Boolean) || [];
      return [shown.some((v) => /\b84\b/.test(v)), shown];
    });

    // 2. Text Editor with a throwaway profile (its own config, data and state folders, a new instance)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-live-'));
    for (const d of ['config', 'data', 'state', 'cache']) fs.mkdirSync(path.join(tmp, d));
    const env = { ...process.env, XDG_CONFIG_HOME: path.join(tmp, 'config'), XDG_DATA_HOME: path.join(tmp, 'data'), XDG_STATE_HOME: path.join(tmp, 'state'), XDG_CACHE_HOME: path.join(tmp, 'cache') };
    delete env.NO_AT_BRIDGE;
    const editor = spawn('gnome-text-editor', ['--standalone', '--new-window'], { env, stdio: 'ignore', detached: false });
    started.push(editor);
    let edWin = null;
    for (let i = 0; i < 60 && !edWin; i++) { await sleep(200); edWin = (await ctx.reader.list(editor.pid)).windows?.[0] || null; }
    if (edWin) engine.focusChanged(edWin);
    const line = 'Sabi live check: hello';
    await runTask('text-editor', `Write the line "${line}" in this Text Editor window`, async () => {
      if (!edWin) return [false, 'the Text Editor window did not open'];
      const snap = await ctx.reader.snapshot(edWin.window, { pid: edWin.pid, title: edWin.title });
      const texts = snap?.elements?.filter((e) => e.role === 'textbox').map((e) => e.value || '') || [];
      return [texts.some((v) => v.includes(line)), { boxes: texts.length }];
    });

    // 3. Files: a new folder in a temp directory
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-files-'));
    const files = spawn('nautilus', ['--new-window', dir], { env: { ...process.env, NO_AT_BRIDGE: '' }, stdio: 'ignore' });
    started.push(files);
    let fWin = null;
    for (let i = 0; i < 60 && !fWin; i++) { await sleep(200); fWin = (await ctx.reader.list()).windows?.find((w) => /nautilus|files/i.test(w.app) && w.title.includes(path.basename(dir))) || null; }
    if (fWin) engine.focusChanged(fWin);
    await runTask('files', 'Make a new folder called sabi-test in this Files window', async () => [fs.existsSync(path.join(dir, 'sabi-test')), fs.readdirSync(dir)]);
  } catch (e) {
    report.error = e.message;
    log('live check stopped:', e.message);
  }
  report.pass = report.tasks.length === 3 && report.tasks.every((t) => t.result === 'PASS');
  const steps = report.tasks.flatMap((t) => t.timings);
  const med = (k) => { const v = steps.map((s) => s[k]).filter((x) => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  report.median = { observe: med('observe'), think: med('think'), locate: med('locate'), act: med('act'), check: med('check'), total: med('total') };
  save();
  log(`LIVE CHECK ${report.pass ? 'PASS' : 'FAIL'}: ${report.tasks.map((t) => `${t.name} ${t.result}`).join(', ')} -> ${REPORT}`);
  for (const p of started) { try { p.kill(); } catch { /* already gone */ } }
  await sleep(300);
  ctx.app.quit();
};
