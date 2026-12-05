// Teach me, live, in the throwaway desktop (tests/sandbox/desktop.sh): real GNOME Shell (headless), the real app
// started through its desktop entry with a throwaway profile, the real accessibility reader, the real planner on a
// test server (SABI_SERVER, own port, throwaway data). No real input exists here: Sabi never clicks or types in a
// lesson anyway, and the PERSON's practice clicks are played through the accessibility service (shell.py person-*).
// Pictures are real pictures of the throwaway desktop (shell.py shot), never of the owner's screen.
//
//   SABI_SERVER=http://127.0.0.1:8797 tests/sandbox/desktop.sh node tests/sandbox/teach-lesson.cjs [calc|calculator]
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { createEngine } = require('../../lib/engine.cjs');
const { createControl } = require('../../lib/control.cjs');
const { createReader } = require('../../lib/native.cjs');
const { createBrain } = require('../../lib/brain.cjs');
const { createSettings } = require('../../lib/settings.cjs');
const { createHistory } = require('../../lib/history.cjs');
const { createOcr } = require('../../lib/ocr.cjs');

if (!process.env.SABI_ISOLATED || !process.env.SABI_SANDBOX_HOME || process.env.HOME !== process.env.SABI_SANDBOX_HOME) { console.error('Run inside tests/sandbox/desktop.sh (throwaway desktop).'); process.exit(2); }
const variant = process.argv[2] || 'calc';
const TEXT = {
  calc: 'teach me how to use libre office calc to do some calculation',
  calculator: 'teach me how to use the calculator to add numbers',
}[variant];
const SANDBOX_APPS = ['libreoffice-calc.desktop', 'org.gnome.Calculator.desktop', 'org.gnome.TextEditor.desktop'];
const home = process.env.HOME;
const SHELL = path.join(__dirname, 'shell.py');
const OUT_DIR = path.resolve(__dirname, '../../../design/screens/teach-v1', variant);
fs.mkdirSync(OUT_DIR, { recursive: true });
const sh = (...a) => { try { return execFileSync('python3', ['-I', SHELL, ...a], { env: process.env, timeout: 20000 }).toString().trim(); } catch (e) { return `error: ${String(e.stderr || e.message).trim().slice(0, 200)}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t00 = Date.now();
const out = { variant, text: TEXT, started: new Date().toISOString(), parts: [], asks: [], points: [], practice: [], logs: [] };

/** A picture of the throwaway desktop with the ring Sabi would draw (red box) and its label, saved for inspection. */
function annotate(file, rect, label) {
  const raw = path.join(home, 'annot.png');
  sh('shot', raw);
  const py = `
import sys
from PIL import Image, ImageDraw
im = Image.open(sys.argv[1]).convert('RGB'); d = ImageDraw.Draw(im)
if sys.argv[3] != 'none':
    x, y, w, h = [float(v) for v in sys.argv[3].split(',')]
    for k, c in ((3, (255, 0, 0)), (5, (255, 255, 255))):
        d.rectangle([x - k, y - k, x + w + k, y + h + k], outline=c, width=2)
    d.text((x, max(0, y - 18)), sys.argv[4], fill=(255, 0, 0))
im.save(sys.argv[2])`;
  try { execFileSync('python3', ['-I', '-c', py, raw, file, rect ? `${rect.x},${rect.y},${rect.w},${rect.h}` : 'none', label || ''], { timeout: 20000 }); } catch (e) { console.log('annotate failed', e.message); }
}

(async () => {
  const env = { ...process.env, SABI_DRY: '1', SABI_REAL_LAUNCH: '1', SABI_DRY_LOG: path.join(home, 'dry.jsonl'), SABI_DRY_SHOT: path.join(home, 'screen.png'),
    // LibreOffice: a throwaway profile inside the throwaway HOME (a bootstrap variable LibreOffice reads from the environment)
    UserInstallation: `file://${home}/lo-profile` };
  delete env.NO_AT_BRIDGE;
  // the throwaway profile starts past LibreOffice's first-start wizard and tip of the day (as a used copy is)
  fs.mkdirSync(path.join(home, 'lo-profile/user'), { recursive: true });
  fs.writeFileSync(path.join(home, 'lo-profile/user/registrymodifications.xcu'), `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.9</value></prop></item>
</oor:items>
`);
  sh('shot', path.join(home, 'screen.png'));
  // GNOME shows only a Close button by default; with Maximize in the title bar Sabi can fill the screen without
  // real keys (the sandbox has none). On the owner's desktop the same is done with Super+Up after a yes.
  if (variant === 'calculator') try { execFileSync('gsettings', ['set', 'org.gnome.desktop.wm.preferences', 'button-layout', 'appmenu:minimize,maximize,close'], { env: process.env }); } catch (e) { console.log('gsettings', e.message); }
  let lo = null;
  if (variant === 'calc') {
    // LibreOffice started with the throwaway profile and a UNO pipe, so the stand-in person can click and type
    // (shell.py person-*); Sabi finds it already open (the B1 path) and never uses the pipe itself
    lo = require('node:child_process').spawn('soffice', [`-env:UserInstallation=file://${home}/lo-profile`, '--calc', '--norestore', '--nologo', '--nofirststartwizard', '--accept=pipe,name=sabi_sandbox;urp;'], { env, stdio: 'ignore' });
    out.loPid = lo.pid;
    await sleep(22000);
  }
  const control = createControl({ env, log: (...a) => console.log('[control]', ...a) });
  const realApps = control.apps;
  control.apps = async () => { const r = await realApps(); return { ...r, apps: (r.apps || []).filter((a) => SANDBOX_APPS.includes(a.id)) }; };
  // every picture Sabi takes is a fresh picture of the throwaway desktop
  const realShot = control.shot;
  control.shot = async (opts = {}) => { if (!opts.reuse) sh('shot', path.join(home, 'screen.png')); return realShot(opts); };
  await control.startSession(null);   // dry: pictures from the file above, input only logged
  const reader = createReader({ log: () => {} });
  await reader.start();
  const settings = createSettings(path.join(home, 'sabi'));
  settings.set({ realInput: 'no', useVision: true, speed: 'normal', mode: 'auto', windowOnly: true, fitApp: true });
  const brain = createBrain({ dir: path.join(home, 'sabi') });
  const calls = [];
  const lesson = brain.lesson;
  const counted = { ...brain, lesson: async (body, signal) => { const t0 = Date.now(); const b = await lesson(body, signal); calls.push({ kind: body.kind, ms: Date.now() - t0, provider: b.provider, error: b.error || null, picture: !!body.image }); return b; } };
  const rings = [];
  const ring = {
    canShow: () => true, show() {}, hide() {},
    send(ev, data) { if (ev === 'ring') rings.push({ ...data, at: Date.now() - t00 }); },
    pick(on) { rings.push({ pick: on, at: Date.now() - t00 }); },
  };
  const logs = [];
  const engine = createEngine({
    settings, history: createHistory(path.join(home, 'sabi')), control, reader, brain: counted, ring, ocr: createOcr({ log: () => {} }),
    log: (...a) => { const l = a.join(' '); logs.push(`${Date.now() - t00} ${l}`); console.log('[engine]', l); }, isSelf: () => false,
    displayFor: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 800 }, workArea: { x: 0, y: 32, width: 1280, height: 768 }, scaleFactor: 1 }),
  });
  engine.perms.see = 'ok'; engine.perms.control = 'ok'; engine.perms.point = 'ok';
  const task = () => engine.task;
  const until = async (fn, ms = 90000, what = '') => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}; status ${task()?.status} ${JSON.stringify(task()?.lesson?.say || task()?.error)}`); if (['done', 'stopped', 'error'].includes(task()?.status) && !/end/.test(what)) throw new Error(`ended: ${task()?.status} ${task()?.error}`); await sleep(50); } };
  const waitingAt = (k) => () => task()?.status === 'waiting' && task()?.lesson?.at === k && !task()?.lesson?.picking;
  const lastRing = () => rings.filter((r) => !('pick' in r)).at(-1) || null;
  const winRect = { x: 0, y: 32, w: 1280, h: 768 };

  // leave the overview the headless shell starts in, so the app window shows as it would on a desktop
  setTimeout(() => console.log('overview:', sh('no-overview')), 1500);
  // the person answers Sabi's questions with Yes (the only one expected: may Sabi make the app fill the screen)
  out.questions = [];
  const answering = setInterval(() => { const t = task(); if (t?.status === 'asking' && t.question && !out.questions.includes(t.question.text)) { out.questions.push(t.question.text); console.log('ASKED:', t.question.text); engine.call('task.answer', { yes: true }); } }, 100);
  const t0 = Date.now();
  await engine.call('task.start', { text: TEXT, mode: 'auto' });
  await until(waitingAt(0), 150000, 'the first part');
  out.firstPartMs = Date.now() - t0;
  sh('no-overview');
  const L = () => task().lesson;
  const tourN = L().parts.filter((p) => p.kind === 'part').length;
  out.title = L().title; out.mode = task().mode; out.app = task().app;
  for (let k = 0; k < L().parts.length; k++) {
    await until(waitingAt(k), 60000, `part ${k}`);
    await sleep(600);
    const part = L().parts[k];
    const rg = lastRing();
    const ringOn = rg && (rg.label === part.name || rg.label === `You do · ${part.name}`) ? rg : null;
    const logLine = logs.filter((l) => l.includes(`lesson part ${k + 1} `)).at(-1) || '';
    const how = (/\(([^()]*(?:\([^()]*\))?[^()]*)\)$/.exec(logLine) || [])[1] || '';
    const file = path.join(OUT_DIR, `${variant}-${String(k + 1).padStart(2, '0')}-${part.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.png`);
    annotate(file, ringOn, part.name);
    const row = { n: k + 1, kind: part.kind, name: part.name, say: L().say, ring: ringOn ? { x: ringOn.x, y: ringOn.y, w: ringOn.w, h: ringOn.h } : null, how, picture: path.relative(path.resolve(__dirname, '../../..'), file) };
    (part.kind === 'part' ? out.parts : out.practice).push(row);
    console.log(`\nPART ${k + 1} ${part.kind} ${part.name}: ${row.ring ? JSON.stringify(row.ring) : 'no ring'} (${how})\n  ${row.say}`);

    if (k === 0) {
      // a typed question (the bar sends task.start while a lesson waits: a question, never a new task)
      const q0 = Date.now();
      const n0 = task().steps.length;
      await engine.call('task.start', { text: 'how do I add two numbers here?', mode: 'auto' });
      await until(() => task().steps.length > n0 && task().steps.at(-1).kind === 'explain' && task().steps.at(-1).status !== 'doing' && task().status === 'waiting', 60000, 'the answer');
      const rgA = lastRing();
      const fileA = path.join(OUT_DIR, `${variant}-ask.png`);
      annotate(fileA, rgA?.label === 'Answer' ? rgA : null, rgA?.label || '');
      out.asks.push({ question: 'how do I add two numbers here?', answer: task().answer, ms: Date.now() - q0, ring: rgA?.label === 'Answer' ? { x: rgA.x, y: rgA.y, w: rgA.w, h: rgA.h, label: rgA.label } : null, lessonAt: L().at, picture: path.relative(path.resolve(__dirname, '../../..'), fileA) });
      console.log('ASK ->', task().answer);
      // point and ask: a real point on the throwaway screen (a named button, then a spreadsheet cell or a key)
      const snap = await reader.snapshot(null);
      const wins = (await reader.list()).windows || [];
      const appWin = wins.find((w) => /soffice|calculator/i.test(w.app));
      const s2 = appWin ? await reader.snapshot(appWin.window, { pid: appWin.pid, title: appWin.title }) : snap;
      const els = s2.elements || [];
      const targets = variant === 'calc'
        ? [els.find((e) => e.name === 'Bold'), { cell: 'C5' }, { raw: { x: 1253, y: 32 + 240 } }]
        : [els.find((e) => e.role === 'button' && e.name === '7'), els.find((e) => e.role === 'button' && /^(Undo|Main Menu|Menu)$/.test(e.name))];
      for (const tg of targets.filter(Boolean)) {
        let x, y, what;
        if (tg.cell) { const c = await reader.cell(appWin.window, tg.cell, { pid: appWin.pid, title: appWin.title }); x = winRect.x + c.x + c.w / 2; y = winRect.y + c.y + c.h / 2; what = `cell ${tg.cell}`; }
        else if (tg.raw) { x = tg.raw.x; y = tg.raw.y; what = 'a sidebar icon (no name in the list)'; }
        else { x = winRect.x + tg.x + tg.w / 2; y = winRect.y + tg.y + tg.h / 2; what = `${tg.role} "${tg.name}"`; }
        const p0 = Date.now();
        const n1 = task().steps.length;
        await engine.call('task.point');
        await until(() => L().picking, 10000, 'picking on');
        await engine.call('ring.picked', { x: Math.round(x), y: Math.round(y) });
        await until(() => !L().picking && task().steps.length > n1 && task().steps.at(-1).status !== 'doing' && task().status === 'waiting', 60000, 'the explanation');
        const st = task().steps.at(-1);
        const rgP = lastRing();
        const fileP = path.join(OUT_DIR, `${variant}-point-${what.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.png`);
        annotate(fileP, rgP && rgP.label === st.target ? rgP : null, `clicked: ${st.target || '?'}`);
        const how = (logs.filter((l) => l.includes('what is this:')).at(-1) || '').replace(/^.*what is this: /, '');
        out.points.push({ clicked: what, at: { x: Math.round(x), y: Math.round(y) }, found: st.target, how, say: st.say, status: st.status, saw: st.saw, ms: Date.now() - p0, ring: rgP && rgP.label === st.target ? { x: rgP.x, y: rgP.y, w: rgP.w, h: rgP.h } : null, picture: path.relative(path.resolve(__dirname, '../../..'), fileP) });
        console.log('POINT', what, '->', st.target, '|', st.say);
      }
      await engine.call('task.again');
      await sleep(300);
    }
    if (part.kind === 'part') { await engine.call('task.next'); continue; }
    // practice: the PERSON acts (played through the accessibility service); Sabi must see it and move on by itself
    const p0 = Date.now();
    const row2 = out.practice.at(-1);
    const say = L().say;
    const rgS = lastRing();
    let cellIn = null;
    if (variant === 'calc' && rgS && rgS.label?.startsWith('You do')) {
      const wins = (await reader.list()).windows || [];
      const w = wins.find((x) => /soffice/.test(x.app));
      const hit = w ? await reader.at(w.window, Math.round(rgS.x + rgS.w / 2 - winRect.x), Math.round(rgS.y + rgS.h / 2 - winRect.y), { pid: w.pid, title: w.title }) : null;
      cellIn = hit?.role === 'cell' ? hit.name : null;
    }
    const formula = /(=[A-Z0-9+\-*/().]+)/.exec(say)?.[1]?.replace(/[.]+$/, '') || null;
    const number = /\btype\s+(?:the\s+number\s+|a\s+number\s*(?:like|such as)?\s*|in\s+)?(-?\d+(?:\.\d+)?)\b/i.exec(say)?.[1] || null;
    let acted = 'nothing';
    if (variant === 'calc' && cellIn && !formula && !number && /click|select|go to|pick/i.test(say)) {
      if (!out.wrongDone) {
        // one wrong click first: Sabi should say one kind sentence and stay on the step
        const wrong = cellIn === 'D7' ? 'E8' : 'D7';
        sh('person-select', wrong);
        await until(() => /different cell|You clicked/i.test(L().say) || L().at !== k, 15000, 'the kind sentence').catch((e) => console.log('no kind sentence:', e.message));
        row2.wrong = { clicked: wrong, said: L().say, stayed: L().at === k };
        out.wrongDone = true;
      }
      acted = `clicked ${cellIn}: ${sh('person-select', cellIn)}`;
    } else if (variant === 'calc' && cellIn && (formula || number)) {
      acted = `typed ${formula || number} in ${cellIn} + Enter: ${sh('person-set', cellIn, formula || number)}`;
    } else if (variant === 'calculator' && rgS && rgS.label?.startsWith('You do')) {
      // the person presses the key Sabi rings (found by the reader's hit test at the ring's centre)
      const wins = (await reader.list()).windows || [];
      const w = wins.find((x) => /calculator/i.test(x.app));
      const hit = w ? await reader.at(w.window, Math.round(rgS.x + rgS.w / 2 - winRect.x), Math.round(rgS.y + rgS.h / 2 - winRect.y), { pid: w.pid, title: w.title }) : null;
      if (hit?.name) acted = `pressed ${hit.name} (${hit.role}): ${sh('person-press', hit.name)}`;
    }
    row2.person = acted;
    const moved = await until(() => L().at !== k || task().status === 'done', 15000, 'moving on by itself').then(() => true, () => false);
    if (!moved) { row2.didButton = true; await engine.call('task.did'); }
    await until(() => L().at !== k || task().status === 'done', 20000, 'next', true).catch(() => {});
    const st = task().steps.filter((s) => s.kind === 'do').at(-1);
    row2.detected = moved; row2.result = st?.say; row2.ms = Date.now() - p0;
    console.log(`PRACTICE ${part.name}: ${acted} -> ${moved ? 'seen by Sabi' : 'not seen; pressed "I did it"'} | ${st?.say}`);
  }
  await until(() => task().status === 'done', 30000, 'the end');
  out.answer = task().answer; out.status = task().status; out.error = task().error;
  out.steps = task().steps.map((s) => ({ kind: s.kind, target: s.target, status: s.status, ms: s.ms, saw: s.saw, say: s.say }));
  out.planner = calls; out.totalMs = Date.now() - t0;
  out.handsOn = (() => { try { return fs.readFileSync(path.join(home, 'dry.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => ['click', 'type', 'key', 'scroll', 'move', 'drag', 'double'].includes(a.type)); } catch { return []; } })();
  out.logs = logs.filter((l) => /lesson|what is this|refused|fill/.test(l));
  annotate(path.join(OUT_DIR, `${variant}-end.png`), null, '');
  const file = path.join(__dirname, `teach-lesson-${variant}-result.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n${out.status} in ${out.totalMs} ms; recap: ${out.answer}\nwritten ${file}`);
  clearInterval(answering);
  reader.stop(); control.stop();
  if (lo) try { process.kill(lo.pid); } catch { /* gone */ }
  setTimeout(() => process.exit(0), 300);
})().catch((e) => { console.error(e); out.failed = String(e.message); try { fs.writeFileSync(path.join(__dirname, `teach-lesson-${variant}-result.json`), JSON.stringify(out, null, 1)); } catch { /* */ } process.exit(1); });
