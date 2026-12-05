// Storage for accounts, login sessions and credits (docs/design/OVERHAUL_PLAN.md, section 8).
// SQLite through the built-in node:sqlite. Falls back to a temporary file (read-only disk, e.g. Vercel)
// and then to memory (node:sqlite missing). Either fallback reports persistent: false.
// Every method is synchronous, so a call cannot interleave with another request.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { sqlite = null; }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// On Vercel only /tmp can be written, and it does not last: fine for a guest's daily credits, not for accounts
// (see accountsOpen in accounts.mjs).
export const defaultDataDir = () => path.resolve(process.env.SABI_DATA_DIR || (process.env.VERCEL ? '/tmp/sabi/data' : path.join(root, 'data')));

// Versioned migrations. PRAGMA user_version holds the number of migrations applied. Only ever append.
const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     password TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL UNIQUE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     device TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE wallets (
     owner TEXT PRIMARY KEY,
     balance INTEGER NOT NULL,
     day TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE ledger (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     id TEXT NOT NULL UNIQUE,
     owner TEXT NOT NULL,
     at INTEGER NOT NULL,
     change INTEGER NOT NULL,
     reason TEXT NOT NULL,
     balance INTEGER NOT NULL
   );
   CREATE INDEX ledger_owner ON ledger(owner, seq);`,
  // 2: classes and settings kept with the account, and one-time codes for "Sign in with your browser". Additive only.
  `CREATE TABLE IF NOT EXISTS classes (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     title TEXT NOT NULL,
     lesson_id TEXT NOT NULL,
     field TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     deleted_at INTEGER,
     changed_at INTEGER NOT NULL,
     size INTEGER NOT NULL,
     body BLOB,
     PRIMARY KEY (user_id, id)
   );
   CREATE INDEX IF NOT EXISTS classes_changed ON classes(user_id, changed_at);
   CREATE TABLE IF NOT EXISTS prefs (
     user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     body TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS link_codes (
     code_hash TEXT PRIMARY KEY,
     poll_hash TEXT NOT NULL,
     state TEXT NOT NULL,
     user_id TEXT,
     device TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );`,
];

const userRow = (r) => r && { id: r.id, email: r.email, name: r.name, password: r.password, createdAt: Number(r.created_at) };
const sessionRow = (r) => r && { id: r.id, tokenHash: r.token_hash, userId: r.user_id, device: r.device, createdAt: Number(r.created_at), lastSeenAt: Number(r.last_seen_at), expiresAt: Number(r.expires_at) };
const ledgerRow = (r) => ({ id: r.id, at: Number(r.at), change: Number(r.change), reason: r.reason, balance: Number(r.balance) });
const num = (v) => (v === null || v === undefined ? null : Number(v));
const classRow = (r, withBody) => r && {
  id: r.id, title: r.title, lessonId: r.lesson_id, field: r.field ?? null, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  deletedAt: num(r.deleted_at), changedAt: Number(r.changed_at), size: Number(r.size), ...(withBody ? { body: r.body ? Buffer.from(r.body) : null } : {}),
};
const linkRow = (r) => r && { codeHash: r.code_hash, pollHash: r.poll_hash, state: r.state, userId: r.user_id ?? null, device: r.device, createdAt: Number(r.created_at), expiresAt: Number(r.expires_at) };

class DuplicateEmail extends Error { constructor() { super('duplicate email'); this.code = 'EXISTS'; } }

function sqliteStore(file, persistent) {
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA synchronous = NORMAL;');
  const version = Number(db.prepare('PRAGMA user_version').get().user_version);
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const q = {};
  const stmt = (sql) => (q[sql] ||= db.prepare(sql));
  let depth = 0;
  return {
    kind: 'sqlite', persistent, file,
    tx(fn) {
      if (depth) return fn();
      depth++; db.exec('BEGIN IMMEDIATE');
      try { const out = fn(); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { depth--; }
    },
    createUser(u) {
      try { stmt('INSERT INTO users (id, email, name, password, created_at) VALUES (?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.password, u.createdAt); }
      catch (e) { if (/UNIQUE/.test(String(e.message))) throw new DuplicateEmail(); throw e; }
    },
    userByEmail: (email) => userRow(stmt('SELECT * FROM users WHERE email = ?').get(email)),
    userById: (id) => userRow(stmt('SELECT * FROM users WHERE id = ?').get(id)),
    setUserName: (id, name) => { stmt('UPDATE users SET name = ? WHERE id = ?').run(name, id); },
    setUserPassword: (id, password) => { stmt('UPDATE users SET password = ? WHERE id = ?').run(password, id); },
    deleteUser(id) {
      stmt('DELETE FROM classes WHERE user_id = ?').run(id);
      stmt('DELETE FROM prefs WHERE user_id = ?').run(id);
      stmt('DELETE FROM link_codes WHERE user_id = ?').run(id);
      stmt('DELETE FROM sessions WHERE user_id = ?').run(id);
      stmt('DELETE FROM ledger WHERE owner = ?').run(`u:${id}`);
      stmt('DELETE FROM wallets WHERE owner = ?').run(`u:${id}`);
      stmt('DELETE FROM users WHERE id = ?').run(id);
    },
    createSession: (s) => { stmt('INSERT INTO sessions (id, token_hash, user_id, device, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(s.id, s.tokenHash, s.userId, s.device, s.createdAt, s.lastSeenAt, s.expiresAt); },
    sessionByHash: (hash) => sessionRow(stmt('SELECT * FROM sessions WHERE token_hash = ?').get(hash)),
    touchSession: (id, at) => { stmt('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(at, id); },
    listSessions: (userId) => stmt('SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC').all(userId).map(sessionRow),
    deleteSession: (id) => Number(stmt('DELETE FROM sessions WHERE id = ?').run(id).changes),
    deleteUserSessions: (userId, exceptId = '') => Number(stmt('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, exceptId).changes),
    deleteExpiredSessions: (now) => { stmt('DELETE FROM sessions WHERE expires_at <= ?').run(now); },
    wallet(owner) { const r = stmt('SELECT balance, day FROM wallets WHERE owner = ?').get(owner); return r ? { balance: Number(r.balance), day: r.day } : null; },
    saveWallet: (owner, balance, day, at) => { stmt('INSERT INTO wallets (owner, balance, day, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner) DO UPDATE SET balance = excluded.balance, day = excluded.day, updated_at = excluded.updated_at').run(owner, balance, day, at); },
    addLedger: (e) => { stmt('INSERT INTO ledger (id, owner, at, change, reason, balance) VALUES (?, ?, ?, ?, ?, ?)').run(e.id, e.owner, e.at, e.change, e.reason, e.balance); },
    ledger: (owner, limit) => stmt('SELECT * FROM ledger WHERE owner = ? ORDER BY seq DESC LIMIT ?').all(owner, limit).map(ledgerRow),
    pruneGuests(before) {
      stmt("DELETE FROM ledger WHERE owner IN (SELECT owner FROM wallets WHERE owner LIKE 'g:%' AND updated_at < ?)").run(before);
      stmt("DELETE FROM wallets WHERE owner LIKE 'g:%' AND updated_at < ?").run(before);
    },
    // ----- classes (every query is scoped by user_id) -----
    classMeta: (userId, id) => classRow(stmt('SELECT user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size FROM classes WHERE user_id = ? AND id = ?').get(userId, id), false),
    classFull: (userId, id) => classRow(stmt('SELECT * FROM classes WHERE user_id = ? AND id = ?').get(userId, id), true),
    listClasses: (userId, since) => stmt('SELECT user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size FROM classes WHERE user_id = ? AND changed_at >= ? ORDER BY changed_at ASC LIMIT 5000').all(userId, since).map((r) => classRow(r, false)),
    classTotals(userId) { const r = stmt('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM classes WHERE user_id = ? AND deleted_at IS NULL').get(userId); return { count: Number(r.n), bytes: Number(r.bytes) }; },
    putClass: (userId, c) => { stmt(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
      ON CONFLICT(user_id, id) DO UPDATE SET title = excluded.title, lesson_id = excluded.lesson_id, field = excluded.field, created_at = excluded.created_at, updated_at = excluded.updated_at,
      deleted_at = NULL, changed_at = excluded.changed_at, size = excluded.size, body = excluded.body`).run(userId, c.id, c.title, c.lessonId, c.field ?? null, c.createdAt, c.updatedAt, c.changedAt, c.size, c.body); },
    tombstoneClass: (userId, id, deletedAt, changedAt) => { stmt(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body) VALUES (?, ?, '', '', NULL, ?, ?, ?, ?, 0, NULL)
      ON CONFLICT(user_id, id) DO UPDATE SET updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, changed_at = excluded.changed_at, size = 0, body = NULL, title = ''`).run(userId, id, deletedAt, deletedAt, deletedAt, changedAt); },
    pruneTombstones: (before) => { stmt('DELETE FROM classes WHERE deleted_at IS NOT NULL AND changed_at < ?').run(before); },
    // ----- settings -----
    prefs(userId) { const r = stmt('SELECT body, updated_at FROM prefs WHERE user_id = ?').get(userId); return r ? { body: r.body, updatedAt: Number(r.updated_at) } : null; },
    savePrefs: (userId, body, updatedAt) => { stmt('INSERT INTO prefs (user_id, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at').run(userId, body, updatedAt); },
    // ----- one-time sign-in codes -----
    createLink: (l) => { stmt('INSERT INTO link_codes (code_hash, poll_hash, state, user_id, device, created_at, expires_at) VALUES (?, ?, ?, NULL, ?, ?, ?)').run(l.codeHash, l.pollHash, 'pending', l.device, l.createdAt, l.expiresAt); },
    linkByHash: (codeHash) => linkRow(stmt('SELECT * FROM link_codes WHERE code_hash = ?').get(codeHash)),
    setLinkState: (codeHash, state, userId) => Number(stmt("UPDATE link_codes SET state = ?, user_id = ? WHERE code_hash = ? AND state = 'pending'").run(state, userId ?? null, codeHash).changes),
    deleteLink: (codeHash) => Number(stmt('DELETE FROM link_codes WHERE code_hash = ?').run(codeHash).changes),
    deleteExpiredLinks: (now) => { stmt('DELETE FROM link_codes WHERE expires_at <= ?').run(now); },
    close: () => db.close(),
  };
}

function memoryStore() {
  const users = new Map(), sessions = new Map(), wallets = new Map(), ledger = [];
  const classes = new Map(), prefs = new Map(), links = new Map();
  const ck = (userId, id) => `${userId}\u0000${id}`;
  const meta = (c) => c && { id: c.id, title: c.title, lessonId: c.lessonId, field: c.field ?? null, createdAt: c.createdAt, updatedAt: c.updatedAt, deletedAt: c.deletedAt ?? null, changedAt: c.changedAt, size: c.size };
  const copy = (o) => o && { ...o };
  return {
    kind: 'memory', persistent: false, file: null,
    tx: (fn) => fn(),
    createUser(u) { for (const x of users.values()) if (x.email === u.email) throw new DuplicateEmail(); users.set(u.id, { ...u }); },
    userByEmail(email) { for (const x of users.values()) if (x.email === email) return copy(x); return undefined; },
    userById: (id) => copy(users.get(id)),
    setUserName(id, name) { const u = users.get(id); if (u) u.name = name; },
    setUserPassword(id, password) { const u = users.get(id); if (u) u.password = password; },
    deleteUser(id) {
      for (const [k, c] of classes) if (c.userId === id) classes.delete(k);
      prefs.delete(id);
      for (const [k, l] of links) if (l.userId === id) links.delete(k);
      for (const [k, s] of sessions) if (s.userId === id) sessions.delete(k);
      for (let i = ledger.length - 1; i >= 0; i--) if (ledger[i].owner === `u:${id}`) ledger.splice(i, 1);
      wallets.delete(`u:${id}`); users.delete(id);
    },
    createSession: (s) => { sessions.set(s.id, { ...s }); },
    sessionByHash(hash) { for (const s of sessions.values()) if (s.tokenHash === hash) return copy(s); return undefined; },
    touchSession(id, at) { const s = sessions.get(id); if (s) s.lastSeenAt = at; },
    listSessions: (userId) => [...sessions.values()].filter((s) => s.userId === userId).sort((a, b) => b.lastSeenAt - a.lastSeenAt).map(copy),
    deleteSession: (id) => Number(sessions.delete(id)),
    deleteUserSessions(userId, exceptId = '') { let n = 0; for (const [k, s] of sessions) if (s.userId === userId && k !== exceptId) { sessions.delete(k); n++; } return n; },
    deleteExpiredSessions(now) { for (const [k, s] of sessions) if (s.expiresAt <= now) sessions.delete(k); },
    wallet(owner) { const w = wallets.get(owner); return w ? { balance: w.balance, day: w.day } : null; },
    saveWallet: (owner, balance, day, at) => { wallets.set(owner, { balance, day, updatedAt: at }); },
    addLedger: (e) => { ledger.push({ ...e }); },
    ledger: (owner, limit) => ledger.filter((e) => e.owner === owner).slice(-limit).reverse().map(ledgerRow),
    pruneGuests(before) {
      for (const [k, w] of wallets) if (k.startsWith('g:') && w.updatedAt < before) {
        wallets.delete(k);
        for (let i = ledger.length - 1; i >= 0; i--) if (ledger[i].owner === k) ledger.splice(i, 1);
      }
    },
    classMeta: (userId, id) => meta(classes.get(ck(userId, id))),
    classFull(userId, id) { const c = classes.get(ck(userId, id)); return c && { ...meta(c), body: c.body ?? null }; },
    listClasses: (userId, since) => [...classes.values()].filter((c) => c.userId === userId && c.changedAt >= since).sort((a, b) => a.changedAt - b.changedAt).slice(0, 5000).map(meta),
    classTotals(userId) { let count = 0, bytes = 0; for (const c of classes.values()) if (c.userId === userId && c.deletedAt == null) { count++; bytes += c.size; } return { count, bytes }; },
    putClass: (userId, c) => { classes.set(ck(userId, c.id), { ...c, userId, deletedAt: null }); },
    tombstoneClass(userId, id, deletedAt, changedAt) {
      const old = classes.get(ck(userId, id));
      classes.set(ck(userId, id), { userId, id, title: '', lessonId: old?.lessonId ?? '', field: old?.field ?? null, createdAt: old?.createdAt ?? deletedAt, updatedAt: deletedAt, deletedAt, changedAt, size: 0, body: null });
    },
    pruneTombstones(before) { for (const [k, c] of classes) if (c.deletedAt != null && c.changedAt < before) classes.delete(k); },
    prefs: (userId) => (prefs.has(userId) ? { ...prefs.get(userId) } : null),
    savePrefs: (userId, body, updatedAt) => { prefs.set(userId, { body, updatedAt }); },
    createLink: (l) => { links.set(l.codeHash, { ...l, state: 'pending', userId: null }); },
    linkByHash: (codeHash) => copy(links.get(codeHash)),
    setLinkState(codeHash, state, userId) { const l = links.get(codeHash); if (!l || l.state !== 'pending') return 0; l.state = state; l.userId = userId ?? null; return 1; },
    deleteLink: (codeHash) => Number(links.delete(codeHash)),
    deleteExpiredLinks(now) { for (const [k, l] of links) if (l.expiresAt <= now) links.delete(k); },
    close() {},
  };
}

function tryFile(dir, persistent) {
  fs.mkdirSync(dir, { recursive: true });
  fs.accessSync(dir, fs.constants.W_OK);
  return sqliteStore(path.join(dir, 'sabi.db'), persistent);
}

/** Open the store. Options: dir (data directory), sqlite: false to force the in-memory store, onFallback(message). */
export function openStore({ dir = defaultDataDir(), sqlite: useSqlite = true, onFallback = (m) => console.warn(`[accounts] ${m}`) } = {}) {
  if (!sqlite || !useSqlite) {
    onFallback('node:sqlite is not available; accounts are kept in memory and are lost when the server stops.');
    return memoryStore();
  }
  // A serverless disk (Vercel) is wiped between instances even when /tmp is writable.
  const ephemeralHost = Boolean(process.env.VERCEL);
  try { return tryFile(dir, !ephemeralHost); } catch { /* fall through */ }
  const tmp = path.join(os.tmpdir(), 'sabi-data');
  try {
    const store = tryFile(tmp, false);
    onFallback(`The data folder is not writable; accounts are kept in ${store.file}, which may not last.`);
    return store;
  } catch {
    onFallback('No writable folder for the database; accounts are kept in memory and are lost when the server stops.');
    return memoryStore();
  }
}
