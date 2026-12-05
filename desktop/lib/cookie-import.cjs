// Bringing sign-ins (cookies) and bookmarks from the person's installed browser into Sabi's own browser.
// Reads COPIES of the browser's files (the browser may be open; its files are never changed). Nothing leaves the
// computer, nothing is logged: callers get cookie objects in memory (to set into Sabi's browser session) and counts.
//   Firefox: cookies.sqlite (moz_cookies) and places.sqlite (moz_bookmarks + moz_places).
//   Chrome, Chromium, Brave, Edge on Linux: Cookies (AES-128-CBC; "v10" = fixed key, "v11" = key from the desktop
//   keyring through libsecret) and the Bookmarks JSON file.
// Windows browsers keep their key with DPAPI: not supported here yet (they are listed but cannot be read).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const CHROMIUMS = [
  { id: 'chrome', name: 'Google Chrome', dir: '.config/google-chrome', app: 'chrome' },
  { id: 'chromium', name: 'Chromium', dir: '.config/chromium', app: 'chromium' },
  { id: 'brave', name: 'Brave', dir: '.config/BraveSoftware/Brave-Browser', app: 'brave' },
  { id: 'edge', name: 'Microsoft Edge', dir: '.config/microsoft-edge', app: 'chromium' },
];
const FIREFOXES = ['.mozilla/firefox', 'snap/firefox/common/.mozilla/firefox', '.var/app/org.mozilla.firefox/.mozilla/firefox'];
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

function iniSections(text) {
  const out = []; let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*\[(.+)\]\s*$/.exec(line);
    if (h) { cur = { _: h[1] }; out.push(cur); continue; }
    const kv = /^\s*([^=;#]+?)\s*=\s*(.*)$/.exec(line);
    if (kv && cur) cur[kv[1]] = kv[2];
  }
  return out;
}
function firefoxProfiles(root) {
  let ini; try { ini = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { return []; }
  return iniSections(ini).filter((s) => /^Profile/i.test(s._) && s.Path).map((s) => {
    const dir = s.IsRelative === '0' ? s.Path : path.join(root, s.Path);
    return { id: s.Path, name: s.Name || s.Path, dir };
  }).filter((p) => exists(path.join(p.dir, 'cookies.sqlite')) || exists(path.join(p.dir, 'places.sqlite')));
}
function chromiumProfiles(root) {
  const cookieFile = (dir) => [path.join(dir, 'Network', 'Cookies'), path.join(dir, 'Cookies')].find(exists);
  let names = {};
  try { names = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8'))?.profile?.info_cache || {}; } catch { names = {}; }
  let dirs = []; try { dirs = fs.readdirSync(root).filter((d) => d === 'Default' || /^Profile \d+$/.test(d)); } catch { return []; }
  return dirs.map((d) => ({ id: d, name: names[d]?.name || (d === 'Default' ? 'Person 1' : d), dir: path.join(root, d) }))
    .filter((p) => cookieFile(p.dir) || exists(path.join(p.dir, 'Bookmarks')));
}

/** Installed browsers and their profiles: [{ id, name, profiles: [{ id, name }] }]. */
function findBrowsers({ home = os.homedir() } = {}) {
  const out = [];
  for (const rel of FIREFOXES) {
    const profiles = firefoxProfiles(path.join(home, rel));
    if (profiles.length) { out.push({ id: `firefox:${rel}`, name: 'Firefox', kind: 'firefox', root: path.join(home, rel), profiles }); break; }
  }
  for (const b of CHROMIUMS) {
    const root = path.join(home, b.dir);
    const profiles = chromiumProfiles(root);
    if (profiles.length) out.push({ id: b.id, name: b.name, kind: 'chromium', app: b.app, root, profiles });
  }
  return out;
}
const publicList = (list) => list.map((b) => ({ id: b.id, name: b.name, profiles: b.profiles.map((p) => ({ id: p.id, name: p.name })) }));

/** A private copy of a SQLite file (and its WAL), so a running browser's lock does not matter. */
function copyDb(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-import-'));
  const dest = path.join(dir, path.basename(file));
  fs.copyFileSync(file, dest);
  for (const ext of ['-wal', '-shm']) if (exists(file + ext)) fs.copyFileSync(file + ext, dest + ext);
  fs.chmodSync(dest, 0o600);
  return { file: dest, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
function openDb(file) {
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(file, { readOnly: false });
}

const SAME_SITE = { 0: 'no_restriction', 1: 'lax', 2: 'strict' };
function cookieFor({ host, name, value, path: p, secure, httpOnly, expires, sameSite }) {
  const bare = host.replace(/^\./, '');
  const c = { url: `${secure ? 'https' : 'http'}://${bare}${p || '/'}`, name, value, path: p || '/', secure: !!secure, httpOnly: !!httpOnly, sameSite: sameSite || 'unspecified' };
  if (host.startsWith('.') && !name.startsWith('__Host-')) c.domain = host;
  if (expires) c.expirationDate = expires;
  return c;
}

// ---------------------------------------------------------------- Firefox
function readFirefox(profileDir, what, nowSec) {
  const out = { cookies: [], bookmarks: [], expired: 0, unreadable: 0 };
  if (what.includes('signins') && exists(path.join(profileDir, 'cookies.sqlite'))) {
    const c = copyDb(path.join(profileDir, 'cookies.sqlite'));
    try {
      const db = openDb(c.file);
      for (const r of db.prepare('SELECT name, value, host, path, expiry, isSecure, isHttpOnly, sameSite, originAttributes FROM moz_cookies').all()) {
        if (r.originAttributes) continue; // containers and private windows stay where they are
        const exp = Number(r.expiry) > 1e11 ? Number(r.expiry) / 1000 : Number(r.expiry); // newer Firefox keeps milliseconds
        if (exp && exp < nowSec) { out.expired++; continue; }
        out.cookies.push(cookieFor({ host: r.host, name: r.name, value: r.value, path: r.path, secure: r.isSecure, httpOnly: r.isHttpOnly, expires: exp || null, sameSite: SAME_SITE[r.sameSite] }));
      }
      db.close();
    } finally { c.done(); }
  }
  if (what.includes('bookmarks') && exists(path.join(profileDir, 'places.sqlite'))) {
    const c = copyDb(path.join(profileDir, 'places.sqlite'));
    try {
      const db = openDb(c.file);
      for (const r of db.prepare("SELECT b.title AS title, p.url AS url FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND (p.url LIKE 'http://%' OR p.url LIKE 'https://%')").all()) {
        out.bookmarks.push({ title: String(r.title || r.url).slice(0, 200), url: String(r.url).slice(0, 2000) });
      }
      db.close();
    } finally { c.done(); }
  }
  return out;
}

// ---------------------------------------------------------------- Chrome, Chromium, Brave, Edge (Linux)
const chromeKey = (password) => crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from('saltysalt'), 1, 16, 'sha1');
function decryptChrome(blob, keys, hostKey, dbVersion) {
  const b = Buffer.from(blob || []);
  if (b.length < 3) return { value: null };
  const tag = b.subarray(0, 3).toString('latin1');
  const key = tag === 'v10' ? keys.v10 : tag === 'v11' ? keys.v11 : null;
  if (!key) return { value: null, locked: tag === 'v11' };
  try {
    const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    let plain = Buffer.concat([d.update(b.subarray(3)), d.final()]);
    // from database version 24, the value starts with a SHA-256 of the cookie's host
    if (dbVersion >= 24 && plain.length >= 32 && plain.subarray(0, 32).equals(crypto.createHash('sha256').update(hostKey).digest())) plain = plain.subarray(32);
    return { value: plain.toString('utf8') };
  } catch { return { value: null, bad: true }; }
}
/** The "v11" password from the desktop keyring (libsecret), or null. Through Python's gi, like the other helpers. */
function keyringPassword(app) {
  const script = [
    'import sys, gi', "gi.require_version('Secret', '1')", 'from gi.repository import Secret',
    "for name in ('chrome_libsecret_os_crypt_password_v2', 'chrome_libsecret_os_crypt_password_v1'):",
    "    s = Secret.Schema.new(name, Secret.SchemaFlags.DONT_MATCH_NAME, {'application': Secret.SchemaAttributeType.STRING})",
    '    try:', "        p = Secret.password_lookup_sync(s, {'application': sys.argv[1]}, None)", '    except Exception:', '        p = None',
    '    if p:', '        sys.stdout.write(p); break',
  ].join('\n');
  return new Promise((resolve) => execFile('python3', ['-c', script, app], { timeout: 20000 }, (err, stdout) => resolve(err || !stdout ? null : stdout)));
}
async function readChromium(profileDir, app, what, nowSec, { keyring = keyringPassword } = {}) {
  const out = { cookies: [], bookmarks: [], expired: 0, unreadable: 0, locked: 0 };
  const cookieFile = [path.join(profileDir, 'Network', 'Cookies'), path.join(profileDir, 'Cookies')].find(exists);
  if (what.includes('signins') && cookieFile) {
    const c = copyDb(cookieFile);
    try {
      const db = openDb(c.file);
      let version = 0; try { version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value) || 0; } catch { version = 0; }
      const st = db.prepare('SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite, has_expires FROM cookies');
      st.setReadBigInts(true); // Chrome's times do not fit in a JavaScript number
      const rows = st.all();
      db.close();
      const keys = { v10: chromeKey('peanuts'), v11: null };
      if (rows.some((r) => Buffer.from(r.encrypted_value || []).subarray(0, 3).toString('latin1') === 'v11')) {
        const pw = await keyring(app);
        if (pw) keys.v11 = chromeKey(pw);
      }
      for (const r of rows) {
        // Chrome counts microseconds since 1601
        const exp = Number(r.has_expires) && Number(r.expires_utc) ? Number(BigInt(r.expires_utc) / 1000000n) - 11644473600 : null;
        if (exp && exp < nowSec) { out.expired++; continue; }
        let value = r.value;
        if (!value && r.encrypted_value && r.encrypted_value.length) {
          const dec = decryptChrome(r.encrypted_value, keys, r.host_key, version);
          if (dec.value == null) { if (dec.locked) out.locked++; else out.unreadable++; continue; }
          value = dec.value;
        }
        out.cookies.push(cookieFor({ host: r.host_key, name: r.name, value, path: r.path, secure: Number(r.is_secure), httpOnly: Number(r.is_httponly), expires: exp, sameSite: SAME_SITE[Number(r.samesite)] }));
      }
    } finally { c.done(); }
  }
  if (what.includes('bookmarks') && exists(path.join(profileDir, 'Bookmarks'))) {
    try {
      const roots = JSON.parse(fs.readFileSync(path.join(profileDir, 'Bookmarks'), 'utf8')).roots || {};
      const walk = (n) => { if (!n) return; if (n.type === 'url' && /^https?:\/\//.test(n.url || '')) out.bookmarks.push({ title: String(n.name || n.url).slice(0, 200), url: String(n.url).slice(0, 2000) }); for (const c of n.children || []) walk(c); };
      for (const k of Object.keys(roots)) walk(roots[k]);
    } catch { /* no bookmarks */ }
  }
  return out;
}

/**
 * Reads one profile. Returns { cookies, bookmarks, counts: { signins, bookmarks, expired, unreadable, locked }, note }.
 * `cookies` hold values in memory only, for the caller to set into Sabi's browser; never log them.
 */
async function readProfile({ browser, profile, what = ['signins', 'bookmarks'], home = os.homedir(), keyring, now = Date.now() } = {}) {
  const list = findBrowsers({ home });
  const b = list.find((x) => x.id === browser) || list.find((x) => x.name === browser);
  if (!b) throw new Error('Sabi could not find that browser on this computer.');
  const p = b.profiles.find((x) => x.id === profile) || b.profiles[0];
  const nowSec = Math.floor(now / 1000);
  const r = b.kind === 'firefox' ? readFirefox(p.dir, what, nowSec) : await readChromium(p.dir, b.app, what, nowSec, { keyring });
  const counts = { signins: r.cookies.length, bookmarks: r.bookmarks.length, expired: r.expired, unreadable: r.unreadable, locked: r.locked || 0 };
  let note = null;
  if (counts.locked && !counts.signins) note = `Sabi could not read the sign-ins of ${b.name}: its key is locked in this computer's keyring.${counts.bookmarks ? ` ${counts.bookmarks} bookmarks were brought in.` : ''}`;
  else if (counts.locked) note = `Sabi could not read ${counts.locked} sign-ins of ${b.name}: their key is locked in this computer's keyring.`;
  return { cookies: r.cookies, bookmarks: r.bookmarks, counts, note, browser: b.name };
}

module.exports = { findBrowsers, publicList, readProfile, decryptChrome, chromeKey, cookieFor, iniSections };
