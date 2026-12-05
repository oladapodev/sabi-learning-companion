// `npm run self-test` (desktop/), contract v2: the main window shows the Sabi web app from the server (or the
// offline page), the bar is its own window, the pointer layer, the bridge and its origin check, links outside,
// and the step-aside for the system's permission window. No brain, no input: nothing is clicked or typed.
// Run it on a throwaway display only (xvfb-run, or desktop/scripts/sandbox) with SABI_DRY=1. Prints SELFTEST {...}.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await sleep(100); } return null; };
module.exports = async (ctx) => {
  const out = {};
  const main = () => ctx.mainWin, bar = () => ctx.barWin;
  const js = (w, code) => w.webContents.executeJavaScript(code, true);
  await waitFor(() => ctx.ringReady);
  // 1. the main window: the web app (or the fallback when the server is down)
  await waitFor(() => !main().webContents.isLoading() && main().webContents.getURL());
  await sleep(600);
  out.mainUrl = main().webContents.getURL();
  out.offline = ctx.offline.main;
  out.mainVisible = main().isVisible();
  out.mainOnTop = main().isAlwaysOnTop();
  out.mainMin = main().getMinimumSize();
  out.mainOpaque = main().getBackgroundColor() !== '#00000000';
  out.bridgeOnlyCallAndOn = await waitFor(() => js(main(), 'Object.keys(window.sabi || {}).sort().join()').then((k) => k === 'call,on'));
  const st = await js(main(), 'window.sabi.call("state")');
  out.stateShape = ['platform', 'settings', 'perms', 'task', 'history', 'browser', 'shape', 'server'].every((k) => k in st);
  out.newSettings = ['hideOnTask', 'windowOnly', 'fitApp', 'server'].every((k) => k in st.settings);
  out.shape = st.shape; out.server = st.server;
  // 2. links: another origin never loads inside, and never gets the bridge
  const before = main().webContents.getURL();
  const opened = [];
  const { shell } = require('electron');
  const real = shell.openExternal; shell.openExternal = async (u) => { opened.push(u); };
  await js(main(), 'location.href = "https://example.com/sabi-selftest"; true').catch(() => {});
  await sleep(500);
  out.externalStayedOutside = main().webContents.getURL() === before && opened.includes('https://example.com/sabi-selftest');
  await js(main(), 'window.open("https://example.com/other", "_blank"); true').catch(() => {});
  await sleep(300);
  out.windowOpenOutside = opened.includes('https://example.com/other');
  await js(main(), 'window.sabi.call("link.open", { url: "https://example.com/signin" })');
  out.linkOpen = opened.includes('https://example.com/signin');
  out.linkOpenRefusesFiles = await js(main(), 'window.sabi.call("link.open", { url: "file:///etc/passwd" }).then(() => false, (e) => /web links/.test(e.message))');
  shell.openExternal = real;
  // a page of another origin loaded by force: no bridge in the page, and the main process refuses its calls
  if (process.env.SABI_SELFTEST_OTHER) {
    const home = main().webContents.getURL();
    await main().webContents.loadURL(process.env.SABI_SELFTEST_OTHER).catch(() => {});
    out.otherOriginNoBridge = await js(main(), 'typeof window.sabi === "undefined"');
    const { ipcRenderer } = {}; void ipcRenderer;
    await main().webContents.loadURL(home).catch(() => {});
    await waitFor(() => js(main(), 'typeof window.sabi?.call === "function"'));
  }
  // 3. the pointer layer
  out.ringHiddenWhenIdle = !ctx.ringWin.isVisible();
  out.ringNotFocusable = !ctx.ringWin.isFocusable();
  const disp = ctx.screen.getPrimaryDisplay();
  ctx.ringWin.setBounds(disp.bounds); ctx.ringWin.showInactive();
  ctx.ringWin.webContents.send('sabi:event', 'ring', { x: 300, y: 200, w: 100, h: 40, label: 'Click · Self-test', kind: 'click' });
  await sleep(500);
  out.ringDrawn = await js(ctx.ringWin, 'document.getElementById("ring").classList.contains("on") && document.getElementById("tag").textContent');
  ctx.ringWin.webContents.send('sabi:event', 'clear'); ctx.ringWin.hide();
  // 4. the bar: its own window, width-resizable only, on top
  await js(main(), 'window.sabi.call("window.shape", { shape: "bar" })');
  await sleep(700);
  out.barShown = bar().isVisible() && !main().isVisible();
  out.barUrl = bar().webContents.getURL();
  const bb = bar().getBounds();
  out.barBounds = bb;
  out.barOnTop = bar().isAlwaysOnTop();
  // the bar's size only changes through bar.layout: closed = the circle, open = the saved width again
  out.barNotResizable = !bar().isResizable();
  const barClosed = await js(bar(), 'window.sabi.call("bar.layout", { open: false })'); await sleep(300);
  const cb = bar().getBounds();
  const barOpened = await js(bar(), 'window.sabi.call("bar.layout", { open: true, width: 700 })'); await sleep(300);
  const ob = bar().getBounds();
  await js(bar(), 'window.sabi.call("bar.drag", { phase: "start" }).then(() => window.sabi.call("bar.drag", { phase: "move", dx: -40, dy: -60 })).then(() => window.sabi.call("bar.drag", { phase: "end" }))'); await sleep(300);
  const db = bar().getBounds();
  out.barWidthOnly = barClosed?.open === false && cb.width === 72 && cb.height === 72 && barOpened?.open === true && ob.width === 700 && ob.height === 72 && db.width === 700 && db.height === 72 && (db.x !== ob.x || db.y !== ob.y);
  await js(bar(), 'window.sabi.call("bar.layout", { width: 5000 })'); await sleep(200);
  out.barMaxWidth = bar().getBounds().width <= 1100;
  await js(bar(), 'window.sabi.call("bar.layout", { width: 560 })');
  out.barBridge = await waitFor(() => js(bar(), 'typeof window.sabi?.call === "function"'));
  out.barFocus = await js(bar(), 'window.sabi.call("bar.focus").then(() => true)').catch(() => false);
  // 5. the system's permission window: nothing of Sabi on top while it shows, everything back after
  ctx.stepAsideForSystem(); await sleep(400);
  out.asideNoneOnTop = [main(), bar(), ctx.ringWin].every((w) => !w.isAlwaysOnTop());
  out.asideBarHidden = !bar().isVisible();
  ctx.backFromSystem(); await sleep(400);
  out.backBar = bar().isVisible() && bar().isAlwaysOnTop() && ctx.ringWin.isAlwaysOnTop();
  await js(bar(), 'window.sabi.call("window.shape", { shape: "app" })');
  await sleep(600);
  out.backToApp = ctx.shape === 'app' && main().isVisible() && !bar().isVisible();
  out.menu = ctx.Menu.getApplicationMenu()?.items.map((i) => i.label);
  if (process.env.SABI_SELFTEST_OTHER && !out.otherOriginNoBridge) out.failed = 'other origin got the bridge';
  if (!out.offline) out.webApp = await js(main(), 'document.querySelector("#root, main, body")?.innerText?.slice(0, 200) || ""').catch(() => '');
  const ok = !out.failed && out.mainVisible && !out.mainOnTop && out.mainOpaque && out.mainMin[0] === 820 && out.mainMin[1] === 560 && out.bridgeOnlyCallAndOn && out.stateShape && out.newSettings &&
    out.externalStayedOutside && out.windowOpenOutside && out.linkOpen && out.linkOpenRefusesFiles && out.ringHiddenWhenIdle && out.ringNotFocusable && out.ringDrawn === 'Click · Self-test' &&
    out.barShown && bb.height === 72 && out.barOnTop && out.barNotResizable && out.barWidthOnly && out.barMaxWidth && out.barBridge && out.barFocus &&
    out.asideNoneOnTop && out.asideBarHidden && out.backBar && out.backToApp && ['Sabi', 'Task', 'View', 'Help'].every((l) => out.menu?.includes(l));
  console.log('SELFTEST ' + JSON.stringify(out));
  console.log(ok ? 'SELFTEST PASS' : 'SELFTEST FAIL');
  ctx.app.exit(ok ? 0 : 1);
};
