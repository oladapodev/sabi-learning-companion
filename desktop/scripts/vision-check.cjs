// Vision check (dry): the pretend desktop gives NO places (SABI_SIM_COORDS=none), so Sabi must find every key from a
// picture of the pretend desktop through POST /api/helper/locate. Real brain, dry input, virtual display.
//   SABI_SIM_COORDS=none node scripts/contract-check-run.cjs scripts/vision-check.cjs
const fs = require('node:fs');
const path = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (ctx) => {
  const { engine, settings } = ctx;
  await engine.call('perm.ask', { kind: 'control' });
  settings.set({ mode: 'auto', realInput: 'yes', speed: 'normal', useVision: true });
  const clicks = [];
  ctx.control.events.on('dry', (m) => { if (m.action.type === 'click') clicks.push(m.action); });
  const t0 = Date.now();
  await engine.call('task.start', { text: 'Open Calculator and work out 12 times 7', mode: 'auto' });
  let t; for (;;) { t = engine.task; if (['done', 'stopped', 'error'].includes(t.status)) break; if (Date.now() - t0 > 180000) engine.stop('timeout'); await sleep(50); }
  const truth = await ctx.sim.win.webContents.executeJavaScript('simTruth()');
  const hits = clicks.map((c) => { const k = truth.find((x) => c.x >= x.x && c.x <= x.x + x.w && c.y >= x.y && c.y <= x.y + x.h); return k ? k.name : null; });
  const errs = clicks.map((c, i) => { const k = truth.find((x) => x.name === hits[i]); return k ? Math.round(Math.hypot(c.x - (k.x + k.w / 2), c.y - (k.y + k.h / 2)) * 10) / 10 : null; });
  const display = await ctx.sim.win.webContents.executeJavaScript('document.getElementById("disp").textContent');
  const rep = engine.report();
  const out = { status: t.status, error: t.error, display, hits, centreErrPx: errs, steps: t.steps.map((s) => `${s.kind}:${s.target}:${s.status}:${s.ms}`), timings: rep.timings, totalMs: Date.now() - t0 };
  console.log('VISION CHECK ' + JSON.stringify(out));
  fs.writeFileSync(path.join(__dirname, '..', 'proofs', 'vision-check-result.json'), JSON.stringify(out, null, 1));
  ctx.app.exit(display === '84' ? 0 : 1);
};
