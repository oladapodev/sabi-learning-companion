// A --drive script for one check of the reports from the real app (not part of `npm test`). Run it ONLY on a
// hidden display with a throwaway HOME, a private D-Bus and SABI_DRY=1, against a stub server of your own on a free
// port that answers `GET /` with a small HTML page and records `POST /api/t`:
//
//   cd desktop
//   HOME=$(mktemp -d) XDG_RUNTIME_DIR=$(mktemp -d) SABI_DRY=1 SABI_TELEMETRY=test SABI_SERVER=http://127.0.0.1:<port> \
//   SABI_CRASH_TEST=reject env -u WAYLAND_DISPLAY -u XDG_SESSION_TYPE -u XDG_CURRENT_DESKTOP -u DBUS_SESSION_BUS_ADDRESS \
//   dbus-run-session -- xvfb-run -a ./node_modules/.bin/electron --ozone-platform=x11 --no-sandbox . --drive=tests/telemetry-drive.cjs
//
// SABI_CRASH_TEST: `reject` (an unhandled promise rejection in the main process, then quit), `throw` (an uncaught
// exception: Electron shows its error window, so the run is stopped from outside and the report waits on disk),
// `quit` (wait for reports kept from an earlier start to go, then quit). Prints TELEMETRY-DRIVE {...}.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (ctx) => {
  const how = process.env.SABI_CRASH_TEST || 'reject';
  const out = { how };
  const t0 = Date.now();
  while (Date.now() - t0 < 15000 && (!ctx.mainWin || ctx.mainWin.webContents.isLoading() || !ctx.mainWin.webContents.getURL())) await sleep(100);
  await sleep(500);
  try {
    const st = await ctx.mainWin.webContents.executeJavaScript('window.sabi.call("state")', true);
    out.stateVersion = st.version; out.stateTelemetry = st.settings.telemetry;
  } catch (e) { out.stateError = e.message; }
  if (how === 'reject') { Promise.reject(new Error('telemetry crash test (reject)')); await sleep(2000); }
  if (how === 'throw') { setTimeout(() => { throw new Error('telemetry crash test (throw)'); }, 10); await sleep(4000); }
  if (how === 'quit') await sleep(6000);
  console.log('TELEMETRY-DRIVE', JSON.stringify(out));
  ctx.app.quit();
};
