// Storage for accounts, login sessions and credits (docs/architecture/ACCOUNTS_AND_SYNC.md).
// Three stores answer the same methods:
//   - sqlite: the built-in node:sqlite, one file (data/sabi.db). Falls back to a temporary file (read-only disk)
//     and then to memory (node:sqlite missing). Either fallback reports persistent: false.
//   - memory: plain maps, for when node:sqlite is missing.
//   - remote: Cloudflare D1 through the Worker on the public address (server/remoteStore.mjs).
// Every method may be awaited. A read-then-write unit is ONE method, and each method is atomic on its own:
// the SQL stores run the statements in OPS below as one batch (sqlite: one real transaction, run synchronously, so no
// other request can step in; D1: one env.DB.batch(), which is a transaction). The memory store does the same work
// in plain JavaScript without any await. The sqlite and the remote store run the very same SQL from OPS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { sqlite = null; }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// On Vercel only /tmp can be written, and it does not last: fine for a guest's daily credits, not for accounts
// (see accountsOpen in accounts.mjs; the remote store is what makes accounts last there).
export const defaultDataDir = () => path.resolve(process.env.SABI_DATA_DIR || (process.env.VERCEL ? '/tmp/sabi/data' : path.join(root, 'data')));

// Versioned migrations, the single source for both SQL stores. Only ever append.
// sqlite: PRAGMA user_version holds the number applied. remote: the meta table holds it (key 'schema').
// The remote store splits each entry on ";" at the end of a line, so no statement may hold such a semicolon inside.
export const MIGRATIONS = [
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
  // 3: confirming an email address and resetting a password. Accounts made before this count as confirmed.
  // mail_sends counts mails per address (by a hash of the address, never the address) for the rate limit.
  `ALTER TABLE users ADD COLUMN verified_at INTEGER;
   UPDATE users SET verified_at = created_at WHERE verified_at IS NULL;
   CREATE TABLE IF NOT EXISTS mail_codes (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     code_hash TEXT NOT NULL,
     tries INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     PRIMARY KEY (user_id, kind)
   );
   CREATE TABLE IF NOT EXISTS mail_sends (
     email_hash TEXT PRIMARY KEY,
     window_at INTEGER NOT NULL,
     count INTEGER NOT NULL,
     last_at INTEGER NOT NULL
   );`,
];

/** One migration as single statements (for D1, which takes one statement per entry). */
export const migrationStatements = (sql) => sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);

const num = (v) => (v === null || v === undefined ? null : Number(v));
const userRow = (r) => r && { id: r.id, email: r.email, name: r.name, password: r.password, createdAt: Number(r.created_at), verifiedAt: num(r.verified_at) };
const sessionRow = (r) => r && { id: r.id, tokenHash: r.token_hash, userId: r.user_id, device: r.device, createdAt: Number(r.created_at), lastSeenAt: Number(r.last_seen_at), expiresAt: Number(r.expires_at) };
const ledgerRow = (r) => ({ id: r.id, at: Number(r.at), change: Number(r.change), reason: r.reason, balance: Number(r.balance) });
const toBuffer = (b) => (b ? Buffer.from(b) : null);
const classRow = (r, withBody) => r && {
  id: r.id, title: r.title, lessonId: r.lesson_id, field: r.field ?? null, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  deletedAt: num(r.deleted_at), changedAt: Number(r.changed_at), size: Number(r.size), ...(withBody ? { body: toBuffer(r.body) } : {}),
};
const linkRow = (r) => r && { codeHash: r.code_hash, pollHash: r.poll_hash, state: r.state, userId: r.user_id ?? null, device: r.device, createdAt: Number(r.created_at), expiresAt: Number(r.expires_at) };

class DuplicateEmail extends Error { constructor() { super('duplicate email'); this.code = 'EXISTS'; } }

const HOUR = 3_600_000;
const META_COLS = 'user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size';

// ---------- the SQL, shared by the sqlite and the remote store ----------
// Each op gives { batch: [{ sql, params }], map(results) }. results[i] = { rows, changes } for batch[i].
// A batch of more than one statement runs as one transaction. Parameters are numbered (?1, ?2) where a value is
// used twice; D1 allows at most 100 per statement and these use at most 12.
const q = (sql, params = []) => ({ sql, params });
const one = (results, i = 0) => results[i].rows[0];
const single = (sql, params, map) => ({ batch: [q(sql, params)], map: (r) => map(r[0]) });

/**
 * The daily reset, as two statements: a ledger line for the change, then the wallet itself. Only when the day is new.
 * With onlyUnverifiedUser (a user id), only while that user has not confirmed the address.
 */
function refreshStmts(owner, allowance, day, t, ledgerId, onlyUnverifiedUser) {
  const unverified = (n) => (onlyUnverifiedUser ? ` AND EXISTS (SELECT 1 FROM users WHERE id = ?${n} AND verified_at IS NULL)` : '');
  const extra = onlyUnverifiedUser ? [onlyUnverifiedUser] : [];
  return [
    q(`INSERT INTO ledger (id, owner, at, change, reason, balance)
       SELECT ?1, ?2, ?3, ?4 - COALESCE((SELECT balance FROM wallets WHERE owner = ?2), 0), 'Daily classes', ?4
       WHERE COALESCE((SELECT day FROM wallets WHERE owner = ?2), '') != ?5
         AND ?4 - COALESCE((SELECT balance FROM wallets WHERE owner = ?2), 0) != 0${unverified(6)}`, [ledgerId, owner, t, allowance, day, ...extra]),
    q(`INSERT INTO wallets (owner, balance, day, updated_at) SELECT ?1, ?2, ?3, ?4 WHERE 1${unverified(5)}
       ON CONFLICT(owner) DO UPDATE SET balance = excluded.balance, day = excluded.day, updated_at = excluded.updated_at
       WHERE wallets.day != excluded.day`, [owner, allowance, day, t, ...extra]),
  ];
}

/** Confirming an address: top the wallet up to the account allowance once, with a ledger line, then mark the user. */
function confirmStmts(userId, owner, t, day, allowance, ids) {
  return [
    ...refreshStmts(owner, allowance.guest, day, t, ids.refresh, userId),
    q(`INSERT INTO ledger (id, owner, at, change, reason, balance)
       SELECT ?1, ?2, ?3, ?4 - balance, 'Email confirmed', ?4 FROM wallets
       WHERE owner = ?2 AND balance < ?4 AND EXISTS (SELECT 1 FROM users WHERE id = ?5 AND verified_at IS NULL)`, [ids.confirm, owner, t, allowance.account, userId]),
    q(`UPDATE wallets SET balance = ?1, updated_at = ?2
       WHERE owner = ?3 AND balance < ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?4 AND verified_at IS NULL)`, [allowance.account, t, owner, userId]),
    q('UPDATE users SET verified_at = ?1 WHERE id = ?2 AND verified_at IS NULL RETURNING verified_at', [t, userId]),
    q('SELECT balance FROM wallets WHERE owner = ?1', [owner]),
  ];
}
const confirmResult = (results) => ({ confirmed: results.at(-2).rows.length > 0, balance: Number(results.at(-1).rows[0]?.balance ?? 0) });

const AUTH_SQL = `SELECT s.id AS s_id, s.token_hash, s.user_id, s.device, s.created_at AS s_created_at, s.last_seen_at, s.expires_at,
  u.id AS u_id, u.email, u.name, u.password, u.created_at AS u_created_at, u.verified_at
  FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1`;

export const OPS = {
  createUser: (u) => single('INSERT INTO users (id, email, name, password, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(email) DO NOTHING',
    [u.id, u.email, u.name, u.password, u.createdAt, u.verifiedAt ?? null], (r) => { if (!r.changes) throw new DuplicateEmail(); }),
  userByEmail: (email) => single('SELECT * FROM users WHERE email = ?1', [email], (r) => userRow(r.rows[0])),
  userById: (id) => single('SELECT * FROM users WHERE id = ?1', [id], (r) => userRow(r.rows[0])),
  setUserName: (id, name) => single('UPDATE users SET name = ?1 WHERE id = ?2', [name, id], () => undefined),
  /** New password; every other session of the user is signed out. Returns how many. */
  changePassword: (id, password, keepSessionId) => ({
    batch: [q('UPDATE users SET password = ?1 WHERE id = ?2', [password, id]), q('DELETE FROM sessions WHERE user_id = ?1 AND id != ?2', [id, keepSessionId])],
    map: (r) => Number(r[1].changes),
  }),
  deleteUser: (id) => ({
    batch: [
      q('DELETE FROM classes WHERE user_id = ?1', [id]),
      q('DELETE FROM prefs WHERE user_id = ?1', [id]),
      q('DELETE FROM link_codes WHERE user_id = ?1', [id]),
      q('DELETE FROM mail_codes WHERE user_id = ?1', [id]),
      q('DELETE FROM sessions WHERE user_id = ?1', [id]),
      q('DELETE FROM ledger WHERE owner = ?1', [`u:${id}`]),
      q('DELETE FROM wallets WHERE owner = ?1', [`u:${id}`]),
      q('DELETE FROM users WHERE id = ?1', [id]),
    ],
    map: () => undefined,
  }),
  createSession: (s) => single('INSERT INTO sessions (id, token_hash, user_id, device, created_at, last_seen_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    [s.id, s.tokenHash, s.userId, s.device, s.createdAt, s.lastSeenAt, s.expiresAt], () => undefined),
  /** The session for a token hash and its user, in one read. */
  authBySession: (hash) => single(AUTH_SQL, [hash], (r) => {
    const x = r.rows[0];
    if (!x) return null;
    const session = sessionRow({ ...x, id: x.s_id, created_at: x.s_created_at });
    const user = x.u_id ? userRow({ ...x, id: x.u_id, created_at: x.u_created_at }) : null;
    return { session, user };
  }),
  sessionByHash: (hash) => single('SELECT * FROM sessions WHERE token_hash = ?1', [hash], (r) => sessionRow(r.rows[0])),
  touchSession: (id, at) => single('UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2', [at, id], () => undefined),
  listSessions: (userId) => single('SELECT * FROM sessions WHERE user_id = ?1 ORDER BY last_seen_at DESC', [userId], (r) => r.rows.map(sessionRow)),
  deleteSession: (id) => single('DELETE FROM sessions WHERE id = ?1', [id], (r) => Number(r.changes)),
  deleteUserSessions: (userId, exceptId = '') => single('DELETE FROM sessions WHERE user_id = ?1 AND id != ?2', [userId, exceptId], (r) => Number(r.changes)),
  wallet: (owner) => single('SELECT balance, day FROM wallets WHERE owner = ?1', [owner], (r) => (r.rows[0] ? { balance: Number(r.rows[0].balance), day: r.rows[0].day } : null)),
  /** The daily reset (when the day is new) and the balance after it. */
  refreshWallet: (owner, allowance, day, t, ledgerId) => ({
    batch: [...refreshStmts(owner, allowance, day, t, ledgerId), q('SELECT balance FROM wallets WHERE owner = ?1', [owner])],
    map: (r) => Number(one(r, 2).balance),
  }),
  /** The daily reset, then one credit spent if there is one. Never below zero: the condition is in the UPDATE itself. */
  spendCredit: (owner, allowance, day, t, ids, reason) => ({
    batch: [
      ...refreshStmts(owner, allowance, day, t, ids.refresh),
      q('INSERT INTO ledger (id, owner, at, change, reason, balance) SELECT ?1, owner, ?2, -1, ?3, balance - 1 FROM wallets WHERE owner = ?4 AND balance > 0', [ids.spend, t, reason, owner]),
      q('UPDATE wallets SET balance = balance - 1, updated_at = ?1 WHERE owner = ?2 AND balance > 0 RETURNING balance', [t, owner]),
    ],
    map: (r) => (r[3].rows[0] ? { spent: true, balance: Number(r[3].rows[0].balance) } : { spent: false, balance: 0 }),
  }),
  /**
   * A thank-you for saying yes to reports: the daily reset at the plain allowance, then `amount` more classes, once
   * per wallet owner ever (the ledger line is the memory), and never above `cap`. → { given, balance }.
   */
  thankYou: (owner, amount, allowance, cap, day, t, ids) => ({
    batch: [
      ...refreshStmts(owner, allowance, day, t, ids.refresh),
      q(`INSERT INTO ledger (id, owner, at, change, reason, balance)
         SELECT ?1, owner, ?2, ?3, 'Thank you for the reports', balance + ?3 FROM wallets
         WHERE owner = ?4 AND balance + ?3 <= ?5 AND NOT EXISTS (SELECT 1 FROM ledger WHERE owner = ?4 AND reason = 'Thank you for the reports')`, [ids.thanks, t, amount, owner, cap]),
      q('UPDATE wallets SET balance = balance + ?1, updated_at = ?2 WHERE owner = ?3 AND EXISTS (SELECT 1 FROM ledger WHERE id = ?4)', [amount, t, owner, ids.thanks]),
      q('SELECT balance FROM wallets WHERE owner = ?1', [owner]),
    ],
    map: (r) => ({ given: r[3].changes > 0, balance: Number(r[4].rows[0]?.balance ?? 0) }),
  }),
  ledger: (owner, limit) => single('SELECT * FROM ledger WHERE owner = ?1 ORDER BY seq DESC LIMIT ?2', [owner, limit], (r) => r.rows.map(ledgerRow)),
  // ----- classes (every query is scoped by user_id) -----
  classMeta: (userId, id) => single(`SELECT ${META_COLS} FROM classes WHERE user_id = ?1 AND id = ?2`, [userId, id], (r) => classRow(r.rows[0], false)),
  classFull: (userId, id) => single('SELECT * FROM classes WHERE user_id = ?1 AND id = ?2', [userId, id], (r) => classRow(r.rows[0], true)),
  listClasses: (userId, since) => single(`SELECT ${META_COLS} FROM classes WHERE user_id = ?1 AND changed_at >= ?2 ORDER BY changed_at ASC LIMIT 5000`, [userId, since], (r) => r.rows.map((x) => classRow(x, false))),
  classTotals: (userId) => single('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM classes WHERE user_id = ?1 AND deleted_at IS NULL', [userId], (r) => ({ count: Number(r.rows[0].n), bytes: Number(r.rows[0].bytes) })),
  /** Store a class as it is (tests and tools). Routes use putClassIfNewer. */
  putClass: (userId, c) => single(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, ?10)
      ON CONFLICT(user_id, id) DO UPDATE SET title = excluded.title, lesson_id = excluded.lesson_id, field = excluded.field, created_at = excluded.created_at, updated_at = excluded.updated_at,
      deleted_at = NULL, changed_at = excluded.changed_at, size = excluded.size, body = excluded.body`,
    [userId, c.id, c.title, c.lessonId, c.field ?? null, c.createdAt, c.updatedAt, c.changedAt, c.size, c.body], () => undefined),
  /**
   * Keep a class only when it is newer than what is there (live or deleted), and only within the caps.
   * One conditional INSERT; the two reads before it run in the same transaction and only explain a refusal.
   * → { applied, updatedAt, deletedAt } or { refused: 'count' | 'bytes' }.
   */
  putClassIfNewer: (userId, c, caps) => ({
    batch: [
      q('SELECT updated_at, deleted_at, size FROM classes WHERE user_id = ?1 AND id = ?2', [userId, c.id]),
      q('SELECT COUNT(*) AS n FROM classes WHERE user_id = ?1 AND deleted_at IS NULL', [userId]),
      q(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, ?10
         WHERE NOT EXISTS (SELECT 1 FROM classes WHERE user_id = ?1 AND id = ?2 AND ((deleted_at IS NOT NULL AND deleted_at >= ?7) OR (deleted_at IS NULL AND updated_at >= ?7)))
           AND (EXISTS (SELECT 1 FROM classes WHERE user_id = ?1 AND id = ?2 AND deleted_at IS NULL)
                OR (SELECT COUNT(*) FROM classes WHERE user_id = ?1 AND deleted_at IS NULL) < ?11)
           AND (SELECT COALESCE(SUM(size), 0) FROM classes WHERE user_id = ?1 AND deleted_at IS NULL AND id != ?2) + ?9 <= ?12
         ON CONFLICT(user_id, id) DO UPDATE SET title = excluded.title, lesson_id = excluded.lesson_id, field = excluded.field, created_at = excluded.created_at,
           updated_at = excluded.updated_at, deleted_at = NULL, changed_at = excluded.changed_at, size = excluded.size, body = excluded.body
         RETURNING updated_at`,
      [userId, c.id, c.title, c.lessonId, c.field ?? null, c.createdAt, c.updatedAt, c.changedAt, c.size, c.body, caps.classCount, caps.accountBytes]),
    ],
    map: (r) => {
      if (r[2].rows.length) return { applied: true, updatedAt: c.updatedAt, deletedAt: null };
      const old = r[0].rows[0];
      const live = old && old.deleted_at == null;
      if (old && !live && Number(old.deleted_at) >= c.updatedAt) return { applied: false, updatedAt: Number(old.updated_at), deletedAt: Number(old.deleted_at) };
      if (live && Number(old.updated_at) >= c.updatedAt) return { applied: false, updatedAt: Number(old.updated_at), deletedAt: null };
      if (!live && Number(r[1].rows[0].n) >= caps.classCount) return { refused: 'count' };
      return { refused: 'bytes' };
    },
  }),
  /** Store a delete marker as it is (tests and tools). Routes use tombstoneIfNewer. */
  tombstoneClass: (userId, id, deletedAt, changedAt) => single(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body) VALUES (?1, ?2, '', '', NULL, ?3, ?3, ?3, ?4, 0, NULL)
      ON CONFLICT(user_id, id) DO UPDATE SET updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, changed_at = excluded.changed_at, size = 0, body = NULL, title = ''`,
    [userId, id, deletedAt, changedAt], () => undefined),
  /** Delete a class unless a newer change exists (a newer change elsewhere wins: never lose a class on doubt). */
  tombstoneIfNewer: (userId, id, deletedAt, changedAt) => ({
    batch: [
      q('SELECT updated_at, deleted_at FROM classes WHERE user_id = ?1 AND id = ?2', [userId, id]),
      q(`INSERT INTO classes (user_id, id, title, lesson_id, field, created_at, updated_at, deleted_at, changed_at, size, body)
         SELECT ?1, ?2, '', '', NULL, ?3, ?3, ?3, ?4, 0, NULL
         WHERE NOT EXISTS (SELECT 1 FROM classes WHERE user_id = ?1 AND id = ?2 AND ((deleted_at IS NULL AND updated_at > ?3) OR (deleted_at IS NOT NULL AND deleted_at >= ?3)))
         ON CONFLICT(user_id, id) DO UPDATE SET updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, changed_at = excluded.changed_at, size = 0, body = NULL, title = ''
         RETURNING deleted_at`, [userId, id, deletedAt, changedAt]),
    ],
    map: (r) => {
      if (r[1].rows.length) return { deleted: true, deletedAt };
      const old = r[0].rows[0];
      if (old.deleted_at == null) return { deleted: false, updatedAt: Number(old.updated_at) };
      return { deleted: true, deletedAt: Number(old.deleted_at) };
    },
  }),
  // ----- settings -----
  prefs: (userId) => single('SELECT body, updated_at FROM prefs WHERE user_id = ?1', [userId], (r) => (r.rows[0] ? { body: r.rows[0].body, updatedAt: Number(r.rows[0].updated_at) } : null)),
  savePrefs: (userId, body, updatedAt) => single('INSERT INTO prefs (user_id, body, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at', [userId, body, updatedAt], () => undefined),
  /** Save settings when newer. → { applied: true } or { applied: false, body, updatedAt } (what is kept). */
  savePrefsIfNewer: (userId, body, updatedAt) => ({
    batch: [
      q('SELECT body, updated_at FROM prefs WHERE user_id = ?1', [userId]),
      q(`INSERT INTO prefs (user_id, body, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(user_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE prefs.updated_at < excluded.updated_at
         RETURNING updated_at`, [userId, body, updatedAt]),
    ],
    map: (r) => (r[1].rows.length ? { applied: true } : { applied: false, body: r[0].rows[0].body, updatedAt: Number(r[0].rows[0].updated_at) }),
  }),
  // ----- one-time sign-in codes -----
  createLink: (l) => single("INSERT INTO link_codes (code_hash, poll_hash, state, user_id, device, created_at, expires_at) VALUES (?1, ?2, 'pending', NULL, ?3, ?4, ?5)",
    [l.codeHash, l.pollHash, l.device, l.createdAt, l.expiresAt], () => undefined),
  linkByHash: (codeHash) => single('SELECT * FROM link_codes WHERE code_hash = ?1', [codeHash], (r) => linkRow(r.rows[0])),
  /** pending → approved/refused, only once (the condition is in the UPDATE). */
  setLinkState: (codeHash, state, userId) => single("UPDATE link_codes SET state = ?1, user_id = ?2 WHERE code_hash = ?3 AND state = 'pending'", [state, userId ?? null, codeHash], (r) => Number(r.changes)),
  /** Burn an answered code and get it back, once: of two claims at the same time, only one gets the row. */
  consumeLink: (codeHash) => single("DELETE FROM link_codes WHERE code_hash = ?1 AND state != 'pending' RETURNING *", [codeHash], (r) => linkRow(r.rows[0]) || null),
  deleteLink: (codeHash) => single('DELETE FROM link_codes WHERE code_hash = ?1', [codeHash], (r) => Number(r.changes)),
  // ----- mail codes -----
  /**
   * Count one mail to an address, if the limits allow: at most one a minute and rule.perHour an hour.
   * → { ok, waitMs } where waitMs is how long until the next mail may go.
   */
  allowMail: (emailHash, t, rule) => ({
    batch: [
      q('SELECT window_at, count, last_at FROM mail_sends WHERE email_hash = ?1', [emailHash]),
      q(`INSERT INTO mail_sends (email_hash, window_at, count, last_at) VALUES (?1, ?2, 1, ?2)
         ON CONFLICT(email_hash) DO UPDATE SET
           count = CASE WHEN mail_sends.window_at <= ?2 - ?3 THEN 1 ELSE mail_sends.count + 1 END,
           window_at = CASE WHEN mail_sends.window_at <= ?2 - ?3 THEN ?2 ELSE mail_sends.window_at END,
           last_at = ?2
         WHERE mail_sends.last_at <= ?2 - ?4 AND (mail_sends.window_at <= ?2 - ?3 OR mail_sends.count < ?5)
         RETURNING count, window_at, last_at`, [emailHash, t, HOUR, rule.minuteMs, rule.perHour]),
    ],
    map: (r) => mailWait(r[1].rows[0] || r[0].rows[0], Boolean(r[1].rows[0]), t, rule),
  }),
  /** A new code replaces the old one of the same kind. */
  saveMailCode: (m) => single(`INSERT INTO mail_codes (user_id, kind, code_hash, tries, created_at, expires_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)
      ON CONFLICT(user_id, kind) DO UPDATE SET code_hash = excluded.code_hash, tries = 0, created_at = excluded.created_at, expires_at = excluded.expires_at`,
    [m.userId, m.kind, m.codeHash, m.createdAt, m.expiresAt], () => undefined),
  /**
   * Use a code. Right, alive and under the try limit → the code is deleted and the answer is true.
   * Anything else → one more wrong try is counted, and a code with too many tries, or past its time, is deleted.
   */
  useMailCode: (userId, kind, codeHash, t, maxTries) => ({
    batch: [
      q('DELETE FROM mail_codes WHERE user_id = ?1 AND kind = ?2 AND code_hash = ?3 AND expires_at > ?4 AND tries < ?5 RETURNING user_id', [userId, kind, codeHash, t, maxTries]),
      q('UPDATE mail_codes SET tries = tries + 1 WHERE user_id = ?1 AND kind = ?2', [userId, kind]),
      q('DELETE FROM mail_codes WHERE user_id = ?1 AND kind = ?2 AND (tries >= ?3 OR expires_at <= ?4)', [userId, kind, maxTries, t]),
    ],
    map: (r) => r[0].rows.length > 0,
  }),
  /** Mark the address confirmed and top the wallet up to the account allowance once. → { confirmed, balance }. */
  confirmEmail: (userId, t, day, allowance, ids) => ({ batch: confirmStmts(userId, `u:${userId}`, t, day, allowance, ids), map: confirmResult }),
  /** New password after a mailed code: every session ends, one new session starts, the address counts as confirmed. */
  resetPassword: (userId, password, session, t, day, allowance, ids) => ({
    batch: [
      q('UPDATE users SET password = ?1 WHERE id = ?2', [password, userId]),
      q('DELETE FROM sessions WHERE user_id = ?1', [userId]),
      OPS.createSession(session).batch[0],
      ...confirmStmts(userId, `u:${userId}`, t, day, allowance, ids),
    ],
    map: confirmResult,
  }),
  // ----- cleanup, about once an hour -----
  prune: ({ now, guestsBefore, tombstonesBefore }) => ({
    batch: [
      q('DELETE FROM sessions WHERE expires_at <= ?1', [now]),
      q("DELETE FROM ledger WHERE owner IN (SELECT owner FROM wallets WHERE owner LIKE 'g:%' AND updated_at < ?1)", [guestsBefore]),
      q("DELETE FROM wallets WHERE owner LIKE 'g:%' AND updated_at < ?1", [guestsBefore]),
      q('DELETE FROM link_codes WHERE expires_at <= ?1', [now]),
      q('DELETE FROM classes WHERE deleted_at IS NOT NULL AND changed_at < ?1', [tombstonesBefore]),
      q('DELETE FROM mail_codes WHERE expires_at <= ?1', [now]),
      q('DELETE FROM mail_sends WHERE last_at <= ?1', [now - HOUR]),
    ],
    map: () => undefined,
  }),
};

/** How long until the next mail may go, from a mail_sends row. */
function mailWait(row, ok, t, rule) {
  if (!row) return { ok, waitMs: 0 };
  const windowAt = Number(row.window_at), count = Number(row.count), lastAt = Number(row.last_at);
  const minute = Math.max(lastAt + rule.minuteMs - t, 0);
  const hour = windowAt > t - HOUR && count >= rule.perHour ? windowAt + HOUR - t : 0;
  return { ok, waitMs: Math.max(minute, hour) };
}

const thenDo = (v, f) => (v && typeof v.then === 'function' ? v.then(f) : f(v));

/** A store whose every method is an op from OPS, run by exec(batch) → results (or a promise of them). */
export function sqlMethods(exec) {
  const out = {};
  for (const [name, make] of Object.entries(OPS)) {
    out[name] = (...args) => { const op = make(...args); return thenDo(exec(op.batch), op.map); };
  }
  return out;
}

const RETURNS_ROWS = /^\s*(SELECT|WITH)\b|\bRETURNING\b/i;

function sqliteStore(file, persistent) {
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA synchronous = NORMAL;');
  const version = Number(db.prepare('PRAGMA user_version').get().user_version);
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  const cache = new Map();
  const stmt = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  const runOne = ({ sql, params }) => {
    const s = stmt(sql);
    if (RETURNS_ROWS.test(sql)) { const rows = s.all(...params); return { rows, changes: rows.length }; }
    return { rows: [], changes: Number(s.run(...params).changes) };
  };
  // Synchronous from BEGIN to COMMIT: nothing else in this process can run in between.
  const exec = (batch) => {
    if (batch.length === 1) return [runOne(batch[0])];
    db.exec('BEGIN IMMEDIATE');
    try { const out = batch.map(runOne); db.exec('COMMIT'); return out; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return { kind: 'sqlite', persistent, file, limits: {}, ...sqlMethods(exec), close: () => db.close() };
}

function memoryStore() {
  const users = new Map(), sessions = new Map(), wallets = new Map(), ledger = [];
  const classes = new Map(), prefs = new Map(), links = new Map(), codes = new Map(), sends = new Map();
  const ck = (a, b) => `${a}\u0000${b}`;
  const meta = (c) => c && { id: c.id, title: c.title, lessonId: c.lessonId, field: c.field ?? null, createdAt: c.createdAt, updatedAt: c.updatedAt, deletedAt: c.deletedAt ?? null, changedAt: c.changedAt, size: c.size };
  const copy = (o) => o && { ...o };
  const totals = (userId, except) => { let count = 0, bytes = 0; for (const c of classes.values()) if (c.userId === userId && c.deletedAt == null && c.id !== except) { count++; bytes += c.size; } return { count, bytes }; };
  const refresh = (owner, allowance, day, t, ledgerId) => {
    const w = wallets.get(owner);
    if (w && w.day === day) return w.balance;
    const change = allowance - (w ? w.balance : 0);
    if (change) ledger.push({ id: ledgerId, owner, at: t, change, reason: 'Daily classes', balance: allowance });
    wallets.set(owner, { balance: allowance, day, updatedAt: t });
    return allowance;
  };
  const confirm = (userId, t, day, allowance, ids) => {
    const owner = `u:${userId}`;
    const u = users.get(userId);
    const unverified = u && u.verifiedAt == null;
    if (unverified) {
      refresh(owner, allowance.guest, day, t, ids.refresh);
      const w = wallets.get(owner);
      if (w && w.balance < allowance.account) {
        ledger.push({ id: ids.confirm, owner, at: t, change: allowance.account - w.balance, reason: 'Email confirmed', balance: allowance.account });
        w.balance = allowance.account; w.updatedAt = t;
      }
      u.verifiedAt = t;
    }
    return { confirmed: Boolean(unverified), balance: wallets.get(owner)?.balance ?? 0 };
  };
  const store = {
    kind: 'memory', persistent: false, file: null, limits: {},
    createUser(u) { for (const x of users.values()) if (x.email === u.email) throw new DuplicateEmail(); users.set(u.id, { ...u, verifiedAt: u.verifiedAt ?? null }); },
    userByEmail(email) { for (const x of users.values()) if (x.email === email) return copy(x); return undefined; },
    userById: (id) => copy(users.get(id)),
    setUserName(id, name) { const u = users.get(id); if (u) u.name = name; },
    changePassword(id, password, keepSessionId) { const u = users.get(id); if (u) u.password = password; return store.deleteUserSessions(id, keepSessionId); },
    deleteUser(id) {
      for (const [k, c] of classes) if (c.userId === id) classes.delete(k);
      prefs.delete(id);
      for (const [k, l] of links) if (l.userId === id) links.delete(k);
      for (const [k, m] of codes) if (m.userId === id) codes.delete(k);
      for (const [k, s] of sessions) if (s.userId === id) sessions.delete(k);
      for (let i = ledger.length - 1; i >= 0; i--) if (ledger[i].owner === `u:${id}`) ledger.splice(i, 1);
      wallets.delete(`u:${id}`); users.delete(id);
    },
    createSession: (s) => { sessions.set(s.id, { ...s }); },
    authBySession(hash) {
      for (const s of sessions.values()) if (s.tokenHash === hash) return { session: copy(s), user: copy(users.get(s.userId)) || null };
      return null;
    },
    sessionByHash(hash) { for (const s of sessions.values()) if (s.tokenHash === hash) return copy(s); return undefined; },
    touchSession(id, at) { const s = sessions.get(id); if (s) s.lastSeenAt = at; },
    listSessions: (userId) => [...sessions.values()].filter((s) => s.userId === userId).sort((a, b) => b.lastSeenAt - a.lastSeenAt).map(copy),
    deleteSession: (id) => Number(sessions.delete(id)),
    deleteUserSessions(userId, exceptId = '') { let n = 0; for (const [k, s] of sessions) if (s.userId === userId && k !== exceptId) { sessions.delete(k); n++; } return n; },
    wallet(owner) { const w = wallets.get(owner); return w ? { balance: w.balance, day: w.day } : null; },
    refreshWallet: (owner, allowance, day, t, ledgerId) => refresh(owner, allowance, day, t, ledgerId),
    spendCredit(owner, allowance, day, t, ids, reason) {
      const balance = refresh(owner, allowance, day, t, ids.refresh);
      if (balance <= 0) return { spent: false, balance: 0 };
      const w = wallets.get(owner); w.balance = balance - 1; w.updatedAt = t;
      ledger.push({ id: ids.spend, owner, at: t, change: -1, reason, balance: balance - 1 });
      return { spent: true, balance: balance - 1 };
    },
    thankYou(owner, amount, allowance, cap, day, t, ids) {
      const balance = refresh(owner, allowance, day, t, ids.refresh);
      const w = wallets.get(owner);
      if (balance + amount > cap || ledger.some((e) => e.owner === owner && e.reason === 'Thank you for the reports')) return { given: false, balance };
      w.balance = balance + amount; w.updatedAt = t;
      ledger.push({ id: ids.thanks, owner, at: t, change: amount, reason: 'Thank you for the reports', balance: w.balance });
      return { given: true, balance: w.balance };
    },
    ledger: (owner, limit) => ledger.filter((e) => e.owner === owner).slice(-limit).reverse().map(ledgerRow),
    classMeta: (userId, id) => meta(classes.get(ck(userId, id))),
    classFull(userId, id) { const c = classes.get(ck(userId, id)); return c && { ...meta(c), body: c.body ?? null }; },
    listClasses: (userId, since) => [...classes.values()].filter((c) => c.userId === userId && c.changedAt >= since).sort((a, b) => a.changedAt - b.changedAt).slice(0, 5000).map(meta),
    classTotals: (userId) => totals(userId),
    putClass: (userId, c) => { classes.set(ck(userId, c.id), { ...c, userId, deletedAt: null }); },
    putClassIfNewer(userId, c, caps) {
      const old = classes.get(ck(userId, c.id));
      const live = old && old.deletedAt == null;
      if (old && !live && old.deletedAt >= c.updatedAt) return { applied: false, updatedAt: old.updatedAt, deletedAt: old.deletedAt };
      if (live && old.updatedAt >= c.updatedAt) return { applied: false, updatedAt: old.updatedAt, deletedAt: null };
      if (!live && totals(userId).count >= caps.classCount) return { refused: 'count' };
      if (totals(userId, c.id).bytes + c.size > caps.accountBytes) return { refused: 'bytes' };
      store.putClass(userId, c);
      return { applied: true, updatedAt: c.updatedAt, deletedAt: null };
    },
    tombstoneClass(userId, id, deletedAt, changedAt) {
      const old = classes.get(ck(userId, id));
      classes.set(ck(userId, id), { userId, id, title: '', lessonId: old?.lessonId ?? '', field: old?.field ?? null, createdAt: old?.createdAt ?? deletedAt, updatedAt: deletedAt, deletedAt, changedAt, size: 0, body: null });
    },
    tombstoneIfNewer(userId, id, deletedAt, changedAt) {
      const old = classes.get(ck(userId, id));
      if (old && old.deletedAt == null && old.updatedAt > deletedAt) return { deleted: false, updatedAt: old.updatedAt };
      if (old && old.deletedAt != null && old.deletedAt >= deletedAt) return { deleted: true, deletedAt: old.deletedAt };
      store.tombstoneClass(userId, id, deletedAt, changedAt);
      return { deleted: true, deletedAt };
    },
    prefs: (userId) => (prefs.has(userId) ? { ...prefs.get(userId) } : null),
    savePrefs: (userId, body, updatedAt) => { prefs.set(userId, { body, updatedAt }); },
    savePrefsIfNewer(userId, body, updatedAt) {
      const old = prefs.get(userId);
      if (old && old.updatedAt >= updatedAt) return { applied: false, body: old.body, updatedAt: old.updatedAt };
      prefs.set(userId, { body, updatedAt });
      return { applied: true };
    },
    createLink: (l) => { links.set(l.codeHash, { ...l, state: 'pending', userId: null }); },
    linkByHash: (codeHash) => copy(links.get(codeHash)),
    setLinkState(codeHash, state, userId) { const l = links.get(codeHash); if (!l || l.state !== 'pending') return 0; l.state = state; l.userId = userId ?? null; return 1; },
    consumeLink(codeHash) { const l = links.get(codeHash); if (!l || l.state === 'pending') return null; links.delete(codeHash); return copy(l); },
    deleteLink: (codeHash) => Number(links.delete(codeHash)),
    allowMail(emailHash, t, rule) {
      const s = sends.get(emailHash);
      const fresh = !s || s.windowAt <= t - HOUR;
      const ok = !s || (s.lastAt <= t - rule.minuteMs && (fresh || s.count < rule.perHour));
      if (ok) sends.set(emailHash, fresh ? { windowAt: t, count: 1, lastAt: t } : { windowAt: s.windowAt, count: s.count + 1, lastAt: t });
      const row = sends.get(emailHash);
      return mailWait({ window_at: row.windowAt, count: row.count, last_at: row.lastAt }, ok, t, rule);
    },
    saveMailCode: (m) => { codes.set(ck(m.userId, m.kind), { ...m, tries: 0 }); },
    useMailCode(userId, kind, codeHash, t, maxTries) {
      const k = ck(userId, kind), m = codes.get(k);
      if (!m) return false;
      if (m.codeHash === codeHash && m.expiresAt > t && m.tries < maxTries) { codes.delete(k); return true; }
      m.tries++;
      if (m.tries >= maxTries || m.expiresAt <= t) codes.delete(k);
      return false;
    },
    confirmEmail: (userId, t, day, allowance, ids) => confirm(userId, t, day, allowance, ids),
    resetPassword(userId, password, session, t, day, allowance, ids) {
      const u = users.get(userId); if (u) u.password = password;
      for (const [k, s] of sessions) if (s.userId === userId) sessions.delete(k);
      store.createSession(session);
      return confirm(userId, t, day, allowance, ids);
    },
    prune({ now, guestsBefore, tombstonesBefore }) {
      for (const [k, s] of sessions) if (s.expiresAt <= now) sessions.delete(k);
      for (const [k, w] of wallets) if (k.startsWith('g:') && w.updatedAt < guestsBefore) {
        wallets.delete(k);
        for (let i = ledger.length - 1; i >= 0; i--) if (ledger[i].owner === k) ledger.splice(i, 1);
      }
      for (const [k, l] of links) if (l.expiresAt <= now) links.delete(k);
      for (const [k, c] of classes) if (c.deletedAt != null && c.changedAt < tombstonesBefore) classes.delete(k);
      for (const [k, m] of codes) if (m.expiresAt <= now) codes.delete(k);
      for (const [k, s] of sends) if (s.lastAt <= now - HOUR) sends.delete(k);
    },
    close() {},
  };
  return store;
}

function tryFile(dir, persistent) {
  fs.mkdirSync(dir, { recursive: true });
  fs.accessSync(dir, fs.constants.W_OK);
  return sqliteStore(path.join(dir, 'sabi.db'), persistent);
}

/** Open the local store. Options: dir (data directory), sqlite: false to force the in-memory store, onFallback(message). */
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
