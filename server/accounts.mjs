// Accounts, login sessions and credits (docs/design/OVERHAUL_PLAN.md, section 8). Client: src/lib/account.ts.
// Wired in server/index.mjs: accountRoutes() answers /api/account/*, chargeForClass() runs before a new class streams.
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { openStore } from './store.mjs';
import { syncRoutes, syncMaintenance, resetSyncLimits } from './accountSync.mjs';

const scrypt = promisify(scryptCb);

// Classes a day. The product rule is 5 without an account and 20 with one; the env values are for local testing only.
const daily = (name, fallback) => { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 && n <= 1000 ? n : fallback; };
export const GUEST_DAILY = daily('SABI_GUEST_CLASSES', 5);
export const ACCOUNT_DAILY = daily('SABI_ACCOUNT_CLASSES', 20);
const DAY = 86_400_000;
const SESSION_MS = 30 * DAY;
const SESSION_COOKIE = 'sabi_sid';
const GUEST_COOKIE = 'sabi_gid';
const BODY_LIMIT = 4096;
const TOUCH_MS = 60_000;
const LOGIN_FAILS = { max: 8, windowMs: 15 * 60_000 };
const SIGNUPS = { max: 10, windowMs: 60 * 60_000 };
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

let clock = () => Date.now();
let store = null;
const getStore = () => (store ||= openStore());

/** Test hooks: inject a store and a clock, clear the in-memory rate limits. */
export const __test = {
  useStore(s) { store = s; lastMaintenance = 0; },
  setClock(fn) { clock = fn || (() => Date.now()); },
  resetLimits() { loginFailures.clear(); signupAttempts.clear(); resetSyncLimits(); },
};

// ---------- plain-English messages ----------
/** Accounts need storage that lasts. A hosted deployment without it (Vercel's /tmp) keeps them closed, so nobody
 * makes an account that disappears. SABI_ACCOUNTS=on|off decides; without it, closed on Vercel and open elsewhere. */
export const accountsOpen = () => (process.env.SABI_ACCOUNTS ? process.env.SABI_ACCOUNTS !== 'off' : !process.env.VERCEL);

const MSG = {
  closed: 'Accounts are not open on this website yet. You can use Sabi without one.',
  badLogin: 'Email or password is not correct.',
  emailTaken: 'That email already has an account. Sign in instead.',
  badEmail: 'Please enter a valid email address.',
  noName: 'Please enter your name.',
  longName: 'Your name must be 60 characters or fewer.',
  shortPassword: 'Your password must be at least 8 characters.',
  longPassword: 'Your password must be 200 characters or fewer.',
  wrongCurrent: 'Your current password is not correct.',
  wrongPassword: 'That password is not correct.',
  signIn: 'Please sign in first.',
  tooManyLogins: 'Too many wrong attempts. Wait 15 minutes and try again.',
  tooManySignups: 'Too many new accounts from this network. Try again in an hour.',
  refused: 'This request was refused for safety. Reload the page and try again.',
  tooLarge: 'That request is too large.',
  unreadable: 'That request could not be read. Reload the page and try again.',
  notFound: 'That account page does not exist.',
  noSession: 'That sign-in was not found. It may already be signed out.',
  method: 'That action is not allowed here.',
  server: 'Something went wrong on our side. Try again.',
  outGuest: 'You have used all your classes for today. Create a free account to get 20 classes a day, or come back after midnight UTC.',
  outUser: 'You have used all your classes for today. You get 20 new classes after midnight UTC.',
};

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// ---------- small helpers ----------
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const token = (bytes) => randomBytes(bytes).toString('base64url');
const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
const nextReset = (t) => (Math.floor(t / DAY) + 1) * DAY;
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const k = part.slice(0, i).trim(); if (!(k in out)) out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

const isHttps = (req) => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https'
  || process.env.NODE_ENV === 'production' || Boolean(req.socket?.encrypted);

function cookie(req, name, value, maxAgeSec) {
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`;
}

function addCookie(res, c) {
  const prev = res.getHeader?.('set-cookie');
  res.setHeader('set-cookie', prev ? [].concat(prev, c) : [c]);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

const clientIp = (req) => String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();

/** "Chrome on Windows" style description of a user agent. */
export function describeDevice(ua) {
  const s = String(ua || '').slice(0, 512);
  const browser = /Electron\//.test(s) ? 'Sabi app' : /Edg(e|A|iOS)?\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser\//.test(s) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(s) ? 'Firefox' : /Chrome\/|CriOS\//.test(s) ? 'Chrome' : /Safari\//.test(s) && /Version\//.test(s) ? 'Safari'
    : /^curl\//.test(s) ? 'curl' : /^node|undici/i.test(s) ? 'Node.js' : '';
  const os = /Windows/.test(s) ? 'Windows' : /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android'
    : /CrOS/.test(s) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  if (browser && os) return `${browser} on ${os}`;
  return browser || (os ? `Browser on ${os}` : 'Unknown device');
}

// ---------- rate limits (per server instance, in memory) ----------
const loginFailures = new Map();
const signupAttempts = new Map();
function limitState(map, key, windowMs) {
  const t = clock();
  if (map.size > 5000) for (const [k, v] of map) if (v.until <= t) map.delete(k);
  let s = map.get(key);
  if (!s || s.until <= t) { s = { count: 0, until: t + windowMs }; map.set(key, s); }
  return s;
}
const isLimited = (map, key, { max, windowMs }) => limitState(map, key, windowMs).count >= max;
const hit = (map, key, { windowMs }) => { limitState(map, key, windowMs).count++; };

// ---------- passwords ----------
async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, key] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(String(password), Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
let dummyHash = null;
const getDummyHash = () => (dummyHash ||= hashPassword(token(16)));

// ---------- input ----------
function cleanEmail(v) {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : '';
  const at = email.lastIndexOf('@');
  if (email.length > 254 || at < 1 || at > 64 || !/^[^\s@"<>()[\],;:\\]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)) throw new HttpError(400, MSG.badEmail);
  return email;
}
function cleanName(v) {
  const name = (typeof v === 'string' ? v : '').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (!name) throw new HttpError(400, MSG.noName);
  if ([...name].length > 60) throw new HttpError(400, MSG.longName);
  return name;
}
function checkNewPassword(v) {
  if (typeof v !== 'string' || v.length < 8) throw new HttpError(400, MSG.shortPassword);
  if (v.length > 200) throw new HttpError(400, MSG.longPassword);
  return v;
}
const clipTopic = (topic) => {
  const t = String(topic || '').replace(CONTROL, '').replace(/\s+/g, ' ').trim() || 'Untitled';
  return [...t].length > 60 ? `${[...t].slice(0, 59).join('')}…` : t;
};

async function readBody(req, limit = BODY_LIMIT, tooLarge = MSG.tooLarge) {
  const BODY_LIMIT = limit;
  if (Number(req.headers['content-length'] || 0) > BODY_LIMIT) throw new HttpError(413, tooLarge);
  let data;
  if (req.body !== undefined && req.body !== null && !(typeof req.body === 'string' && req.body === '')) {
    const raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body);
    if (raw.length > BODY_LIMIT) throw new HttpError(413, tooLarge);
    data = raw;
  } else {
    data = '';
    for await (const chunk of req) { data += chunk; if (data.length > BODY_LIMIT) throw new HttpError(413, tooLarge); }
  }
  let body;
  try { body = JSON.parse(data || '{}'); } catch { throw new HttpError(400, MSG.unreadable); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, MSG.unreadable);
  return body;
}

/** Non-GET requests must be JSON (a plain HTML form cannot send that) and, when the browser says where it came from, from this site. */
function checkCsrf(req) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(403, MSG.refused);
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let host = '';
    try { host = new URL(String(origin)).host; } catch { host = ''; }
    if (!host || host !== String(req.headers.host || '')) throw new HttpError(403, MSG.refused);
  }
}

// ---------- sessions and identity ----------
let lastMaintenance = 0;
function maintain(s, t) {
  if (t - lastMaintenance < 3_600_000) return;
  lastMaintenance = t;
  s.deleteExpiredSessions(t);
  s.pruneGuests(t - 3 * DAY);
  syncMaintenance(s, t);
}

/** The signed-in user for this request, or null. */
function currentAuth(req, s, t) {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const session = s.sessionByHash(sha256(raw));
  if (!session) return null;
  if (session.expiresAt <= t) { s.deleteSession(session.id); return null; }
  const user = s.userById(session.userId);
  if (!user) return null;
  if (t - session.lastSeenAt >= TOUCH_MS) { s.touchSession(session.id, t); session.lastSeenAt = t; }
  return { session, user };
}

function guestId(req, res, create) {
  const raw = parseCookies(req)[GUEST_COOKIE];
  if (raw && /^[A-Za-z0-9_-]{22}$/.test(raw)) return raw;
  if (!create) return null;
  const id = token(16);
  addCookie(res, cookie(req, GUEST_COOKIE, id, 365 * 86400));
  return id;
}

function identify(req, res, s, t) {
  const auth = currentAuth(req, s, t);
  if (auth) return { auth, owner: `u:${auth.user.id}`, guest: false };
  return { auth: null, owner: `g:${guestId(req, res, true)}`, guest: true };
}

function startSession(req, res, s, userId, t) {
  const raw = token(32);
  const session = { id: token(12), tokenHash: sha256(raw), userId, device: describeDevice(req.headers['user-agent']), createdAt: t, lastSeenAt: t, expiresAt: t + SESSION_MS };
  s.createSession(session);
  addCookie(res, cookie(req, SESSION_COOKIE, raw, SESSION_MS / 1000));
  return session;
}
const clearSessionCookie = (req, res) => addCookie(res, cookie(req, SESSION_COOKIE, '', 0));
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt });

// ---------- credits ----------
/** Applies the daily reset lazily and returns the balance. Call inside a transaction. */
function refreshWallet(s, owner, guest, t) {
  const allowance = guest ? GUEST_DAILY : ACCOUNT_DAILY;
  const day = utcDay(t);
  const w = s.wallet(owner);
  if (w && w.day === day) return w.balance;
  const balance = Math.max(allowance, 0);
  const change = balance - (w ? w.balance : 0);
  s.saveWallet(owner, balance, day, t);
  if (change) s.addLedger({ id: randomUUID(), owner, at: t, change, reason: 'Daily classes', balance });
  return balance;
}
function creditsFor(s, owner, guest, t) {
  const balance = s.tx(() => refreshWallet(s, owner, guest, t));
  return { balance, dailyAllowance: guest ? GUEST_DAILY : ACCOUNT_DAILY, resetsAt: nextReset(t), guest };
}
function meFor(s, user, owner, guest, t) {
  return { user: user ? publicUser(user) : null, credits: creditsFor(s, owner, guest, t), persistent: s.persistent };
}

/** Check and spend one credit for a new class. Writes the refusal itself and returns { ok: false } when the learner is out of credits. */
export async function chargeForClass(req, res, info = {}) {
  if (info.followUp) return { ok: true };
  let refused;
  try {
    const s = getStore(); const t = clock();
    maintain(s, t);
    const { owner, guest } = identify(req, res, s, t);
    const spent = s.tx(() => {
      const balance = refreshWallet(s, owner, guest, t);
      if (balance <= 0) return false;
      s.saveWallet(owner, balance - 1, utcDay(t), t);
      s.addLedger({ id: randomUUID(), owner, at: t, change: -1, reason: `New class: ${clipTopic(info.topic)}`, balance: balance - 1 });
      return true;
    });
    if (spent) return { ok: true };
    refused = { error: guest ? MSG.outGuest : MSG.outUser, credits: { balance: 0, dailyAllowance: guest ? GUEST_DAILY : ACCOUNT_DAILY, resetsAt: nextReset(t), guest } };
  } catch (e) {
    // Never block teaching because the credit store failed.
    console.error('[accounts] credit check failed, allowing the class:', e?.message || e);
    return { ok: true };
  }
  sendJson(res, 402, refused);
  return { ok: false };
}

// ---------- routes ----------
function requireUser(req, s, t) {
  const auth = currentAuth(req, s, t);
  if (!auth) throw new HttpError(401, MSG.signIn);
  return auth;
}

/** Wrong passwords for an already signed-in user count toward the same limit as sign-in failures. */
async function checkOwnPassword(req, user, password, message) {
  const key = `${clientIp(req)}|${user.email}`;
  if (isLimited(loginFailures, key, LOGIN_FAILS)) throw new HttpError(429, MSG.tooManyLogins);
  if (typeof password !== 'string' || password.length > 200 || !(await verifyPassword(password, user.password))) {
    hit(loginFailures, key, LOGIN_FAILS);
    throw new HttpError(401, message);
  }
}

async function handle(req, res, sub) {
  const method = req.method || 'GET';
  const s = getStore();
  const t = clock();
  maintain(s, t);
  if (method !== 'GET' && method !== 'HEAD') checkCsrf(req);
  const route = `${method} ${sub}`;

  if (route === 'GET /me') {
    const { auth, owner, guest } = identify(req, res, s, t);
    return sendJson(res, 200, meFor(s, auth?.user, owner, guest, t));
  }

  if (!accountsOpen() && (route === 'POST /signup' || route === 'POST /login' || sub.startsWith('/link/'))) throw new HttpError(503, MSG.closed);

  if (route === 'POST /signup') {
    const ip = clientIp(req);
    if (isLimited(signupAttempts, ip, SIGNUPS)) throw new HttpError(429, MSG.tooManySignups);
    hit(signupAttempts, ip, SIGNUPS);
    const body = await readBody(req);
    const name = cleanName(body.name);
    const email = cleanEmail(body.email);
    const password = checkNewPassword(body.password);
    if (s.userByEmail(email)) throw new HttpError(409, MSG.emailTaken);
    const user = { id: randomUUID(), email, name, password: await hashPassword(password), createdAt: clock() };
    try { s.createUser(user); } catch (e) { if (e.code === 'EXISTS') throw new HttpError(409, MSG.emailTaken); throw e; }
    const old = currentAuth(req, s, t);
    if (old) s.deleteSession(old.session.id);
    startSession(req, res, s, user.id, clock());
    return sendJson(res, 201, meFor(s, user, `u:${user.id}`, false, clock()));
  }

  if (route === 'POST /login') {
    const body = await readBody(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
    const key = `${clientIp(req)}|${email}`;
    if (isLimited(loginFailures, key, LOGIN_FAILS)) throw new HttpError(429, MSG.tooManyLogins);
    const password = typeof body.password === 'string' && body.password.length <= 200 ? body.password : '';
    const user = email ? s.userByEmail(email) : undefined;
    const ok = await verifyPassword(password, user ? user.password : await getDummyHash());
    if (!user || !ok || !password) { hit(loginFailures, key, LOGIN_FAILS); throw new HttpError(401, MSG.badLogin); }
    loginFailures.delete(key);
    const old = currentAuth(req, s, t);
    if (old) s.deleteSession(old.session.id);
    startSession(req, res, s, user.id, clock());
    return sendJson(res, 200, meFor(s, user, `u:${user.id}`, false, clock()));
  }

  if (route === 'POST /logout') {
    await readBody(req);
    const auth = currentAuth(req, s, t);
    if (auth) s.deleteSession(auth.session.id);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { signedOut: true });
  }

  if (route === 'POST /profile') {
    const { user } = requireUser(req, s, t);
    const name = cleanName((await readBody(req)).name);
    s.setUserName(user.id, name);
    return sendJson(res, 200, { user: publicUser({ ...user, name }) });
  }

  if (route === 'POST /password') {
    const { user, session } = requireUser(req, s, t);
    const body = await readBody(req);
    await checkOwnPassword(req, user, body.current, MSG.wrongCurrent);
    const next = checkNewPassword(body.next);
    s.setUserPassword(user.id, await hashPassword(next));
    const signedOutOthers = s.deleteUserSessions(user.id, session.id);
    return sendJson(res, 200, { signedOutOthers });
  }

  if (route === 'GET /sessions') {
    const { user, session } = requireUser(req, s, t);
    const sessions = s.listSessions(user.id).filter((x) => x.expiresAt > t)
      .map((x) => ({ id: x.id, current: x.id === session.id, device: x.device, createdAt: x.createdAt, lastSeenAt: x.lastSeenAt }));
    return sendJson(res, 200, { sessions });
  }

  if (route === 'POST /sessions/revoke-others') {
    const { user, session } = requireUser(req, s, t);
    await readBody(req);
    return sendJson(res, 200, { signedOut: s.deleteUserSessions(user.id, session.id) });
  }

  const one = /^\/sessions\/([A-Za-z0-9_-]{1,64})$/.exec(sub);
  if (one && method === 'DELETE') {
    const { user, session } = requireUser(req, s, t);
    await readBody(req);
    const target = s.listSessions(user.id).find((x) => x.id === one[1]);
    if (!target) throw new HttpError(404, MSG.noSession);
    s.deleteSession(target.id);
    if (target.id === session.id) clearSessionCookie(req, res);
    return sendJson(res, 200, { signedOut: 1, current: target.id === session.id });
  }

  if (route === 'GET /credits') {
    const { auth, owner, guest } = identify(req, res, s, t);
    const credits = creditsFor(s, owner, guest, t);
    return sendJson(res, 200, { credits, ledger: s.ledger(owner, 50), signedIn: Boolean(auth) });
  }

  if (route === 'DELETE ') {
    const { user } = requireUser(req, s, t);
    const body = await readBody(req);
    await checkOwnPassword(req, user, body.password, MSG.wrongPassword);
    s.tx(() => s.deleteUser(user.id));
    clearSessionCookie(req, res);
    return sendJson(res, 200, { deleted: true });
  }

  if (await syncRoutes(req, res, sub, method, s, t, SYNC_HELPERS)) return;

  const known = ['/me', '/signup', '/login', '/logout', '/profile', '/password', '/sessions', '/sessions/revoke-others', '/credits', ''];
  if (known.includes(sub) || one) throw new HttpError(405, MSG.method);
  throw new HttpError(404, MSG.notFound);
}

const SYNC_HELPERS = { HttpError, MSG, sendJson, readBody, requireUser, currentAuth, startSession, meFor, addCookie, parseCookies, clientIp, describeDevice, isHttps };

/** Handle /api/account/* requests. Returns true when the request was answered here. */
export async function accountRoutes(req, res, url) {
  const p = url.pathname;
  if (p !== '/api/account' && !p.startsWith('/api/account/')) return false;
  const sub = p.slice('/api/account'.length).replace(/\/+$/, '');
  try {
    await handle(req, res, sub);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) { console.error('[accounts]', e?.message || e); res.sabiError = e; } // reported as $error by the server's status watch
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? MSG.server : e.message });
    else if (!res.writableEnded) res.end();
  }
  return true;
}
