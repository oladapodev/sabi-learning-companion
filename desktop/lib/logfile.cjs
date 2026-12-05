// The helper's log file (G7): <userData>/helper.log, so anyone can see afterwards how a part was found, whether a
// picture was taken and why, which model answered and how fast, and why no ring was drawn. It rotates at about
// 1 MB and keeps one old file (helper.log.1). Pure apart from the file writes; tested in desktop/tests/logfile.test.cjs.
//
// NEVER in this file: text Sabi typed or the person typed, document or cell content, file names and paths, window
// titles of other apps, keys from .env, web addresses beyond their host. The engine logs only structured facts
// (mode, app, sources, rectangles, confidences, timings); redact() is the second guard for every line.
const fs = require('node:fs');
const path = require('node:path');

const SECRET = /\b(?:sk|gsk|pk|rk|xai|sess|ghp|gho|github_pat|hf|AIza)[-_][A-Za-z0-9_-]{8,}|\bBearer\s+\S+|\b[A-Za-z0-9+/_-]{32,}={0,2}/g;
const ENV_LINE = /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS)\s*[=:]\s*\S+/g;
const EMAIL = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;
const URL_RE = /\b(https?:\/\/[^\s/"'<>]+)[^\s"'<>]*/gi;
const PATHS = /(?:~|\.{1,2})?\/(?:[^\s"':,)]+\/)*[^\s"':,)]+|\b[A-Za-z]:\\[^\s"']+/g;
// "Budget 2026.xlsx", "notes.txt", "oladapo.dev": a name with an extension (whole words before it with no gap sign)
const FILE_NAME = /(?:[\p{L}\p{N}_-]+ )?[\p{L}\p{N}_-]+\.(?:[A-Za-z][A-Za-z0-9]{1,4})\b(?![.\w])/gu;
const LONG_QUOTE = /(["“])([^"”]{41,})(["”])/g;

/** One log line, made safe for the file. */
function redact(line) {
  let s = String(line ?? '');
  s = s.replace(ENV_LINE, (m) => `${m.split(/[=:]/)[0]}=<secret>`);
  s = s.replace(SECRET, '<secret>');
  s = s.replace(EMAIL, '<email>');
  // a web address keeps its scheme and host only (never the path, the query or a file in it)
  const urls = [];
  s = s.replace(URL_RE, (_, origin) => { urls.push(origin); return `\u0000${urls.length - 1}\u0000`; });
  s = s.replace(PATHS, (m) => (/^\/\d/.test(m) || /^\/[a-z]{1,12}$/i.test(m) ? m : '<path>'));
  s = s.replace(FILE_NAME, (m) => (/^[\d.]+$/.test(m) || /^\d+(\.\d+)+_\w+$/.test(m) ? m : /^(?:in|at|on|to|of|from|click|open|opened|type|step|file|the|a) /i.test(m) ? `${m.split(' ')[0]} <file>` : '<file>'));
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => urls[Number(i)]);
  // long quoted text is somebody's words, not a part's name
  s = s.replace(LONG_QUOTE, '$1…$3');
  return s.replace(/[\u0000-\u0008\u000b-\u001f]+/g, ' ').slice(0, 2000);
}

/**
 * createLogFile({ dir }) -> { write(...parts), file, dir }. Lines: "2026-12-04T09:12:01.123Z <text>". Rotates when
 * the file passes `max` bytes: helper.log -> helper.log.1 (the older .1 is replaced).
 */
function createLogFile({ dir, name = 'helper.log', max = 1_000_000, fsImpl = fs, now = () => new Date() } = {}) {
  const file = dir ? path.join(dir, name) : null;
  let size = -1;
  function rotate() {
    try { fsImpl.renameSync(file, `${file}.1`); } catch { /* nothing to keep */ }
    size = 0;
  }
  return {
    file, dir,
    write(...parts) {
      if (!file) return;
      try {
        const text = parts.map((p) => (p instanceof Error ? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
        const line = `${now().toISOString()} ${redact(text)}\n`;
        if (size < 0) { try { fsImpl.mkdirSync(dir, { recursive: true }); size = fsImpl.statSync(file).size; } catch { size = 0; } }
        if (size + line.length > max) rotate();
        fsImpl.appendFileSync(file, line);
        size += Buffer.byteLength(line);
      } catch { /* a log must never break the helper */ }
    },
  };
}

module.exports = { createLogFile, redact, PATTERNS: { SECRET, ENV_LINE, EMAIL, URL_RE, LONG_QUOTE } };
