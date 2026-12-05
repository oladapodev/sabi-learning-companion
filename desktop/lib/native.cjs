// Talks to the long-running desktop reader child: desktop/native/linux_atspi.py on Linux,
// desktop/native/win_uia.ps1 on Windows. Same JSON-lines protocol on both. The child stays alive
// between requests so a read costs one round trip, not a process start.
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

function command() {
  const dir = path.join(__dirname, '..', 'native');
  if (process.platform === 'linux') return { cmd: 'python3', args: ['-u', path.join(dir, 'linux_atspi.py')] };
  if (process.platform === 'win32') return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'win_uia.ps1')] };
  return null;
}

// `watch` (lib/telemetry.cjs helperWatch): the helper's stderr and exits, for tracebacks and "stopped by itself"
function createReader({ log = () => {}, onFocus = () => {}, spawnFn = spawn, cmd = command(), watch = null } = {}) {
  let child = null, rl = null, seq = 0, ready = null;
  let restarting = null;
  const waiting = new Map();
  function start() {
    if (!cmd) return Promise.reject(new Error('This computer is not supported yet.'));
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      child = spawnFn(cmd.cmd, cmd.args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, NO_AT_BRIDGE: '1' } });
      const me = child;
      watch?.started();
      rl = readline.createInterface({ input: child.stdout });
      const timer = setTimeout(() => reject(new Error('The screen reader did not start.')), 8000);
      rl.on('line', (line) => {
        let msg; try { msg = JSON.parse(line); } catch { return; }
        if (msg.ready) { clearTimeout(timer); resolve(true); return; }
        if (msg.focus) { onFocus(msg.focus); return; }
        const w = waiting.get(msg.id); if (!w) return;
        waiting.delete(msg.id); clearTimeout(w.timer); w.resolve(msg);
      });
      child.stdin.on('error', () => {});
      child.stderr.on('data', (d) => { log('reader:', String(d).trim().slice(0, 300)); watch?.stderr(d); });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code, signal) => {
        log('reader exited', code);
        watch?.exit(code, signal, !!me.sabiStopping);
        for (const w of waiting.values()) { clearTimeout(w.timer); w.resolve({ ok: false, error: 'reader stopped' }); }
        waiting.clear(); child = null; ready = null;
      });
    });
    return ready;
  }
  async function request(cmdName, params = {}, timeoutMs = 4000) {
    await start();
    const id = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'timeout' }); }, timeoutMs);
      waiting.set(id, { resolve, timer });
      if (!child?.stdin.writable) { clearTimeout(timer); waiting.delete(id); resolve({ ok: false, error: 'reader stopped' }); return; }
      child.stdin.write(JSON.stringify({ id, cmd: cmdName, ...params }) + '\n', () => {});
    });
  }
  return {
    start,
    ping: () => request('ping'),
    list: (pid) => request('list', pid ? { pid } : {}),
    async snapshot(window, identity = {}) {
      const params = window ? { window, ...identity } : {};
      const result = await request('snapshot', params, 3000).catch(() => ({ ok: false }));
      if (result.ok || process.platform !== 'linux' || !window) return result;
      if (!restarting) {
        restarting = new Promise((resolve) => {
          if (!child) return resolve();
          child.once('close', resolve);
          child.sabiStopping = true;   // restarted on purpose: not "stopped by itself"
          child.kill();
        }).finally(() => { restarting = null; });
      }
      await restarting;
      return request('snapshot', params, 3000);
    },
    act: (target, action = 'press', text) => request('act', { target, action, ...(text != null ? { text } : {}) }),
    /** The thing at a point of the window (same coordinates as its snapshot). Teach me: "What is this?" */
    at: (window, x, y, identity = {}) => request('at', { window, x, y, ...identity }, 3000),
    /** A spreadsheet cell by its address ("B3"): place, whether it shows, its text, and the active cell. */
    cell: (window, address, identity = {}) => request('cell', { window, address, ...identity }, 3000),
    stop: () => { if (child) { child.sabiStopping = true; child.stdin.end(); child.kill(); } },
    get pid() { return child?.pid ?? null; },
  };
}

module.exports = { createReader, command };
