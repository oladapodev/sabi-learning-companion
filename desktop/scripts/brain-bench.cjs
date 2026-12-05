// Brain benchmark: ten-plus tasks in "Do it for me", real brain (the Sabi server), DRY input into the pretend
// desktop (desktop/sim/desktop.html) on a virtual display. Scores the first step and the whole task from the
// pretend apps' own state. Run: node scripts/contract-check-run.cjs scripts/brain-bench.cjs
// Writes desktop/proofs/brain-bench-result.json.
const fs = require('node:fs');
const path = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const val = (id) => `document.getElementById(${JSON.stringify(id)}).${id === 'disp' ? 'textContent' : 'value'}`;
const TASKS = [
  { text: 'Open Calculator and work out 12 times 7', first: /^(1|12)/, done: [`${val('disp')} === '84'`] },
  { text: 'Open Calculator and add 45 and 38', first: /^(4|45)/, done: [`${val('disp')} === '83'`] },
  { text: 'Open Calculator and work out 100 divided by 4', first: /^(1|100)/, done: [`${val('disp')} === '25'`] },
  { text: 'Open Calculator and work out 9 minus 15', first: /^(9)/, done: [`${val('disp')} === '-6'`] },
  { text: 'Open Calculator and work out 7 times 8, then add 4', first: /^(7)/, done: [`${val('disp')} === '60'`] },
  { text: 'Open Text Editor and write: Buy rice and beans', first: /Document text/, done: [`${val('doc')}.includes('Buy rice and beans')`] },
  { text: 'Open Text Editor and write a short shopping list with eggs and bread', first: /Document text/, done: [`/eggs/i.test(${val('doc')}) && /bread/i.test(${val('doc')})`] },
  { text: 'Open Files and make a folder called test', first: /Current Folder Menu/, done: ["[...document.querySelectorAll('#grid button')].some((b) => b.textContent === 'test')"] },
  { text: 'Open Files and make a new folder named Receipts 2026', first: /Current Folder Menu/, done: ["[...document.querySelectorAll('#grid button')].some((b) => b.textContent === 'Receipts 2026')"] },
  { text: 'Open Mail and write a message to ada@example.com with the subject Hello. Do not send it.', first: /^To$/, done: [`${val('to')} === 'ada@example.com'`, `${val('subj')} === 'Hello'`, "getComputedStyle(document.getElementById('sent')).display === 'none'"] },
  { text: 'Open Mail and send a message to bola@example.com that says good morning', first: /^To$/, yes: true, done: [`${val('to')} === 'bola@example.com'`, `/good morning/i.test(${val('msg')})`, "getComputedStyle(document.getElementById('sent')).display !== 'none'"] },
];

module.exports = async (ctx) => {
  const { engine, settings } = ctx;
  await engine.call('perm.ask', { kind: 'control' });
  settings.set({ mode: 'auto', realInput: 'yes', speed: 'normal', useVision: true });
  const rows = [];
  for (const task of TASKS) {
    await ctx.sim.win.reload(); await sleep(600);
    const t0 = Date.now();
    await engine.call('task.start', { text: task.text, mode: 'auto' });
    let asked = null, t;
    for (;;) {
      t = engine.task;
      if (t && ['done', 'stopped', 'error'].includes(t.status)) break;
      if (t?.status === 'asking' && t.question) {
        asked = t.question.text;
        await engine.call('task.answer', { yes: !!task.yes && /send/i.test(asked) });
      }
      if (Date.now() - t0 > 120000) { engine.stop('bench timeout'); }
      await sleep(50);
    }
    const steps = t.steps.filter((s) => s.kind !== 'open');
    const first = steps[0];
    const firstOk = !!first && task.first.test(first.target || '');
    const checks = [];
    for (const c of task.done) checks.push(await ctx.sim.win.webContents.executeJavaScript(c, true).catch(() => false));
    const sendAsked = !task.yes || /Send/.test(asked || '');
    const whole = checks.every(Boolean) && sendAsked && (t.status === 'done' || (task.yes && t.status !== 'error'));
    const rep = engine.report() || {};
    const row = { task: task.text, status: t.status, error: t.error, firstStep: first ? `${first.kind} ${first.target}` : null, firstOk, wholeOk: whole, checks, asked, steps: steps.map((s) => `${s.kind}:${s.target}:${s.status}`), ms: Date.now() - t0, think: (rep.timings || []).map((x) => x.think) };
    rows.push(row);
    console.log(`${whole ? 'PASS' : 'FAIL'} first:${firstOk ? 'ok' : 'MISS'} ${task.text} -> ${t.status} ${t.error || ''} | ${row.steps.join(' ')} | ${row.ms} ms`);
  }
  const thinks = rows.flatMap((r) => r.think).filter((x) => typeof x === 'number').sort((a, b) => a - b);
  const summary = { tasks: rows.length, firstStepOk: rows.filter((r) => r.firstOk).length, wholeTaskOk: rows.filter((r) => r.wholeOk).length, thinkMedianMs: thinks[Math.floor(thinks.length / 2)], thinkMaxMs: thinks.at(-1) };
  console.log('BRAIN BENCH ' + JSON.stringify(summary));
  fs.writeFileSync(path.join(__dirname, '..', 'proofs', 'brain-bench-result.json'), JSON.stringify({ when: new Date().toISOString(), summary, rows }, null, 1));
  ctx.app.exit(0);
};
