// Event-log recorder for desktop helper sessions. Appends JSON lines {t, kind, payload}
// to ~/Documents/Sabi/replays/desktop-<timestamp>.jsonl. No screen video is recorded.
const fs = require('node:fs');
const path = require('node:path');

const KINDS = new Set(['session', 'step', 'caption', 'annotation', 'check', 'status', 'mode', 'stop', 'share', 'voice']);

function stamp(d = new Date()) {
  return d.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
}

function createReplay(dir, { now = () => Date.now() } = {}) {
  const start = now();
  const file = path.join(dir, `desktop-${stamp(new Date(start))}.jsonl`);
  let ready = false;
  const last = {};
  function record(kind, payload = {}) {
    if (!KINDS.has(kind)) return false;
    const safe = JSON.parse(JSON.stringify(payload ?? {}));
    const key = kind + JSON.stringify(safe);
    if ((kind === 'status' || kind === 'mode') && last[kind] === key) return false; // collapse repeated identical state lines
    last[kind] = key;
    if (!ready) { fs.mkdirSync(dir, { recursive: true }); ready = true; }
    fs.appendFileSync(file, JSON.stringify({ t: now() - start, kind, payload: safe }) + '\n');
    return true;
  }
  return { file, record };
}

function readReplay(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

module.exports = { createReplay, readReplay, KINDS };
