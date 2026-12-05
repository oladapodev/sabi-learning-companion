// The owner's case, live, in the throwaway desktop (tests/sandbox/desktop.sh, SABI_SANDBOX_SIZE=1280x720): LibreOffice
// Calc with a throwaway profile switched to the Tabbed interface, a new empty sheet; the real reader, the real text
// reader (tesseract.js, on this machine), the real planner and vision model on a test server (SABI_SERVER, own port,
// throwaway data). Pictures are of the THROWAWAY desktop only. Sabi never clicks or types in a lesson.
//
//   SABI_SANDBOX_SIZE=1280x720 SABI_SERVER=http://127.0.0.1:8797 tests/sandbox/desktop.sh node tests/sandbox/teach-map.cjs
//
// Writes tests/sandbox/teach-map-result.json and pictures in design/screens/map-v1/ (every map rectangle drawn on a
// picture of the throwaway desktop; each ring Sabi would draw).
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync, spawn } = require('node:child_process');
const { createEngine } = require('../../lib/engine.cjs');
const { createControl } = require('../../lib/control.cjs');
const { createReader } = require('../../lib/native.cjs');
const { createBrain } = require('../../lib/brain.cjs');
const { createSettings } = require('../../lib/settings.cjs');
const { createHistory } = require('../../lib/history.cjs');
const { createOcr } = require('../../lib/ocr.cjs');
const { listQuality } = require('../../lib/screenmap.cjs');

if (!process.env.SABI_ISOLATED || !process.env.SABI_SANDBOX_HOME || process.env.HOME !== process.env.SABI_SANDBOX_HOME) { console.error('Run inside tests/sandbox/desktop.sh (throwaway desktop).'); process.exit(2); }
const home = process.env.HOME;
const [SW, SH] = (process.env.SABI_SANDBOX_SIZE || '1280x800').split('x').map(Number);
const WA = { x: 0, y: 32, width: SW, height: SH - 32 };
const TEXT = 'Teach me how to use LibreOffice Calc to do sums';
const SHELL = path.join(__dirname, 'shell.py');
const DRAW = path.join(__dirname, 'draw.py');
const ROOT = path.resolve(__dirname, '../../..');
const OUT = path.join(ROOT, 'design/screens/map-v1');
fs.mkdirSync(OUT, { recursive: true });
const sh = (...a) => { try { return execFileSync('python3', ['-I', SHELL, ...a], { env: process.env, timeout: 20000 }).toString().trim(); } catch (e) { return `error: ${String(e.stderr || e.message).trim().slice(0, 200)}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rel = (f) => path.relative(ROOT, f);
const t00 = Date.now();
const out = { text: TEXT, size: `${SW}x${SH}`, started: new Date().toISOString(), parts: [], asks: [], points: [], logs: [] };

function draw(file, rects) {
  const raw = path.join(home, 'annot.png');
  sh('shot', raw);
  const rf = path.join(home, 'rects.json');
  fs.writeFileSync(rf, JSON.stringify(rects));
  try { execFileSync('python3', ['-I', DRAW, raw, file, rf], { timeout: 20000 }); } catch (e) { console.log('draw failed', e.message); }
}
const ringRects = (rg, label) => (rg ? [{ x: rg.x - 3, y: rg.y - 3, w: rg.w + 6, h: rg.h + 6, color: [255, 0, 0], width: 3, label: label || rg.label, above: true }] : []);

(async () => {
  const env = { ...process.env, SABI_DRY: '1', SABI_REAL_LAUNCH: '1', SABI_DRY_LOG: path.join(home, 'dry.jsonl'), SABI_DRY_SHOT: path.join(home, 'screen.png'), UserInstallation: `file://${home}/lo-profile` };
  delete env.NO_AT_BRIDGE;
  // the throwaway profile: past the first-start wizard, and the Tabbed interface (View > User Interface > Tabbed is
  // /org.openoffice.Office.UI.ToolbarMode/Applications/Calc/Active = notebookbar.ui, plus ActiveCalc = notebookbar.ui)
  fs.mkdirSync(path.join(home, 'lo-profile/user'), { recursive: true });
  fs.writeFileSync(path.join(home, 'lo-profile/user/registrymodifications.xcu'), `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.9</value></prop></item>
<item oor:path="/org.openoffice.Office.UI.ToolbarMode/Applications/org.openoffice.Office.UI.ToolbarMode:Application['Calc']"><prop oor:name="Active" oor:op="fuse"><value>notebookbar.ui</value></prop></item>
<item oor:path="/org.openoffice.Office.UI.ToolbarMode"><prop oor:name="ActiveCalc" oor:op="fuse"><value>notebookbar.ui</value></prop></item>
</oor:items>
`);
  // GNOME's title bar with a Maximize button, so Sabi can make the window fill the screen without real keys (none here)
  try { execFileSync('gsettings', ['set', 'org.gnome.desktop.wm.preferences', 'button-layout', 'appmenu:minimize,maximize,close'], { env: process.env }); } catch (e) { console.log('gsettings', e.message); }
  sh('shot', path.join(home, 'screen.png'));
  const lo = spawn('soffice', [`-env:UserInstallation=file://${home}/lo-profile`, '--calc', '--norestore', '--nologo', '--nofirststartwizard', '--accept=pipe,name=sabi_sandbox;urp;'], { env, stdio: 'ignore' });
  out.loPid = lo.pid;
  await sleep(20000);
  sh('no-overview');
  const control = createControl({ env, log: () => {} });
  const realApps = control.apps;
  control.apps = async () => { const r = await realApps(); return { ...r, apps: (r.apps || []).filter((a) => ['libreoffice-calc.desktop', 'org.gnome.Calculator.desktop'].includes(a.id)) }; };
  // every new picture Sabi takes is a fresh picture of the throwaway desktop (reuse = the same frame again)
  const realShot = control.shot;
  const shots = [];
  control.shot = async (opts = {}) => { if (!opts.reuse) sh('shot', path.join(home, 'screen.png')); const r = await realShot(opts); shots.push({ at: Date.now() - t00, crop: opts.crop || null, reuse: !!opts.reuse, format: opts.format || 'jpeg', zoom: opts.zoom || 1, w: r.w, h: r.h, ms: r.ms, mask: (opts.mask || []).length }); return r; };
  await control.startSession(null);
  const reader = createReader({ log: () => {} });
  await reader.start();
  // the reader's blind band BEFORE anything else (the window as it is: maximised next by Sabi)
  const ocr = createOcr({ log: (...a) => console.log('[ocr]', ...a) });
  const settings = createSettings(path.join(home, 'sabi'));
  settings.set({ realInput: 'no', useVision: true, speed: 'normal', mode: 'teach', windowOnly: true, fitApp: true });
  const brain = createBrain({ dir: path.join(home, 'sabi') });
  const calls = [];
  const counted = { ...brain, lesson: async (body, signal) => { const t0 = Date.now(); const b = await brain.lesson(body, signal); calls.push({ kind: body.kind, ms: Date.now() - t0, provider: b.provider, error: b.error || null, picture: !!body.image, items: b.items?.length }); return b; }, locate: async (body, signal) => { const t0 = Date.now(); const b = await brain.locate(body, signal); calls.push({ kind: 'locate', ms: Date.now() - t0, provider: b.provider, box: !!b.box }); return b; } };
  const rings = [];
  const ring = { canShow: () => true, show() {}, hide() {}, send(ev, data) { rings.push({ ev, ...(data || {}), at: Date.now() - t00 }); }, pick(on) { rings.push({ ev: 'pick', on, at: Date.now() - t00 }); } };
  const logs = [];
  const engine = createEngine({
    settings, history: createHistory(path.join(home, 'sabi')), control, reader, brain: counted, ring, ocr,
    log: (...a) => { const l = a.join(' '); logs.push(`${Date.now() - t00} ${l}`); console.log('[engine]', l); }, isSelf: () => false,
    displayFor: () => ({ bounds: { x: 0, y: 0, width: SW, height: SH }, workArea: WA, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok'; engine.perms.point = 'ok';
  const task = () => engine.task;
  const L = () => task().lesson;
  const until = async (fn, ms = 90000, what = '') => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}; status ${task()?.status} ${JSON.stringify(task()?.lesson?.say || task()?.error)}`); if (['done', 'stopped', 'error'].includes(task()?.status) && !/end/.test(what)) throw new Error(`ended: ${task()?.status} ${task()?.error}`); await sleep(50); } };
  const waitingAt = (k) => () => task()?.status === 'waiting' && L()?.at === k && !L()?.picking;
  const lastRing = () => { const r = rings.filter((x) => x.ev === 'ring' || x.ev === 'clear').at(-1); return r?.ev === 'ring' ? r : null; };
  out.questions = [];
  const answering = setInterval(() => { const t = task(); if (t?.status === 'asking' && t.question && !out.questions.includes(t.question.text)) { out.questions.push(t.question.text); console.log('ASKED:', t.question.text); engine.call('task.answer', { yes: true }); } }, 100);

  const t0 = Date.now();
  await engine.call('task.start', { text: TEXT, mode: 'auto' });
  await until(waitingAt(0), 180000, 'the first part');
  out.firstPartMs = Date.now() - t0;
  out.mode = task().mode; out.app = task().app; out.title = L().title;
  // the screen map: a table and every rectangle drawn on a picture of the throwaway desktop
  const map = engine.map;
  const toScreen = (e) => (map.coords === 'screen' ? { x: e.x, y: e.y, w: e.w, h: e.h } : { x: map.win.x + e.x - map.frame.x, y: map.win.y + e.y - map.frame.y, w: e.w, h: e.h });
  out.map = { picture: map.picture, why: map.why, ms: map.ms, model: map.model, win: map.win, frame: map.frame,
    entries: map.entries.map((e) => ({ id: e.id, name: e.name, role: e.role, source: e.source, rect: toScreen(e), conf: e.conf, ring: e.ring })) };
  const colors = { list: [0, 170, 0], text: [0, 90, 255], picture: [255, 140, 0] };
  draw(path.join(OUT, 'map-calc-tabbed.png'), out.map.entries.map((e) => ({ ...e.rect, color: colors[e.source], width: e.ring ? 2 : 1, label: `${e.id} ${e.name}`.slice(0, 26), above: e.source !== 'list' })));
  out.map.picture_file = rel(path.join(OUT, 'map-calc-tabbed.png'));
  console.log('\nMAP', out.map.entries.length, 'parts; picture', map.picture, map.why, JSON.stringify(map.ms));
  for (const e of out.map.entries) console.log(`  ${e.id.padEnd(4)} ${e.source.padEnd(7)} ${e.role.padEnd(9)} ${JSON.stringify(e.name).padEnd(28)} ${e.rect.x},${e.rect.y} ${e.rect.w}x${e.rect.h} conf ${e.conf}${e.ring ? '' : ' (no ring)'}`);
  out.plan = { tour: L().parts.filter((p) => p.kind === 'part').map((p) => p.name), practice: L().parts.filter((p) => p.kind === 'do').map((p) => p.name) };
  // the tour
  const tourN = L().parts.filter((p) => p.kind === 'part').length;
  for (let k = 0; k < tourN; k++) {
    await until(waitingAt(k), 60000, `part ${k}`);
    await sleep(300);
    const part = L().parts[k];
    const rg = lastRing();
    const ringOn = rg && rg.label === part.name ? rg : null;
    const logLine = logs.filter((l) => l.includes(`lesson part ${k + 1} `)).at(-1) || '';
    const file = path.join(OUT, `tour-${String(k + 1).padStart(2, '0')}-${part.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.png`);
    draw(file, ringRects(ringOn, part.name));
    const row = { n: k + 1, name: part.name, say: L().say, ring: ringOn ? { x: ringOn.x, y: ringOn.y, w: ringOn.w, h: ringOn.h } : null, how: (/\((.*)\)$/.exec(logLine) || [])[1] || '', picture: rel(file) };
    out.parts.push(row);
    console.log(`\nPART ${k + 1} ${part.name}: ${row.ring ? JSON.stringify(row.ring) : 'no ring'} (${row.how})\n  ${row.say}`);
    if (k === 0) {
      for (const q of ['where is the insert tab', 'where is the Format tab']) {
        const q0 = Date.now(), n0 = task().steps.length;
        await engine.call('task.ask', { text: q });
        await until(() => task().steps.length > n0 && task().steps.at(-1).status !== 'doing' && task().status === 'waiting', 90000, 'the answer');
        const rgA = lastRing();
        const fileA = path.join(OUT, `ask-${q.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.png`);
        draw(fileA, ringRects(rgA, rgA?.label));
        out.asks.push({ question: q, answer: task().answer, ms: Date.now() - q0, ring: rgA ? { x: rgA.x, y: rgA.y, w: rgA.w, h: rgA.h, label: rgA.label } : null, lessonAt: L().at, picture: rel(fileA) });
        console.log(`ASK ${q} -> ${task().answer} | ring ${rgA ? JSON.stringify(rgA) : 'none'} (${Date.now() - q0} ms)`);
      }
      // "What is this?" on the Bold button: in the ribbon, where the list is blind
      for (const [what, x, y] of [['Bold (ribbon icon)', 288, 180], ['the Home tab (ribbon word)', 350, 93]]) {
        const p0 = Date.now(), n1 = task().steps.length;
        await engine.call('task.point');
        await until(() => L().picking, 10000, 'picking on');
        await engine.call('ring.picked', { x, y });
        await until(() => !L().picking && task().steps.length > n1 && task().steps.at(-1).status !== 'doing' && task().status === 'waiting', 90000, 'the explanation');
        const st = task().steps.at(-1);
        const rgP = lastRing();
        const fileP = path.join(OUT, `point-${what.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.png`);
        draw(fileP, [...ringRects(rgP, `clicked: ${st.target || '?'}`), { x: x - 4, y: y - 4, w: 8, h: 8, color: [255, 0, 255], width: 2 }]);
        const how = (logs.filter((l) => l.includes('what is this:')).at(-1) || '').replace(/^.*what is this: /, '');
        out.points.push({ clicked: what, at: { x, y }, found: st.target, how, say: st.say, ms: Date.now() - p0, ring: rgP ? { x: rgP.x, y: rgP.y, w: rgP.w, h: rgP.h } : null, picture: rel(fileP) });
        console.log('POINT', what, '->', st.target, '|', st.say);
      }
    }
    await engine.call('task.next');
  }
  // practice: not the point of this check (round 4 checked it); skipped through
  while (task().status !== 'done') { if (task().status === 'waiting') await engine.call('task.next'); await sleep(200); }
  out.status = task().status; out.answer = task().answer;
  out.steps = task().steps.map((s) => ({ kind: s.kind, target: s.target, status: s.status, ms: s.ms, saw: s.saw, say: s.say }));
  out.planner = calls; out.shots = shots; out.totalMs = Date.now() - t0;
  out.handsOn = (() => { try { return fs.readFileSync(path.join(home, 'dry.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => ['click', 'type', 'key', 'scroll', 'move', 'drag', 'double'].includes(a.type)); } catch { return []; } })();
  out.logs = logs.filter((l) => /\[look\]|\[map\]|\[ring\]|\[answer\]|\[model\]|\[task\]|lesson|what is this|text reader/.test(l));
  // the log file the app would write: the same lines through the file writer (redacted), for inspection
  const { createLogFile } = require('../../lib/logfile.cjs');
  const lf = createLogFile({ dir: path.join(home, 'logcheck') });
  for (const l of logs) lf.write(l.replace(/^\d+ /, ''));
  out.logFileSample = fs.readFileSync(lf.file, 'utf8').split('\n').filter((l) => /\[look\]|\[ring\]|\[answer\]/.test(l)).slice(0, 30);
  const file = path.join(__dirname, 'teach-map-result.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n${out.status} in ${out.totalMs} ms; first part after ${out.firstPartMs} ms\nwritten ${file}`);
  clearInterval(answering);
  await ocr.stop();
  reader.stop(); control.stop();
  try { process.kill(lo.pid); } catch { /* gone */ }
  setTimeout(() => process.exit(0), 300);
})().catch((e) => { console.error(e); out.failed = String(e.message); try { fs.writeFileSync(path.join(__dirname, 'teach-map-result.json'), JSON.stringify(out, null, 1)); } catch { /* */ } process.exit(1); });
