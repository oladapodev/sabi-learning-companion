const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

function watchWindows(update) {
  const child = spawn('python3', ['-u', path.join(__dirname, '../native/window_info.py')], { stdio: ['ignore', 'pipe', 'ignore'] });
  child.on('error', () => update(null));
  child.on('exit', () => update(null));
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    try { update(JSON.parse(line)); } catch { update(null); }
  });
  return () => child.kill();
}

function overlaps([x, y, w, h], r) {
  return x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y;
}

function locate(target, windows) {
  const normalize = (value) => String(value || '').toLowerCase();
  const samePid = windows.filter((w) => w.pid === target.pid);
  const titleHash = target.title ? createHash('sha256').update(target.title).digest('hex') : null;
  const exact = titleHash ? samePid.filter((w) => w.titleHash === titleHash) : [];
  const matches = exact.length ? exact : samePid.filter((w) => w.wmClass && normalize(w.wmClass) === normalize(target.app));
  if (matches.length !== 1) return null;
  const win = matches[0];
  if (win.minimized || !target.frame) return null;
  const [ax, ay, aw, ah] = target.frame;
  // Compare measured dimensions before choosing an origin. Client-side shadows can
  // make the accessibility root the size of the buffer instead of the visible frame.
  const sameSize = ([, , w, h]) => Math.abs(w - aw) <= 2 && Math.abs(h - ah) <= 2;
  const origin = [win.frame, win.buffer].find((rect) => rect && sameSize(rect));
  if (!origin) return null;
  const r = { ...target.rect, x: origin[0] + target.rect.x - ax, y: origin[1] + target.rect.y - ay };
  if (!overlaps(win.frame, r) || windows.some((w) => !w.minimized && w.stack > win.stack && overlaps(w.frame, r))) return null;
  return r;
}
module.exports = { locate, watchWindows };
