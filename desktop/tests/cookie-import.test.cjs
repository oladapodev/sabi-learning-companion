// Sign-ins and bookmarks from SYNTHETIC browser profiles built here in a temp folder (never a real profile).
// Cookie values are checked in memory and never printed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { findBrowsers, publicList, readProfile, chromeKey } = require('../lib/cookie-import.cjs');

const NOW = Date.UTC(2026, 11, 3) ;
const sec = (days) => Math.floor(NOW / 1000) + days * 86400;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-fake-home-'));

function firefox() {
  const root = path.join(home, '.mozilla/firefox');
  const prof = path.join(root, 'abcd.default-release');
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(root, 'profiles.ini'), '[General]\nStartWithLastProfile=1\n\n[Profile0]\nName=default-release\nIsRelative=1\nPath=abcd.default-release\nDefault=1\n');
  const db = new DatabaseSync(path.join(prof, 'cookies.sqlite'));
  db.exec('CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT \'\', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER, creationTime INTEGER, isSecure INTEGER, isHttpOnly INTEGER, inBrowserElement INTEGER DEFAULT 0, sameSite INTEGER DEFAULT 0, rawSameSite INTEGER DEFAULT 0, schemeMap INTEGER DEFAULT 0)');
  const ins = db.prepare('INSERT INTO moz_cookies (originAttributes, name, value, host, path, expiry, isSecure, isHttpOnly, sameSite) VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('', 'SID', 'ff-secret-1', '.example.com', '/', sec(30), 1, 1, 1);
  ins.run('', 'pref', 'ff-secret-2', 'shop.test', '/', sec(5) * 1000, 0, 0, 0);         // milliseconds, as newer Firefox keeps them
  ins.run('', 'old', 'ff-secret-3', '.example.com', '/', sec(-2), 1, 0, 0);             // expired
  ins.run('^userContextId=2', 'work', 'ff-secret-4', '.example.com', '/', sec(30), 1, 0, 0); // a container: left alone
  db.close();
  const pl = new DatabaseSync(path.join(prof, 'places.sqlite'));
  pl.exec('CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT); CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, title TEXT)');
  pl.exec("INSERT INTO moz_places VALUES (1, 'https://www.wikipedia.org/', 'Wikipedia'), (2, 'https://example.com/a', 'A'), (3, 'place:sort=8', 'Recent')");
  pl.exec("INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 'menu'), (2, 1, 1, 1, 'Wikipedia'), (3, 1, 2, 1, 'Example'), (4, 1, 3, 1, 'Recent tags')");
  pl.close();
}

const enc = (tag, password, value, host, version) => {
  const c = crypto.createCipheriv('aes-128-cbc', chromeKey(password), Buffer.alloc(16, 0x20));
  const plain = version >= 24 ? Buffer.concat([crypto.createHash('sha256').update(host).digest(), Buffer.from(value)]) : Buffer.from(value);
  return Buffer.concat([Buffer.from(tag), c.update(plain), c.final()]);
};
const chromeTime = (s) => BigInt(s + 11644473600) * 1000000n;
function chromium(dir, { version = 24, v11password = 'keyring-pass' } = {}) {
  const root = path.join(home, dir);
  const prof = path.join(root, 'Default');
  fs.mkdirSync(path.join(prof, 'Network'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Ada' } } } }));
  const db = new DatabaseSync(path.join(prof, 'Network', 'Cookies'));
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cookies (creation_utc INTEGER, host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, last_access_utc INTEGER, has_expires INTEGER, is_persistent INTEGER, priority INTEGER, samesite INTEGER, source_scheme INTEGER, source_port INTEGER, last_update_utc INTEGER)');
  db.prepare('INSERT INTO meta VALUES (?, ?)').run('version', String(version));
  const ins = db.prepare('INSERT INTO cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, has_expires, is_persistent, samesite) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  ins.run('.google.test', 'SID', '', enc('v10', 'peanuts', 'cr-secret-1', '.google.test', version), '/', chromeTime(sec(60)), 1, 1, 1, 1, 0);
  ins.run('mail.test', 'session', '', enc('v11', v11password, 'cr-secret-2', 'mail.test', version), '/', 0n, 1, 1, 0, 0, 1);
  ins.run('.old.test', 'gone', '', enc('v10', 'peanuts', 'cr-secret-3', '.old.test', version), '/', chromeTime(sec(-1)), 1, 0, 1, 1, -1);
  ins.run('plain.test', 'p', 'cr-plain', Buffer.alloc(0), '/', chromeTime(sec(9)), 0, 0, 1, 1, 2);
  db.close();
  fs.writeFileSync(path.join(prof, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'Sabi', url: 'https://sabi.test/' }, { type: 'folder', children: [{ type: 'url', name: 'News', url: 'https://news.test/' }] }] }, other: { type: 'folder', children: [{ type: 'url', name: 'js', url: 'javascript:alert(1)' }] } } }));
}

firefox();
chromium('.config/google-chrome');
chromium('.config/BraveSoftware/Brave-Browser', { version: 18 });

test('finds the synthetic browsers and their profiles', () => {
  const list = publicList(findBrowsers({ home }));
  assert.deepEqual(list.map((b) => b.name), ['Firefox', 'Google Chrome', 'Brave']);
  assert.deepEqual(list[1].profiles, [{ id: 'Default', name: 'Ada' }]);
  assert.equal(list[0].profiles[0].name, 'default-release');
  assert.ok(!JSON.stringify(list).includes(home), 'no file paths go to the interface');
});

test('Firefox: live cookies in, expired and container cookies skipped, bookmarks only for web pages', async () => {
  const r = await readProfile({ browser: 'firefox:.mozilla/firefox', home, now: NOW });
  assert.deepEqual(r.counts, { signins: 2, bookmarks: 2, expired: 1, unreadable: 0, locked: 0 });
  const sid = r.cookies.find((c) => c.name === 'SID');
  assert.equal(sid.value, 'ff-secret-1');
  assert.equal(sid.domain, '.example.com');
  assert.equal(sid.url, 'https://example.com/');
  assert.equal(sid.httpOnly, true);
  assert.equal(sid.sameSite, 'lax');
  assert.equal(r.cookies.find((c) => c.name === 'pref').expirationDate, sec(5));
  assert.equal(r.cookies.find((c) => c.name === 'pref').domain, undefined, 'host-only cookie stays host-only');
  assert.deepEqual(r.bookmarks.map((b) => b.title).sort(), ['Example', 'Wikipedia']);
});

test('Chrome (database 24): v10 and v11 decrypted, host hash removed, expired skipped', async () => {
  const r = await readProfile({ browser: 'chrome', profile: 'Default', home, now: NOW, keyring: async (app) => (app === 'chrome' ? 'keyring-pass' : null) });
  assert.deepEqual(r.counts, { signins: 3, bookmarks: 2, expired: 1, unreadable: 0, locked: 0 });
  const byName = Object.fromEntries(r.cookies.map((c) => [c.name, c]));
  assert.equal(byName.SID.value, 'cr-secret-1');
  assert.equal(byName.session.value, 'cr-secret-2');
  assert.equal(byName.session.expirationDate, undefined, 'a session cookie stays a session cookie');
  assert.equal(byName.p.value, 'cr-plain');
  assert.equal(byName.p.sameSite, 'strict');
  assert.equal(r.note, null);
});

test('Brave (older database): without the keyring key, v11 sign-ins are counted as locked and the rest come in', async () => {
  const r = await readProfile({ browser: 'brave', home, now: NOW, keyring: async () => null });
  assert.deepEqual(r.counts, { signins: 2, bookmarks: 2, expired: 1, unreadable: 0, locked: 1 });
  assert.equal(r.cookies.find((c) => c.name === 'SID').value, 'cr-secret-1');
  assert.match(r.note, /could not read 1 sign-ins of Brave/);
});

test('only what was asked for', async () => {
  const r = await readProfile({ browser: 'chrome', home, now: NOW, what: ['bookmarks'], keyring: async () => null });
  assert.equal(r.counts.signins, 0);
  assert.equal(r.counts.bookmarks, 2);
});

test('the profile files are not changed and no copies are left behind', async () => {
  const f = path.join(home, '.mozilla/firefox/abcd.default-release/cookies.sqlite');
  const before = fs.statSync(f).mtimeMs;
  const tmpBefore = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('sabi-import-')).length;
  await readProfile({ browser: 'firefox:.mozilla/firefox', home, now: NOW });
  assert.equal(fs.statSync(f).mtimeMs, before);
  assert.equal(fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('sabi-import-')).length, tmpBefore);
});

test.after(() => fs.rmSync(home, { recursive: true, force: true }));
