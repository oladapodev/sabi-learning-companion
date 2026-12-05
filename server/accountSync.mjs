// Classes and settings kept with the account, and "Sign in with your browser" for the desktop app.
// Routes live under /api/account (see accounts.mjs, which passes its helpers in). Client: src/lib/sync.ts, src/app/pages/Link.tsx.
// Every class and settings query is scoped to the signed-in user's id: no route can read or change another user's rows.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

const MB = 1024 * 1024;
export const SYNC_LIMITS = {
  /** Biggest class request we read (raw JSON). */
  classRequest: 8 * MB,
  /** Biggest class we keep, after compression. */
  classStored: 2 * MB,
  /** Most classes one account keeps (deleted ones are not counted). */
  classCount: 500,
  /** Most class bytes one account keeps, after compression. */
  accountBytes: 200 * MB,
  /** Biggest settings object (JSON). */
  prefsBytes: 8 * 1024,
  /** How long a browser sign-in code lives. */
  linkMs: 10 * 60_000,
  /** How long deleted-class markers are kept so other devices can drop their copy. */
  tombstoneMs: 180 * 86_400_000,
};

const RATE = {
  sync: { max: 3000, windowMs: 10 * 60_000 },
  linkStart: { max: 10, windowMs: 10 * 60_000 },
  linkClaim: { max: 400, windowMs: 10 * 60_000 },
  linkApprove: { max: 30, windowMs: 10 * 60_000 },
};

const LINK_COOKIE = 'sabi_link';
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const CODE = /^[A-Za-z0-9_-]{22}$/;
const POLL = /^[A-Za-z0-9_-]{43}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

export const SYNC_MSG = {
  tooMany: 'Too many requests. Wait a few minutes and try again.',
  noClass: 'That class is not in your account.',
  badClass: 'That class could not be read.',
  classTooBig: 'This class is too big to keep in your account. It stays on this device.',
  classCount: `Your account holds ${SYNC_LIMITS.classCount} classes, the most it can keep. Delete some old classes to keep new ones in your account.`,
  accountFull: 'Your account is full. Delete some old classes to keep new ones in your account.',
  badPrefs: 'Those settings could not be read.',
  badTime: 'The clock on this device looks wrong. Check the date and time.',
  linkExpired: 'This sign-in code has ended. Start again in the Sabi app.',
  linkUsed: 'This sign-in code was already used. Start again in the Sabi app.',
  tooManyLinks: 'Too many sign-in codes from this network. Wait 10 minutes and try again.',
};

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const token = (bytes) => randomBytes(bytes).toString('base64url');
const sameHash = (a, b) => {
  const x = Buffer.from(String(a), 'hex'), y = Buffer.from(String(b), 'hex');
  return x.length === 32 && y.length === 32 && timingSafeEqual(x, y);
};
const clip = (v, n) => [...String(v ?? '').replace(CONTROL, '')].slice(0, n).join('');
const isTime = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 8.64e15;

const limits = new Map();
function limited(key, rule, now) {
  if (limits.size > 20_000) for (const [k, v] of limits) if (v.until <= now) limits.delete(k);
  let s = limits.get(key);
  if (!s || s.until <= now) { s = { count: 0, until: now + rule.windowMs }; limits.set(key, s); }
  s.count++;
  return s.count > rule.max;
}
export const resetSyncLimits = () => limits.clear();

/** Where the person's normal browser should open the approve page. SABI_PUBLIC_URL wins; else this request's own origin. */
function siteOrigin(req, isHttps) {
  const pub = process.env.SABI_PUBLIC_URL;
  if (pub) { try { const u = new URL(pub); if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin; } catch { /* ignore */ } }
  const host = String(req.headers.host || '');
  const origin = req.headers.origin ? String(req.headers.origin) : '';
  if (origin) { try { const u = new URL(origin); if (u.host === host) return u.origin; } catch { /* ignore */ } }
  return `${isHttps(req) ? 'https' : 'http'}://${host || 'localhost'}`;
}

/** The class meta list a client sees. */
const publicMeta = (c) => ({ id: c.id, title: c.title, lessonId: c.lessonId, field: c.field, createdAt: c.createdAt, updatedAt: c.updatedAt, deletedAt: c.deletedAt, size: c.size });

/**
 * Answer the sync and link routes. Returns false when the route is not one of these.
 * h: helpers from accounts.mjs (HttpError, MSG, sendJson, readBody, requireUser, currentAuth, startSession, meFor, cookie, addCookie, parseCookies, clientIp, describeDevice, isHttps).
 */
export async function syncRoutes(req, res, sub, method, s, t, h) {
  const { HttpError, sendJson } = h;

  // ---------- classes ----------
  if (sub === '/classes' || sub.startsWith('/classes/')) {
    const { user } = h.requireUser(req, s, t);
    if (limited(`sync|${user.id}`, RATE.sync, t)) throw new HttpError(429, SYNC_MSG.tooMany);

    if (sub === '/classes') {
      if (method !== 'GET') throw new HttpError(405, h.MSG.method);
      const sinceRaw = Number(new URL(req.url || '/', 'http://x').searchParams.get('since') || 0);
      const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
      const list = s.listClasses(user.id, since).map(publicMeta);
      const totals = s.classTotals(user.id);
      return sendJson(res, 200, { classes: list, serverTime: t, count: totals.count, maxCount: SYNC_LIMITS.classCount }), true;
    }

    let id = '';
    try { id = decodeURIComponent(sub.slice('/classes/'.length)); } catch { id = ''; }
    if (!ID.test(id)) throw new HttpError(404, SYNC_MSG.noClass);

    if (method === 'GET') {
      const row = s.classFull(user.id, id);
      if (!row) throw new HttpError(404, SYNC_MSG.noClass);
      if (row.deletedAt != null || !row.body) return sendJson(res, 200, { class: null, updatedAt: row.updatedAt, deletedAt: row.deletedAt }), true;
      let session;
      try { session = JSON.parse(gunzipSync(row.body).toString('utf8')); } catch { throw new HttpError(500, h.MSG.server); }
      return sendJson(res, 200, { class: session, updatedAt: row.updatedAt, deletedAt: null }), true;
    }

    if (method === 'PUT') {
      const body = await h.readBody(req, SYNC_LIMITS.classRequest, SYNC_MSG.classTooBig);
      const c = body.session;
      if (!c || typeof c !== 'object' || Array.isArray(c) || c.id !== id || c.version !== 1 || !Array.isArray(c.events) || !isTime(c.createdAt)) throw new HttpError(400, SYNC_MSG.badClass);
      const updatedAt = c.updatedAt === undefined ? c.createdAt : c.updatedAt;
      if (!isTime(updatedAt)) throw new HttpError(400, SYNC_MSG.badClass);
      if (updatedAt > t + 86_400_000) throw new HttpError(400, SYNC_MSG.badTime);
      const packed = gzipSync(Buffer.from(JSON.stringify(c), 'utf8'));
      if (packed.length > SYNC_LIMITS.classStored) throw new HttpError(413, SYNC_MSG.classTooBig);
      const out = s.tx(() => {
        const old = s.classMeta(user.id, id);
        if (old && old.deletedAt != null && old.deletedAt >= updatedAt) return { applied: false, updatedAt: old.updatedAt, deletedAt: old.deletedAt };
        if (old && old.deletedAt == null && old.updatedAt >= updatedAt) return { applied: false, updatedAt: old.updatedAt, deletedAt: null };
        const totals = s.classTotals(user.id);
        const live = old && old.deletedAt == null;
        if (!live && totals.count >= SYNC_LIMITS.classCount) throw new HttpError(409, SYNC_MSG.classCount);
        if (totals.bytes - (live ? old.size : 0) + packed.length > SYNC_LIMITS.accountBytes) throw new HttpError(409, SYNC_MSG.accountFull);
        s.putClass(user.id, {
          id, title: clip(c.title, 200) || 'Untitled class', lessonId: clip(c.lessonId, 60), field: typeof c.field === 'string' ? clip(c.field, 40) : null,
          createdAt: c.createdAt, updatedAt, changedAt: t, size: packed.length, body: packed,
        });
        return { applied: true, updatedAt, deletedAt: null };
      });
      return sendJson(res, 200, out), true;
    }

    if (method === 'DELETE') {
      const body = await h.readBody(req);
      const deletedAt = body.deletedAt === undefined ? t : body.deletedAt;
      if (!isTime(deletedAt)) throw new HttpError(400, SYNC_MSG.badClass);
      if (deletedAt > t + 86_400_000) throw new HttpError(400, SYNC_MSG.badTime);
      const out = s.tx(() => {
        const old = s.classMeta(user.id, id);
        // A newer change on another device wins over this delete: never lose a class on doubt.
        if (old && old.deletedAt == null && old.updatedAt > deletedAt) return { deleted: false, updatedAt: old.updatedAt };
        if (old && old.deletedAt != null && old.deletedAt >= deletedAt) return { deleted: true, deletedAt: old.deletedAt };
        s.tombstoneClass(user.id, id, deletedAt, t);
        return { deleted: true, deletedAt };
      });
      return sendJson(res, 200, out), true;
    }
    throw new HttpError(405, h.MSG.method);
  }

  // ---------- settings ----------
  if (sub === '/prefs') {
    const { user } = h.requireUser(req, s, t);
    if (limited(`sync|${user.id}`, RATE.sync, t)) throw new HttpError(429, SYNC_MSG.tooMany);
    if (method === 'GET') {
      const p = s.prefs(user.id);
      let prefs = null;
      try { prefs = p ? JSON.parse(p.body) : null; } catch { prefs = null; }
      return sendJson(res, 200, { prefs, updatedAt: p ? p.updatedAt : 0 }), true;
    }
    if (method === 'PUT') {
      const body = await h.readBody(req, SYNC_LIMITS.prefsBytes * 2);
      const { prefs, updatedAt } = body;
      if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs) || !isTime(updatedAt)) throw new HttpError(400, SYNC_MSG.badPrefs);
      if (updatedAt > t + 86_400_000) throw new HttpError(400, SYNC_MSG.badTime);
      const json = JSON.stringify(prefs);
      if (json.length > SYNC_LIMITS.prefsBytes) throw new HttpError(413, h.MSG.tooLarge);
      const out = s.tx(() => {
        const old = s.prefs(user.id);
        if (old && old.updatedAt >= updatedAt) { let p = null; try { p = JSON.parse(old.body); } catch { p = null; } return { applied: false, prefs: p, updatedAt: old.updatedAt }; }
        s.savePrefs(user.id, json, updatedAt);
        return { applied: true, prefs, updatedAt };
      });
      return sendJson(res, 200, out), true;
    }
    throw new HttpError(405, h.MSG.method);
  }

  // ---------- sign in with your browser ----------
  if (sub.startsWith('/link/')) {
    if (method !== 'POST') throw new HttpError(405, h.MSG.method);
    const ip = h.clientIp(req);
    const action = sub.slice('/link/'.length);

    if (action === 'start') {
      await h.readBody(req);
      if (limited(`link-start|${ip}`, RATE.linkStart, t)) throw new HttpError(429, SYNC_MSG.tooManyLinks);
      const code = token(16), poll = token(32);
      const expiresAt = t + SYNC_LIMITS.linkMs;
      s.createLink({ codeHash: sha256(code), pollHash: sha256(poll), device: h.describeDevice(req.headers['user-agent']), createdAt: t, expiresAt });
      // The poll secret goes only to the device that started, so someone who sees the link cannot take the sign-in.
      h.addCookie(res, `${LINK_COOKIE}=${poll}; HttpOnly; SameSite=Strict; Path=/api/account/link; Max-Age=${SYNC_LIMITS.linkMs / 1000}${h.isHttps(req) ? '; Secure' : ''}`);
      return sendJson(res, 200, { code, url: `${siteOrigin(req, h.isHttps)}/#/link/${code}`, expiresAt }), true;
    }

    const body = await h.readBody(req);
    const code = typeof body.code === 'string' && CODE.test(body.code) ? body.code : '';
    const codeHash = code ? sha256(code) : '';
    const found = code ? s.linkByHash(codeHash) : null;
    const row = found && sameHash(found.codeHash, codeHash) ? found : null;
    const live = row && row.expiresAt > t;

    if (action === 'claim') {
      if (limited(`link-claim|${ip}`, RATE.linkClaim, t)) throw new HttpError(429, SYNC_MSG.tooMany);
      const poll = h.parseCookies(req)[LINK_COOKIE];
      const mine = live && typeof poll === 'string' && POLL.test(poll) && sameHash(row.pollHash, sha256(poll));
      if (!mine) return sendJson(res, 200, { state: 'expired' }), true;
      if (row.state === 'pending') return sendJson(res, 200, { state: 'pending', expiresAt: row.expiresAt }), true;
      // One use: the code is burned whatever the answer.
      s.deleteLink(row.codeHash);
      h.addCookie(res, `${LINK_COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/account/link; Max-Age=0${h.isHttps(req) ? '; Secure' : ''}`);
      if (row.state === 'refused') return sendJson(res, 200, { state: 'refused' }), true;
      const user = row.state === 'approved' && row.userId ? s.userById(row.userId) : null;
      if (!user) return sendJson(res, 200, { state: 'expired' }), true;
      const old = h.currentAuth(req, s, t);
      if (old) s.deleteSession(old.session.id);
      h.startSession(req, res, s, user.id, t);
      return sendJson(res, 200, { state: 'approved', ...h.meFor(s, user, `u:${user.id}`, false, t) }), true;
    }

    if (action === 'info' || action === 'approve' || action === 'refuse') {
      const { user } = h.requireUser(req, s, t);
      if (action !== 'info' && limited(`link-approve|${user.id}`, RATE.linkApprove, t)) throw new HttpError(429, SYNC_MSG.tooMany);
      if (!live) throw new HttpError(410, SYNC_MSG.linkExpired);
      if (action === 'info') return sendJson(res, 200, { state: row.state, device: row.device, expiresAt: row.expiresAt }), true;
      if (row.state !== 'pending') throw new HttpError(409, SYNC_MSG.linkUsed);
      if (!s.setLinkState(row.codeHash, action === 'approve' ? 'approved' : 'refused', action === 'approve' ? user.id : null)) throw new HttpError(409, SYNC_MSG.linkUsed);
      return sendJson(res, 200, { state: action === 'approve' ? 'approved' : 'refused', device: row.device }), true;
    }
    throw new HttpError(404, h.MSG.notFound);
  }

  return false;
}

/** Hourly cleanup, called from accounts.mjs maintain(). */
export function syncMaintenance(s, t) {
  s.deleteExpiredLinks(t);
  s.pruneTombstones(t - SYNC_LIMITS.tombstoneMs);
}
