// Where is the accessibility list blind? (G2 + G8) Live, in the throwaway desktop only (tests/sandbox/desktop.sh).
// For each app: start it with a throwaway profile, make it fill the screen (its Maximize button, through the
// accessibility service), read it with the reader as it was BEFORE this round (a copy of the old linux_atspi.py,
// taken from git, commit 16b79cc) and as it is now, work out the coverage and the blind bands, and draw the listed things
// (green) and the blind bands (red) on a picture of the THROWAWAY desktop.
//
//   SABI_SANDBOX_SIZE=1280x720 tests/sandbox/desktop.sh node tests/sandbox/blind-check.cjs [names...]
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync, spawn } = require('node:child_process');
const { createReader } = require('../../lib/native.cjs');
const { listQuality } = require('../../lib/screenmap.cjs');

if (!process.env.SABI_ISOLATED || !process.env.SABI_SANDBOX_HOME || process.env.HOME !== process.env.SABI_SANDBOX_HOME) { console.error('Run inside tests/sandbox/desktop.sh (throwaway desktop).'); process.exit(2); }
const home = process.env.HOME;
const [SW, SH] = (process.env.SABI_SANDBOX_SIZE || '1280x800').split('x').map(Number);
const WA = { x: 0, y: 32, w: SW, h: SH - 32 };   // the headless shell's top bar is 32 px
const SHELL = path.join(__dirname, 'shell.py');
const DRAW = path.join(__dirname, 'draw.py');
const OUT = path.resolve(__dirname, '../../../design/screens/map-v1');
fs.mkdirSync(OUT, { recursive: true });
const sh = (...a) => { try { return execFileSync('python3', ['-I', SHELL, ...a], { env: process.env, timeout: 20000 }).toString().trim(); } catch (e) { return `error: ${String(e.stderr || e.message).trim().slice(0, 200)}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LO_MODES = { 'calc-tabbed': 'notebookbar.ui', 'calc-standard': 'Default', 'calc-single': 'Single', 'calc-sidebar': 'Sidebar', 'calc-groupedbar': 'notebookbar_groupedbar_compact.ui' };
const ALL = [...Object.keys(LO_MODES), 'text-editor', 'calculator', 'firefox', 'electron'];
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ALL;

function loProfile(mode) {
  fs.mkdirSync(path.join(home, 'lo-profile/user'), { recursive: true });
  // the Tabbed interface (View > User Interface > Tabbed) is ToolbarMode/Applications/Calc/Active = notebookbar.ui
  fs.writeFileSync(path.join(home, 'lo-profile/user/registrymodifications.xcu'), `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.9</value></prop></item>
<item oor:path="/org.openoffice.Office.UI.ToolbarMode/Applications/org.openoffice.Office.UI.ToolbarMode:Application['Calc']"><prop oor:name="Active" oor:op="fuse"><value>${mode}</value></prop></item>
<item oor:path="/org.openoffice.Office.UI.ToolbarMode"><prop oor:name="ActiveCalc" oor:op="fuse"><value>${mode === 'Default' || mode === 'Single' || mode === 'Sidebar' ? 'notebookbar.ui' : mode}</value></prop></item>
</oor:items>
`);
}

(async () => {
  const env = { ...process.env, UserInstallation: `file://${home}/lo-profile`, GNOME_ACCESSIBILITY: '1', MOZ_ENABLE_WAYLAND: '1' };
  delete env.NO_AT_BRIDGE; delete env.ELECTRON_RUN_AS_NODE;
  execFileSync('gsettings', ['set', 'org.gnome.desktop.wm.preferences', 'button-layout', 'appmenu:minimize,maximize,close'], { env: process.env });
  const now = createReader({ log: () => {} });
  // the reader as it was before this round (commit 16b79cc), for the "before" column
  const oldFile = path.join(home, 'old_linux_atspi.py');
  try { fs.writeFileSync(oldFile, execFileSync('git', ['-C', path.resolve(__dirname, '../../..'), 'show', '16b79cc:desktop/native/linux_atspi.py'])); } catch (e) { console.log('no old reader:', e.message); }
  const old = fs.existsSync(oldFile) ? createReader({ log: () => {}, cmd: { cmd: 'python3', args: ['-u', oldFile] } }) : null;
  await now.start(); if (old) await old.start();
  setTimeout(() => sh('no-overview'), 1500);
  const results = {};
  const started = [];
  const findWin = async (re, ms = 40000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const ws = ((await now.list()).windows || []).filter((w) => re.test(w.app) && !w.popup);
      if (ws.length) return ws.find((w) => w.active) || ws[0];
      await sleep(500);
    }
    return null;
  };
  async function fill(w) {
    const s = await now.snapshot(w.window, { pid: w.pid, title: w.title });
    const max = (s.elements || []).find((e) => e.role === 'button' && /^maximi[sz]e$/i.test(e.name) && (e.actions || []).length);
    if (max) { await now.act(max.id, 'press'); await sleep(2000); }
    return !!max;
  }
  async function measure(name, w, extra = {}) {
    await sleep(1200);
    const ident = { pid: w.pid, title: w.title };
    const after = await now.snapshot(w.window, ident);
    const before = old ? await old.snapshot(w.window, ident) : null;
    const qa = listQuality(after), qb = before ? listQuality(before) : null;
    const shot = path.join(home, `${name}.png`);
    sh('shot', shot);
    // window places -> screen: the window fills the work area (checked: frame size = work area size)
    const [fx, fy, fw, fh] = after.frame || [0, 0, 0, 0];
    const filled = Math.abs(fw - WA.w) <= 6 && Math.abs(fh - WA.h) <= 6;
    const off = after.coords === 'screen' ? { x: 0, y: 0 } : { x: WA.x - fx, y: WA.y - fy };
    const rects = (after.elements || []).map((e) => ({ x: e.x + off.x, y: e.y + off.y, w: e.w, h: e.h, color: [0, 170, 0] }))
      .concat(qa.cov.bands.map((b) => ({ x: b.x + off.x, y: b.y + off.y, w: b.w, h: b.h, color: [230, 0, 0], fill: true, width: 2, label: `blind band ${b.h} px`, above: false })));
    // the phantoms the old reader listed (red outline, named)
    const phantoms = before ? (before.elements || []).filter((e) => !(after.elements || []).some((a) => a.role === e.role && a.name === e.name)) : [];
    for (const p of phantoms.slice(0, 40)) rects.push({ x: p.x + off.x, y: p.y + off.y, w: p.w, h: p.h, color: [255, 0, 255], label: `old: ${p.name}`, above: true });
    const rf = path.join(home, `${name}-rects.json`);
    fs.writeFileSync(rf, JSON.stringify(rects));
    fs.copyFileSync(shot, path.join(OUT, `raw-${name}.png`));   // the clean picture of the throwaway desktop, for the text reader's check
    const pic = path.join(OUT, `blind-${name}.png`);
    execFileSync('python3', ['-I', DRAW, shot, pic, rf], { timeout: 20000 });
    const row = {
      app: after.app, coords: after.coords, frame: after.frame, filled, ...extra,
      now: { count: (after.elements || []).length, hidden: after.hidden, covered: Math.round(qa.cov.covered * 100), bands: qa.cov.bands, regions: qa.cov.regions.slice(0, 4), poor: qa.poor, why: qa.why },
      before: qb ? { count: (before.elements || []).length, covered: Math.round(qb.cov.covered * 100), bands: qb.cov.bands, poor: qb.poor } : null,
      phantoms: phantoms.map((p) => `${p.role} "${p.name}" ${p.x},${p.y} ${p.w}x${p.h}`),
      roles: Object.entries((after.elements || []).reduce((m, e) => { m[e.role] = (m[e.role] || 0) + 1; return m; }, {})).map(([k, v]) => `${k} ${v}`).join(', '),
      picture: path.relative(path.resolve(__dirname, '../../..'), pic),
    };
    results[name] = row;
    console.log(`\n== ${name}: ${row.now.count} listed (before ${row.before?.count ?? '-'}), covered ${row.now.covered}%, poor ${row.now.poor}: ${row.now.why}`);
    console.log('   bands', JSON.stringify(row.now.bands), '| phantoms', row.phantoms.length, '| roles', row.roles);
    return { after, before };
  }

  // ---- LibreOffice: one process, the interface switched between measurements
  const loNames = wanted.filter((n) => LO_MODES[n]);
  if (loNames.length) {
    loProfile(LO_MODES[loNames[0]]);
    const lo = spawn('soffice', [`-env:UserInstallation=file://${home}/lo-profile`, '--calc', '--norestore', '--nologo', '--nofirststartwizard', '--accept=pipe,name=sabi_sandbox;urp;'], { env, stdio: 'ignore' });
    started.push(lo.pid);
    const w = await findWin(/soffice/, 60000);
    if (!w) console.log('LibreOffice did not show a window');
    else {
      await sleep(4000);
      sh('no-overview');
      results.loFilled = await fill(w);
      for (const n of loNames) {
        if (n !== loNames[0]) { console.log('switch', n, sh('uno', `.uno:ToolbarMode?Mode:string=${LO_MODES[n]}`)); await sleep(3000); }
        const w2 = await findWin(/soffice/, 10000);
        const { after } = await measure(n, w2, { mode: LO_MODES[n] });
        if (n === 'calc-tabbed') {
          sh('tree', 'soffice', path.join(home, 'tree.json'));
          try { fs.copyFileSync(path.join(home, 'tree.json'), path.join(__dirname, 'calc-tabbed-tree.json')); } catch { /* no tree */ }
          fs.writeFileSync(path.join(__dirname, 'calc-tabbed-list.json'), JSON.stringify({ ...after, elements: after.elements.map(({ value, ...e }) => (e.role === 'cell' ? e : { ...e, ...(value != null ? { value } : {}) })) }, null, 1));
        }
      }
    }
    try { process.kill(lo.pid); } catch { /* gone */ }
    await sleep(1500);
  }
  // ---- GTK 4 header bars, Firefox, an Electron app without renderer accessibility
  const others = {
    'text-editor': { cmd: 'gnome-text-editor', args: ['--standalone'], re: /text-editor/ },
    calculator: { cmd: 'gnome-calculator', args: [], re: /calculator/ },
    firefox: { cmd: 'firefox', args: ['--new-instance', '--profile', path.join(home, 'ff-profile'), 'about:blank'], re: /firefox/i, pre: () => fs.mkdirSync(path.join(home, 'ff-profile'), { recursive: true }) },
    electron: { cmd: path.resolve(__dirname, '../../node_modules/electron/dist/electron'), args: ['--ozone-platform=wayland', path.join(home, 'eapp')], re: /electron|sabi-blind/i, pre: () => {
      fs.mkdirSync(path.join(home, 'eapp'), { recursive: true });
      fs.writeFileSync(path.join(home, 'eapp/package.json'), '{"name":"sabi-blind","main":"main.js"}');
      fs.writeFileSync(path.join(home, 'eapp/main.js'), `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { const w = new BrowserWindow({ width: 900, height: 600, title: 'Blind check' }); w.loadURL('data:text/html,' + encodeURIComponent('<h1>Notes</h1><button>New note</button><button>Delete</button><input placeholder="Search"><p>Some text in the page.</p>')); });`);
    } },
  };
  for (const n of wanted.filter((x) => others[x])) {
    const o = others[n];
    o.pre?.();
    const p = spawn(o.cmd, o.args, { env, stdio: 'ignore' });
    started.push(p.pid);
    const w = await findWin(o.re, 30000);
    if (!w) { results[n] = { error: 'no window in the accessibility list (the app gives no list)' }; console.log(`\n== ${n}: no window in the list`); }
    else { sh('no-overview'); const f = await fill(w); await measure(n, w, { maximized: f }); }
    try { process.kill(p.pid); } catch { /* gone */ }
    await sleep(1000);
  }
  const file = path.join(__dirname, 'blind-check-result.json');
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...prev, ...results, size: `${SW}x${SH}`, at: new Date().toISOString() }, null, 1));
  console.log('written', file);
  now.stop(); old?.stop();
  for (const pid of started) try { process.kill(pid); } catch { /* gone */ }
  setTimeout(() => process.exit(0), 300);
})().catch((e) => { console.error(e); process.exit(1); });
