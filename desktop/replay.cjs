// Event-log recorder for desktop helper sessions. Appends JSON lines {t, kind, payload}
// to ~/Documents/Sabi/replays/desktop-<timestamp>.jsonl. No screen video, no pictures, and never the
// text that was typed into a page or app (only how long it was).
const fs = require('node:fs');
const path = require('node:path');

const KINDS = new Set(['session', 'step', 'caption', 'annotation', 'check', 'status', 'mode', 'stop', 'share', 'voice', 'task', 'action', 'result', 'confirm', 'end', 'consent', 'settings']);
// Payload keys that may hold typed text or a picture; they are dropped or reduced before writing.
const DROP = new Set(['text', 'image', 'value', 'password', 'screenshot']);
// Kinds that describe what Sabi did in a page or app. (Captions keep their text: that is what Sabi said.)
const SCRUBBED = new Set(['step', 'action', 'result', 'confirm', 'task']);

function stamp(d = new Date()) {
  return d.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
}

/** Removes typed text and pictures from a payload, keeping only the length of typed text. */
function scrub(payload) {
  if (!payload || typeof payload !== 'object') return payload ?? {};
  if (Array.isArray(payload)) return payload.map(scrub);
  const out = {};
  for (const [k, v] of Object.entries(payload)) {
    if (DROP.has(k)) { if (k === 'text' && typeof v === 'string') out.textLength = v.length; continue; }
    out[k] = v && typeof v === 'object' ? scrub(v) : v;
  }
  return out;
}

function createReplay(dir, { now = () => Date.now() } = {}) {
  const start = now();
  const file = path.join(dir, `desktop-${stamp(new Date(start))}.jsonl`);
  let ready = false;
  const last = {};
  function record(kind, payload = {}) {
    if (!KINDS.has(kind)) return false;
    const plain = JSON.parse(JSON.stringify(payload ?? {}));
    const safe = SCRUBBED.has(kind) ? scrub(plain) : plain;
    const key = kind + JSON.stringify(safe);
    if ((kind === 'status' || kind === 'mode') && last[kind] === key) return false; // collapse repeated identical state lines
    last[kind] = key;
    if (!ready) { fs.mkdirSync(dir, { recursive: true }); ready = true; }
    fs.appendFileSync(file, JSON.stringify({ t: now() - start, at: new Date(now()).toISOString(), kind, payload: safe }) + '\n');
    return true;
  }
  return { file, record };
}

function readReplay(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

module.exports = { createReplay, readReplay, scrub, KINDS };
