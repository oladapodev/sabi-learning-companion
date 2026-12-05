// The helper's settings, saved as JSON in the Electron userData folder, in the shape of APP_CONTRACT.md `Settings`
// plus a few things only the engine uses (window places, Sabi's browser). Every value is checked on load, so a
// hand-edited or old file can never put the helper in a strange state.
const fs = require('node:fs');
const path = require('node:path');

/** The plan's always-ask words. The server always enforces these too (server/helper.mjs ASK_WORDS). */
const CORE_ASK_WORDS = ['send', 'post', 'delete', 'remove', 'pay', 'buy', 'order', 'install', 'uninstall', 'sign out', 'confirm', 'submit', 'format'];
/** The stop keys the person can choose: shown words -> Electron accelerator and GNOME trigger. */
const STOP_KEYS = {
  'Ctrl + Alt + Esc': { accel: 'CommandOrControl+Alt+Escape', gnome: '<Control><Alt>Escape' },
  'Ctrl + Shift + F12': { accel: 'CommandOrControl+Shift+F12', gnome: '<Control><Shift>F12' },
  Pause: { accel: 'Pause', gnome: 'Pause' },
};
const COLORS = ['yellow', 'blue', 'green', 'red', 'violet', 'pink', 'cyan', 'orange'];
/** Speed: how long the ring shows before Sabi acts, and the typing pace. */
const SPEED = { slow: { leadMs: 450, charMs: 60 }, normal: { leadMs: 150, charMs: 0 }, fast: { leadMs: 0, charMs: 0 } };

const DEFAULTS = {
  mode: 'auto', speed: 'normal', theme: 'dark',
  askWords: ['send', 'delete', 'pay', 'buy', 'install', 'sign out'],
  neverApps: [], stopKey: 'Ctrl + Alt + Esc',
  pointer: { color: 'yellow', size: 'normal', ring: true },
  voice: false, onTop: false, startAs: 'app', useVision: true, realInput: 'ask',
  // APP_CONTRACT.md v2
  hideOnTask: true, windowOnly: true, fitApp: true,
  // APP_CONTRACT.md v6: "Share usage and error reports" (docs/reference/TELEMETRY.md); off = nothing is sent
  telemetry: true,
  // an installed app opens Sabi from the website (main.cjs sets SABI_DEFAULT_SERVER when packaged); a checkout uses the local server
  server: process.env.SABI_DEFAULT_SERVER || 'http://127.0.0.1:8787',
};
/** The Sabi server the windows load: http(s) only, no path, no credentials. Anything else -> the default. */
function cleanServer(v) {
  try {
    const u = new URL(String(v || ''));
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return DEFAULTS.server;
    return u.origin;
  } catch { return DEFAULTS.server; }
}

const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const words = (v, max = 40) => [...new Set((Array.isArray(v) ? v : []).map((w) => String(w).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30)).filter((w) => w.length >= 2))].slice(0, max);
const rect = (r) => (r && [r.x, r.y, r.width, r.height].every(Number.isInteger) && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);

/** Settings as the interface sees them (APP_CONTRACT.md). */
function cleanPublic(s = {}) {
  const p = s.pointer && typeof s.pointer === 'object' ? s.pointer : {};
  return {
    mode: oneOf(s.mode, ['auto', 'step', 'show', 'teach'], DEFAULTS.mode),
    speed: oneOf(s.speed, Object.keys(SPEED), DEFAULTS.speed),
    theme: oneOf(s.theme, ['dark', 'light'], DEFAULTS.theme),
    askWords: Array.isArray(s.askWords) ? words(s.askWords) : DEFAULTS.askWords,
    neverApps: words(s.neverApps, 60),
    stopKey: oneOf(s.stopKey, Object.keys(STOP_KEYS), DEFAULTS.stopKey),
    pointer: { color: oneOf(p.color, COLORS, 'yellow'), size: oneOf(p.size, ['small', 'normal', 'large'], 'normal'), ring: p.ring !== false },
    voice: s.voice === true,
    onTop: s.onTop === true,
    startAs: oneOf(s.startAs, ['app', 'bar'], 'app'),
    useVision: s.useVision !== false,
    realInput: oneOf(s.realInput, ['ask', 'yes', 'no'], 'ask'),
    hideOnTask: s.hideOnTask !== false,
    windowOnly: s.windowOnly !== false,
    fitApp: s.fitApp !== false,
    telemetry: s.telemetry !== false,
    server: cleanServer(s.server ?? DEFAULTS.server),
  };
}
/** Everything that is saved: the public settings plus the engine's own. */
function clean(s = {}) {
  const imported = s.imported && typeof s.imported === 'object' ? { signins: Math.max(0, Number(s.imported.signins) | 0), bookmarks: Math.max(0, Number(s.imported.bookmarks) | 0) } : null;
  return {
    ...cleanPublic(s),
    v: 2,
    browserOn: s.browserOn === true,
    imported,
    appBounds: rect(s.appBounds),
    barBounds: rect(s.barBounds),
  };
}

function createSettings(dir) {
  const file = path.join(dir, 'helper-settings.json');
  let value;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Settings saved by the first helper kept its window above everything, which covered the app Sabi was using
    // and the system's permission window. Version 2 starts with that off; the person can turn it on again.
    if (raw.v !== 2) raw.onTop = false;
    value = clean(raw);
  } catch { value = clean(DEFAULTS); }
  return {
    file,
    get: () => value,
    public: () => cleanPublic(value),
    set(patch) {
      const p = { ...patch };
      if (p.pointer) p.pointer = { ...value.pointer, ...p.pointer };
      value = clean({ ...value, ...p });
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2)); } catch { /* keep it in memory */ }
      return value;
    },
  };
}

/** Is this app on a list? Matches by lower-case app name or window title word. */
const appOnList = (list, app) => { const a = String(app || '').toLowerCase(); return !!a && list.some((x) => a === x || a.includes(x)); };

module.exports = { cleanServer, createSettings, clean, cleanPublic, DEFAULTS, CORE_ASK_WORDS, STOP_KEYS, COLORS, SPEED, appOnList };
