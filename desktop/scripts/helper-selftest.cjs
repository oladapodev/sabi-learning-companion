// Helper self-test for the desktop reader (proofs 2 and 3 on THIS computer). Plain node, no Electron.
//   npm run helper:selftest            (from desktop/)
// On Windows it checks desktop/native/win_uia.ps1 with a small WinForms test window it starts itself.
// On Linux it checks desktop/native/linux_atspi.py with a small GTK test window it starts itself.
// It touches no other app. It writes desktop/selftest-report.json and prints PASS or FAIL for each check.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { createReader } = require('../lib/native.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  (' + detail + ')' : ''}`); };

function launchTestWindow() {
  let child;
  if (process.platform === 'win32') {
    child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', path.join(__dirname, '..', 'native', 'win_testwin.ps1')], { stdio: ['pipe', 'pipe', 'pipe'] });
  } else {
    const env = { ...process.env, GDK_BACKEND: process.env.SELFTEST_GDK || 'x11' }; delete env.NO_AT_BRIDGE;
    child = spawn('python3', ['-u', path.join(__dirname, '..', 'proofs', 'testapp.py')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  }
  const events = [];
  readline.createInterface({ input: child.stdout }).on('line', (l) => { try { events.push(JSON.parse(l)); } catch { /* not json */ } });
  child.stderr.on('data', (d) => process.stderr.write(String(d)));
  const next = async (pred, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const e = events.find(pred); if (e) return e; await sleep(50); } return null; };
  return { child, events, next, stop: () => { try { child.stdin.end(); } catch { /* gone */ } try { process.kill(child.pid); } catch { /* gone */ } } };
}

(async () => {
  const report = { platform: process.platform, release: os.release(), node: process.version, at: new Date().toISOString(), checks };
  const reader = createReader({ log: (...a) => console.log('  ', ...a) });
  let win = null;
  try {
    let t0 = Date.now();
    await reader.start();
    const ping = await reader.ping();
    check('reader starts and answers', ping.ok, `${Date.now() - t0} ms, ${JSON.stringify(ping)}`);
    win = launchTestWindow();
    const ready = await win.next((e) => e.event === 'ready', 15000);
    check('test window opens', !!ready, JSON.stringify(ready));
    let w = null;
    for (let i = 0; i < 40 && !w; i++) { await sleep(250); const l = await reader.list(); w = l.windows?.find((x) => x.title === 'Sabi test app'); }
    check('test window is in the window list', !!w, w ? w.window : 'not found');
    if (!w) throw new Error('no window');
    const times = []; let snap;
    for (let i = 0; i < 5; i++) { t0 = Date.now(); snap = await reader.snapshot(w.window); times.push(Date.now() - t0); }
    times.sort((a, b) => a - b);
    check('read the window in under 500 ms', snap.ok && times[2] < 500, `median ${times[2]} ms, ${snap.elements?.length} things, coords=${snap.coords}`);
    const count = snap.elements?.find((e) => e.name === 'Count');
    const box = snap.elements?.find((e) => e.role === 'textbox');
    check('finds the Count button and the name box with positions', !!count && !!box && count.w > 0, JSON.stringify(count));
    const pointerBefore = ready.pointer;
    const r = await reader.act(count.id, 'press');
    const clicked = await win.next((e) => e.event === 'clicked' && e.name === 'Count');
    check('presses Count without the pointer', r.ok && !!clicked, JSON.stringify(r));
    check('the press was not a mouse click', clicked && clicked.real_input_event === false, `real_input_event=${clicked?.real_input_event}`);
    check('the mouse pointer did not move (unless you moved it)', clicked && JSON.stringify(clicked.pointer) === JSON.stringify(pointerBefore), `before ${JSON.stringify(pointerBefore)} after ${JSON.stringify(clicked?.pointer)}`);
    const typed = await reader.act(box.id, 'set_text', 'Ada');
    await reader.act(snap.elements.find((e) => e.name === 'Save').id, 'press');
    const saved = await win.next((e) => e.event === 'clicked' && e.name === 'Save');
    check('puts text in the box without key presses', typed.ok && saved?.entry === 'Ada', `entry=${saved?.entry}`);
    const stale = await reader.act('nope', 'press');
    check('refuses an unknown target', !stale.ok);
  } catch (e) { check('no crash', false, String(e.message || e)); }
  finally { win?.stop(); reader.stop(); }
  const failed = checks.filter((c) => !c.ok).length;
  report.result = failed ? 'FAIL' : 'PASS';
  const file = path.join(__dirname, '..', 'selftest-report.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\n${report.result}: ${checks.length - failed} of ${checks.length} checks passed. Report: ${file}`);
  setTimeout(() => process.exit(failed ? 1 : 0), 300);
})();
