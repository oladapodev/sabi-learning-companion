// Stack traces for error reports (docs/reference/TELEMETRY.md, "Errors"): scrubbing, parsing into frames, and
// resolving the web app's minified frames with the build's own source maps (kept in maps/, never public).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const mapsDir = () => path.resolve(process.env.SABI_MAPS_DIR || path.join(root, 'maps'));

// ---------- scrubbing (second line of defence; clients scrub too) ----------
const R = '<removed>';
const SCRUBS = [
  // keys and tokens first, so a key inside a path or URL is still caught
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, `Bearer ${R}`],
  [/\b(?:sk|pk|rk)[-_](?:live[-_]|test[-_]|proj[-_]|ant[-_])?[A-Za-z0-9_-]{12,}/g, R],
  [/\b(?:gsk|phc|phx|xai|ghp|gho|ghs|github_pat|glpat|hf|AIza)[-_]?[A-Za-z0-9_-]{16,}/g, R],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, R], // JWT
  [/([?&](?:key|api_key|apikey|token|access_token|secret|password|sig|signature|code)=)[^&#\s"')]+/gi, `$1${R}`],
  // e-mail addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, R],
  // home folders: keep what comes after the user's folder
  [/(?:file:\/\/)?(?:\/var)?\/home\/[^/\\\s:"'()]+/g, R],
  [/(?:file:\/\/)?\/Users\/[^/\\\s:"'()]+/g, R],
  [/(?:file:\/\/\/)?[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\\/\s:"'()]+/gi, R],
  [/(?:file:\/\/)?\/root(?=\/)/g, R],
  // long hex strings (hashes, ids, keys)
  [/\b[0-9a-fA-F]{32,}\b/g, R],
];
// long base64-like tokens: at least 32 characters with digits, small and capital letters mixed
const TOKEN = /[A-Za-z0-9_+=-]{32,}/g;
const looksLikeToken = (s) => /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s);

/** Replace anything that may identify a person or hold a secret with "<removed>". Never throws. */
export function scrub(value) {
  if (typeof value !== 'string' || !value) return value;
  try {
    let s = value;
    for (const [re, to] of SCRUBS) s = s.replace(re, to);
    return s.replace(TOKEN, (m) => (looksLikeToken(m) ? R : m));
  } catch { return ''; }
}

// ---------- parsing ----------
const notOurs = (file) => /^index \d+$|node_modules|^node:|^internal[/:]|\(native\)|^native$|<anonymous>|^(?:chrome|moz|safari(?:-web)?|webkit-masked-url)-extension:|^(?:chrome|moz)-extension|^webpack-internal|\/electron\/js2c\/|^electron\/js2c|^electron:/.test(file || '') || /site-packages|dist-packages|\/lib\/python\d/.test(file || '');

const V8 = /^\s*at (?:(.+?) \()?((?:[a-z][a-z0-9+.-]*:)?[^()]*?):(\d+):(\d+)\)?\s*$/i;
const V8_NOPOS = /^\s*at (?:(.+?) \()?([^():]+|native|<anonymous>)\)?\s*$/;
const GECKO = /^\s*(.*?)(?:\((.*)\))?@(.+?):(\d+):(\d+)\s*$/;
const PY = /^\s*File "(.+)", line (\d+)(?:, in (.+))?\s*$/;

/** JavaScript (V8, Firefox, Safari) or Python stack text → frames, innermost (where it failed) first. */
export function parseStack(stack, lang) {
  if (typeof stack !== 'string' || !stack) return [];
  const lines = stack.split(/\r?\n/).slice(0, 400);
  const isPy = lang === 'python' || lines.some((l) => PY.test(l)) || /^Traceback \(most recent call last\)/m.test(stack);
  const frames = [];
  if (isPy) {
    for (const l of lines) {
      const m = PY.exec(l);
      if (m) frames.push(frame('python', (m[3] || '<module>').trim(), m[1], +m[2], undefined));
    }
    return frames.reverse().slice(0, 60); // a traceback lists the newest call last
  }
  for (const l of lines) {
    let m = V8.exec(l);
    if (m && /^\s*at /.test(l)) {
      let fn = (m[1] || '').trim();
      let file = m[2].trim();
      if (fn.startsWith('async ')) fn = fn.slice(6);
      const ev = /^eval at .*?, (.+)$/.exec(file); if (ev) file = ev[1];
      frames.push(frame('javascript', fn || '?', file, +m[3], +m[4]));
      continue;
    }
    m = V8_NOPOS.exec(l);
    if (m && /^\s*at /.test(l)) { frames.push(frame('javascript', (m[1] || m[2] || '?').trim(), m[2] || '', undefined, undefined)); continue; }
    m = GECKO.exec(l);
    if (m && !/^\s*at /.test(l)) frames.push(frame('javascript', (m[1] || '').replace(/[/<]+$/, '').trim() || '?', m[3].trim(), +m[4], +m[5]));
  }
  return frames.slice(0, 60);
}
function frame(lang, fn, filename, lineno, colno) {
  const f = { lang, function: String(fn).slice(0, 200), filename: String(filename).slice(0, 400), in_app: !notOurs(filename), resolved: false };
  if (Number.isFinite(lineno)) f.lineno = lineno;
  if (Number.isFinite(colno)) f.colno = colno;
  return f;
}

// ---------- source maps ----------
const B64 = new Int8Array(128).fill(-1);
'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split('').forEach((c, i) => { B64[c.charCodeAt(0)] = i; });

/** Decode a source map's "mappings" into one Int32Array per generated line: [col, src, line, col, name] × n (name -1 when none). */
export function decodeMappings(mappings) {
  const lines = [];
  let seg = [];
  let line = [];
  let src = 0, oLine = 0, oCol = 0, name = 0;
  let value = 0, shift = 0;
  let gCol = 0;
  const flushSeg = () => {
    if (seg.length === 0) return;
    gCol += seg[0];
    if (seg.length >= 4) {
      src += seg[1]; oLine += seg[2]; oCol += seg[3];
      if (seg.length >= 5) name += seg[4];
      line.push(gCol, src, oLine, oCol, seg.length >= 5 ? name : -1);
    }
    seg = [];
  };
  for (let i = 0; i <= mappings.length; i++) {
    const c = i < mappings.length ? mappings.charCodeAt(i) : 59; // end acts as ';'
    if (c === 44 || c === 59) { // ',' or ';'
      flushSeg();
      if (c === 59) { lines.push(Int32Array.from(line)); line = []; gCol = 0; }
      continue;
    }
    const d = c < 128 ? B64[c] : -1;
    if (d < 0) throw new Error('bad mapping');
    value += (d & 31) << shift;
    if (d & 32) { shift += 5; continue; }
    seg.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0; shift = 0;
  }
  return lines;
}

/** Position in generated code (line 1-based, column 1-based) → original { source, line, column, name } or null. */
export function lookup(map, line, column) {
  const segs = map.lines[line - 1];
  if (!segs || !segs.length) return null;
  const col = column - 1;
  let lo = 0, hi = segs.length / 5 - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid * 5] <= col) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (best < 0) return null;
  const o = best * 5;
  const source = map.sources[segs[o + 1]];
  if (source === undefined) return null;
  return { source, line: segs[o + 2] + 1, column: segs[o + 3] + 1, name: segs[o + 4] >= 0 ? map.names[segs[o + 4]] ?? null : null };
}

export function parseMap(json) {
  const raw = typeof json === 'string' ? JSON.parse(json) : json;
  if (!raw || raw.version !== 3 || typeof raw.mappings !== 'string') throw new Error('not a source map');
  const sourceRoot = raw.sourceRoot || '';
  const sources = (raw.sources || []).map((s) => cleanSource(sourceRoot + (s || '')));
  return { sources, names: raw.names || [], lines: decodeMappings(raw.mappings) };
}
// "../../src/app/App.tsx" → "src/app/App.tsx"; "../node_modules/react/…" keeps node_modules so it is marked not ours
const cleanSource = (s) => s.replace(/^(?:webpack:\/\/\/?|file:\/\/)/, '').replace(/^(?:\.\.?\/)+/, '').replace(/^\/+/, '');

// Lazily loaded maps, a few at a time. Missing maps are remembered for a while so a flood of reports is cheap.
const cache = new Map(); // file → { map, at } | { missing: true, at }
const CACHE_MAX = 6, MISSING_TTL = 10 * 60_000;
/** "/assets/index-AbC123.js" (any origin) → maps/index-AbC123.js.map, or null when the frame is not one of ours. */
export function mapFileFor(filename) {
  let p = String(filename || '');
  try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) p = new URL(p).pathname; } catch { return null; }
  const m = /\/assets\/([A-Za-z0-9._-]{1,120}\.m?js)$/.exec(p);
  return m && !m[1].startsWith('.') ? path.join(mapsDir(), `${m[1]}.map`) : null;
}
export function loadMap(file) {
  const hit = cache.get(file);
  if (hit && (!hit.missing || Date.now() - hit.at < MISSING_TTL)) { cache.delete(file); cache.set(file, hit); return hit.map || null; }
  let entry;
  try {
    const st = fs.statSync(file);
    if (st.size > 40 * 1024 * 1024) throw new Error('too large');
    entry = { map: parseMap(fs.readFileSync(file, 'utf8')), at: Date.now() };
  } catch { entry = { missing: true, at: Date.now() }; }
  cache.set(file, entry);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return entry.map || null;
}
export const clearMapCache = () => cache.clear();

/**
 * Resolve minified web frames with the build's maps (frames are innermost first). The function name of a frame
 * is taken from the call site in the frame below it (its caller), which is where the map names the function;
 * when that is not known the minified name stays. Frames without a map are returned as they are (resolved: false).
 */
export function resolveFrames(frames) {
  const out = frames.map((f) => ({ ...f }));
  const pos = out.map((f) => {
    if (f.lang !== 'javascript' || !Number.isFinite(f.lineno) || !Number.isFinite(f.colno)) return null;
    const file = mapFileFor(f.filename);
    const map = file && loadMap(file);
    return map ? lookup(map, f.lineno, f.colno) : null;
  });
  out.forEach((f, i) => {
    const p = pos[i];
    if (!p) return;
    f.filename = p.source; f.lineno = p.line; f.colno = p.column; f.resolved = true;
    f.in_app = !notOurs(p.source);
    const callerName = pos[i + 1]?.name;
    if (callerName) f.function = callerName;
  });
  return out;
}
