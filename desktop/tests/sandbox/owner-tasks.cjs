// The owner's five tasks of 3 Dec 2026, run live in the throwaway desktop (tests/sandbox/desktop.sh): real GNOME
// Shell (headless), real apps started through their desktop entries, the real accessibility reader, the real
// planner on a test server (SABI_SERVER, own port, throwaway data). Input is never sent (SABI_DRY=1, the
// realInput setting is 'no', so presses go through the apps' own accessibility actions); apps are started for
// real (SABI_REAL_LAUNCH=1). Only these sandbox apps are offered to the planner (APPS), never the owner's list.
//
//   SABI_SERVER=http://127.0.0.1:8797 tests/sandbox/desktop.sh node tests/sandbox/owner-tasks.cjs [variant]
// variant: 'owner' (default: the five tasks in order) | 'hidden-zen' | 'hidden-firefox' (the browser already runs
// without accessibility, as when it was started from a shell that exports NO_AT_BRIDGE=1)
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createEngine } = require('../../lib/engine.cjs');
const { createControl } = require('../../lib/control.cjs');
const { createReader } = require('../../lib/native.cjs');
const { createBrain } = require('../../lib/brain.cjs');
const { createSettings } = require('../../lib/settings.cjs');
const { createHistory } = require('../../lib/history.cjs');

if (!process.env.SABI_ISOLATED || !process.env.SABI_SANDBOX_HOME) { console.error('Run inside tests/sandbox/desktop.sh (throwaway desktop).'); process.exit(2); }
if (process.env.HOME !== process.env.SABI_SANDBOX_HOME) { console.error('HOME is not the throwaway home.'); process.exit(2); }
const SANDBOX_APPS = ['org.gnome.Calculator.desktop', 'org.gnome.Calendar.desktop', 'org.gnome.TextEditor.desktop', 'firefox.desktop', 'app.zen_browser.zen.desktop'];
const variant = process.argv[2] || 'owner';
const TASKS = {
  owner: [
    'Open Calculator and work out 12 times 7',
    'open zen broser and go to oladapo.dev',
    'zen browser is alredy open cna you chkec it nad visist oladapo.dev',
    'open firefox and od i then',
    'what are the apps i have on my sysytem huh',
  ],
  'hidden-zen': ['open zen broser and go to oladapo.dev', 'what is open now?'],
  'hidden-firefox': ['open firefox and go to example.org', 'what is open now?'],
  calendar: ['Open Calendar and make an event called Test tomorrow at 3 pm'],
}[variant];

const home = process.env.HOME;
const out = { variant, started: new Date().toISOString(), tasks: [] };
(async () => {
  const env = { ...process.env, SABI_DRY: '1', SABI_REAL_LAUNCH: '1', SABI_DRY_LOG: path.join(home, 'dry.jsonl') };
  delete env.NO_AT_BRIDGE;
  if (variant === 'hidden-zen') {
    // the owner's situation: Zen was started earlier without accessibility (NO_AT_BRIDGE=1 from their shell)
    const z = spawn('flatpak', ['run', 'app.zen_browser.zen'], { env: { ...process.env, NO_AT_BRIDGE: '1' }, stdio: 'ignore', detached: true });
    z.unref();
    out.preStartedZenPid = z.pid;
    await new Promise((r) => setTimeout(r, 12000));
  }
  if (variant === 'hidden-firefox') {
    // the same with Firefox: started before Sabi, from a shell that exports NO_AT_BRIDGE=1
    const f = spawn('firefox', ['about:blank'], { env: { ...process.env, NO_AT_BRIDGE: '1', GNOME_ACCESSIBILITY: '0' }, stdio: 'ignore', detached: true });
    f.unref();
    out.preStartedFirefoxPid = f.pid;
    await new Promise((r) => setTimeout(r, 12000));
  }
  const control = createControl({ env, log: (...a) => console.log('[control]', ...a) });
  const realApps = control.apps;
  control.apps = async () => { const r = await realApps(); return { ...r, apps: (r.apps || []).filter((a) => SANDBOX_APPS.includes(a.id)) }; };
  const reader = createReader({ log: () => {} });
  await reader.start();
  const settings = createSettings(path.join(home, 'sabi'));
  settings.set({ realInput: 'no', useVision: true, speed: 'fast', mode: 'auto', windowOnly: true, fitApp: true });
  const brain = createBrain({ dir: path.join(home, 'sabi') });
  const calls = [];
  const step = brain.step;
  const counted = { ...brain, step: async (body, signal) => { const t0 = Date.now(); const b = await step(body, signal); calls.push({ ms: Date.now() - t0, type: b.action?.type, then: (b.then || []).length, provider: b.provider }); return b; }, locate: brain.locate };
  const history = createHistory(path.join(home, 'sabi'));
  const engine = createEngine({ settings, history, control, reader, brain: counted, ring: { canShow: () => false }, log: (...a) => console.log('[engine]', ...a), isSelf: () => false });
  engine.perms.see = 'ok'; engine.perms.control = 'ok';   // no portal session here: quiet accessibility actions only
  for (const text of TASKS) {
    calls.length = 0;
    const t0 = Date.now();
    await engine.call('task.start', { text, mode: 'auto' });
    let t; const asked = [];
    for (;;) {
      t = engine.task;
      if (['done', 'stopped', 'error'].includes(t.status)) break;
      if (t.status === 'asking' && t.question && !asked.includes(t.question.text)) {
        asked.push(t.question.text);
        console.log('ASKED:', t.question.text);
        await engine.call('task.answer', { yes: t.question.kind === 'yesno' });
      }
      if (Date.now() - t0 > 120000) engine.stop('timeout');
      await new Promise((r) => setTimeout(r, 50));
    }
    const rep = engine.report();
    const row = {
      task: text, status: t.status, error: t.error, answer: t.answer, ms: Date.now() - t0, launchMs: rep?.launchMs ?? null,
      asked, steps: t.steps.map((s) => ({ kind: s.kind, target: s.target, status: s.status, ms: s.ms, saw: s.saw, say: s.say })),
      planner: calls.map((c) => ({ ...c })), timings: rep?.timings || [],
    };
    out.tasks.push(row);
    console.log(`\n=== ${text}\n${t.status} in ${row.ms} ms${t.error ? `: ${t.error}` : ''}${t.answer ? `\nANSWER: ${t.answer}` : ''}`);
    for (const s of row.steps) console.log(`  ${s.kind} ${s.target || ''} ${s.status} ${s.ms ?? '-'} ms ${s.saw || ''} | ${s.say}`);
    console.log(`  planner calls: ${calls.map((c) => `${c.type}${c.then ? `+${c.then}` : ''} ${c.ms} ms`).join(', ')}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
  // what the windows are now (app names and active only)
  out.windowsAfter = ((await reader.list()).windows || []).map((w) => ({ app: w.app, active: w.active }));
  try { out.dryInput = fs.readFileSync(path.join(home, 'dry.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { out.dryInput = []; }
  if (variant === 'calendar') {
    // what Calendar really saved (the throwaway home's own calendar store)
    const ics = path.join(home, '.local/share/evolution/calendar/system/calendar.ics');
    try { out.savedEvents = fs.readFileSync(ics, 'utf8').split('\n').filter((l) => /^(SUMMARY|DTSTART|DTEND)/.test(l)); } catch (e) { out.savedEvents = `no store: ${e.code}`; }
    console.log('SAVED:', JSON.stringify(out.savedEvents));
  }
  const file = path.join(__dirname, `owner-tasks-${variant}-result.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log('\nwritten', file);
  reader.stop(); control.stop();
  setTimeout(() => process.exit(0), 300);
})().catch((e) => { console.error(e); process.exit(1); });
