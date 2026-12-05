// Talks to the long-running control child: desktop/native/linux_control.py on Linux, desktop/native/win_control.ps1
// on Windows (NOT TESTED). Same JSON-lines protocol on both: see the header of linux_control.py.
// Coordinates are monitor pixels of the picture. With SABI_DRY=1 the child logs input instead of sending it.
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');

function controlCommand(platform = process.platform) {
  const dir = path.join(__dirname, '..', 'native');
  if (platform === 'linux') return { cmd: 'python3', args: ['-u', path.join(dir, 'linux_control.py')] };
  if (platform === 'win32') return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'win_control.ps1')] };
  return null;
}

// `watch` (lib/telemetry.cjs helperWatch): the helper's stderr and exits, for tracebacks and "stopped by itself"
function createControl({ log = () => {}, spawnFn = spawn, cmd = controlCommand(), env = process.env, watch = null } = {}) {
  const events = new EventEmitter();
  let child = null, seq = 0, ready = null;
  const waiting = new Map();
  const info = { path: 'none', dry: env.SABI_DRY === '1', status: 'needed', monitor: null, stream: null };

  function start() {
    if (!cmd) return Promise.reject(new Error('This computer is not supported yet.'));
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      child = spawnFn(cmd.cmd, cmd.args, { stdio: ['pipe', 'pipe', 'pipe'], env });
      const me = child;
      watch?.started();
      const rl = readline.createInterface({ input: child.stdout });
      const timer = setTimeout(() => reject(new Error('The control helper did not start.')), 8000);
      rl.on('line', (line) => {
        let msg; try { msg = JSON.parse(line); } catch { return; }
        if (msg.ready) { clearTimeout(timer); info.dry = !!msg.dry; resolve(true); return; }
        if (msg.event) {
          if (msg.event === 'session' && msg.status === 'closed') { info.path = 'none'; info.status = 'needed'; }
          events.emit(msg.event, msg);
          return;
        }
        const w = waiting.get(msg.id); if (!w) return;
        waiting.delete(msg.id); clearTimeout(w.timer); w.resolve(msg);
      });
      child.stdin.on('error', () => {});
      child.stderr.on('data', (d) => { log('control:', String(d).trim().slice(0, 300)); watch?.stderr(d); });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code, signal) => {
        log('control helper exited', code);
        watch?.exit(code, signal, !!me.sabiStopping);
        for (const w of waiting.values()) { clearTimeout(w.timer); w.resolve({ ok: false, error: 'control helper stopped' }); }
        waiting.clear(); child = null; ready = null; info.path = 'none';
        if (info.status === 'ok') info.status = 'needed';
      });
    });
    return ready;
  }
  async function request(name, params = {}, timeoutMs = 4000) {
    try { await start(); } catch (e) { return { ok: false, error: e.message }; }
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'timeout' }); }, timeoutMs);
      waiting.set(id, { resolve, timer });
      if (!child?.stdin.writable) { clearTimeout(timer); waiting.delete(id); resolve({ ok: false, error: 'control helper stopped' }); return; }
      child.stdin.write(JSON.stringify({ id, cmd: name, ...params }) + '\n', () => {});
    });
  }

  return {
    events, info, start, request,
    ping: () => request('ping'),
    apps: () => request('apps', {}, 8000),
    /** Starts an app through its desktop entry with accessibility on; `uri` (http/https) for a browser. */
    launch: (app, { uri, newWindow } = {}) => request('launch', { app, ...(uri ? { uri } : {}), ...(newWindow ? { newWindow: true } : {}) }, 8000),
    /** Is the app running? From the process list (flatpak ps for Flatpaks), not the accessibility list. */
    running: (app) => request('running', { app }, 4000),
    x11Windows: () => request('x11.windows', {}, 4000),
    defaultBrowser: () => request('default_browser', {}, 2000),
    openUri: (uri, { newWindow } = {}) => request('open_uri', { uri, ...(newWindow ? { newWindow: true } : {}) }, 8000),
    /** Starts the one portal session. The system's own permission window may show; it can take as long as the person needs. */
    async startSession(tokenFile) {
      const r = await request('session.start', { tokenFile }, 180000);
      info.status = r.status === 'ok' ? 'ok' : r.status === 'unavailable' ? 'unavailable' : ['refused', 'cancelled'].includes(r.status) ? 'needed' : info.status;
      if (r.status === 'ok') { info.path = r.path || 'portal'; info.stream = r.stream || null; }
      if (r.ok === false && r.error === 'timeout') return { ...r, status: 'timeout' };
      return r;
    },
    /** Closes the system's permission window if it still waits for the person. */
    cancelSession: () => request('session.cancel', {}, 3000),
    stopSession: () => request('session.stop'),
    bindStopKey: (trigger) => request('shortcut.bind', { trigger }, 120000),
    async shot(opts = {}) {
      const r = await request('shot', { maxWidth: 1280, quality: 70, ...opts }, 5000);
      if (r.ok) info.monitor = r.monitor;
      return r;
    },
    move: (x, y) => request('move', { x, y }),
    click: (x, y, button = 'left') => request('click', { x, y, button }),
    double: (x, y) => request('double', { x, y }),
    drag: (x1, y1, x2, y2) => request('drag', { x1, y1, x2, y2 }),
    scroll: (dy, x, y) => request('scroll', { dy, ...(x != null ? { x, y } : {}) }),
    key: (key) => request('key', { key }),
    type: (text) => request('type', { text }, 10000),
    releaseAll: () => request('release_all', {}, 1000),
    stop() { if (child) { child.sabiStopping = true; child.stdin.end(); child.kill(); } },
    get pid() { return child?.pid ?? null; },
  };
}

module.exports = { createControl, controlCommand };
