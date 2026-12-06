// Accounts, login sessions and credits (docs/design/OVERHAUL_PLAN.md, section 8). Client: src/lib/account.ts.
// Wired in server/index.mjs: accountRoutes() answers /api/account/*, chargeForClass() runs before a new class streams.
// Every store call is awaited; each read-then-write unit is one atomic store method (see server/store.mjs).
import { createHash, randomBytes, randomInt, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { openStore } from './store.mjs';
import { openRemoteStore, cloudConfig } from './remoteStore.mjs';
import { mailReady, sendMail, codeMail, maskEmail } from './mail.mjs';
import { syncRoutes, resetSyncLimits, SYNC_LIMITS } from './accountSync.mjs';

const scrypt = promisify(scryptCb);

// Classes a day. The product rule is 5 without an account and 20 with one; the env values are for local testing only.
const daily = (name, fallback) => { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 && n <= 1000 ? n : fallback; };
export const GUEST_DAILY = daily('SABI_GUEST_CLASSES', 5);
export const ACCOUNT_DAILY = daily('SABI_ACCOUNT_CLASSES', 20);
/** Extra classes a day for someone who said yes to usage and error reports. SABI_REPORTS_CLASSES=0 is not possible; set 1 to make it small. */
export const REPORTS_BONUS = daily('SABI_REPORTS_CLASSES', 5);
const DAY = 86_400_000;
const SESSION_MS = 30 * DAY;
const SESSION_COOKIE = 'sabi_sid';
const GUEST_COOKIE = 'sabi_gid';
// Set when the person says yes to reports (POST /reports), cleared on a no. It only ever adds a few classes a day,
// and saying yes is free, so nothing is gained by forging it.
const REPORTS_COOKIE = 'sabi_reports';
const BODY_LIMIT = 4096;
// "Last seen" is written at most once in 10 minutes per session, so most requests do not write at all.
const TOUCH_MS = 10 * 60_000;
const LOGIN_FAILS = { max: 8, windowMs: 15 * 60_000 };
const SIGNUPS = { max: 10, windowMs: 60 * 60_000 };
// Mailed codes: 6 digits, 15 minutes, 5 wrong tries. Per address: one mail a minute, 5 an hour (kept in the store, so
// every server instance sees the same count). Per network: CODE_SENDS mails asked for, CODE_TRIES wrong codes.
const CODE_MS = 15 * 60_000;
const CODE_TRIES = 5;
const MAIL_RULE = { minuteMs: 60_000, perHour: 5 };
const CODE_SENDS = { max: 10, windowMs: 60 * 60_000 };
const CODE_FAILS = { max: 20, windowMs: 15 * 60_000 };
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

let clock = () => Date.now();
let store = null;
/** The D1 store when SABI_CLOUD_URL and SABI_CLOUD_KEY are set; else the local file (or memory). */
const getStore = () => {
  if (store) return store;
  const cfg = cloudConfig();
  store = cfg ? openRemoteStore(cfg) : openStore();
  return store;
};

// Work that must not hold up the answer (cleanup, mail). Tests wait for it with __test.settle().
const pending = new Set();
function background(label, fn) {
  const p = Promise.resolve().then(fn).catch((e) => console.warn(`[accounts] ${label} failed: ${e?.message || e}`)).finally(() => pending.delete(p));
  pending.add(p);
  // On Vercel an instance may be frozen once the answer is sent. Its request context can be told to wait for this
  // work (the same door @vercel/functions' waitUntil uses), so a confirmation mail is not lost.
  try { globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(p); } catch { /* not on Vercel */ }
}

/** Test hooks: inject a store and a clock, clear the in-memory rate limits, wait for background work. */
export const __test = {
  useStore(s) { store = s; lastMaintenance = 0; },
  setClock(fn) { clock = fn || (() => Date.now()); },
  resetLimits() { loginFailures.clear(); signupAttempts.clear(); codeSends.clear(); codeFails.clear(); resetSyncLimits(); },
  async settle() { while (pending.size) await Promise.allSettled([...pending]); },
};

// ---------- plain-English messages ----------
/** Accounts need storage that lasts. A hosted deployment without it (Vercel's /tmp) keeps them closed, so nobody
 * makes an account that disappears. SABI_ACCOUNTS=on|off decides; without it, closed on Vercel and open elsewhere. */
export const accountsOpen = () => (process.env.SABI_ACCOUNTS ? process.env.SABI_ACCOUNTS !== 'off' : !process.env.VERCEL || Boolean(cloudConfig()));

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
  outUnconfirmed: 'You have used all your classes for today. Confirm your email address to get 20 classes a day, or come back after midnight UTC.',
  storeDown: 'Accounts are not working right now. Try again in a few minutes.',
  noMail: 'This website cannot send email yet.',
  noMailReset: 'This website cannot send email yet, so a password cannot be reset here.',
  mailFailed: 'The email could not be sent. Try again in a few minutes.',
  mailWait: 'A code was sent a moment ago. Wait a minute before you ask for another one.',
  mailHour: 'Too many codes were sent to this address. Wait an hour and try again.',
  tooManyCodes: 'Too many codes from this network. Wait an hour and try again.',
  tooManyTries: 'Too many wrong codes. Wait 15 minutes and try again.',
  badCode: 'That code is not right, or it has ended. Ask for a new code.',
  confirmed: 'Your email address is already confirmed.',
};

class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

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
const codeSends = new Map();
const codeFails = new Map();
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
/** Cleanup about once an hour per server instance, in the background: never makes a request wait. */
function maintain(s, t) {
  if (t - lastMaintenance < 3_600_000) return;
  lastMaintenance = t;
  background('cleanup', () => s.prune({ now: t, guestsBefore: t - 3 * DAY, tombstonesBefore: t - SYNC_LIMITS.tombstoneMs }));
}

/** The signed-in user for this request, or null. One read; a write only when the session ended or was not seen for 10 minutes. */
async function currentAuth(req, s, t) {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const found = await s.authBySession(sha256(raw));
  if (!found) return null;
  const { session, user } = found;
  if (session.expiresAt <= t) { await s.deleteSession(session.id); return null; }
  if (!user) return null;
  if (t - session.lastSeenAt >= TOUCH_MS) { await s.touchSession(session.id, t); session.lastSeenAt = t; }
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

/** An account gets the account allowance once its address is confirmed; until then the guest allowance. */
const allowanceFor = (user, bonus = 0) => (user && user.verifiedAt != null ? ACCOUNT_DAILY : GUEST_DAILY) + bonus;
const ALLOWANCE = (bonus = 0) => ({ guest: GUEST_DAILY + bonus, account: ACCOUNT_DAILY + bonus });
/** The extra classes a day of someone who said yes to reports (0 for everyone else). */
const bonusOf = (req) => (parseCookies(req)[REPORTS_COOKIE] === '1' ? REPORTS_BONUS : 0);

async function identify(req, res, s, t) {
  const auth = await currentAuth(req, s, t);
  const bonus = bonusOf(req);
  if (auth) return { auth, owner: `u:${auth.user.id}`, guest: false, allowance: allowanceFor(auth.user, bonus), bonus };
  return { auth: null, owner: `g:${guestId(req, res, true)}`, guest: true, allowance: GUEST_DAILY + bonus, bonus };
}

function newSession(req, userId, t) {
  const raw = token(32);
  return { raw, session: { id: token(12), tokenHash: sha256(raw), userId, device: describeDevice(req.headers['user-agent']), createdAt: t, lastSeenAt: t, expiresAt: t + SESSION_MS } };
}
async function startSession(req, res, s, userId, t) {
  const { raw, session } = newSession(req, userId, t);
  await s.createSession(session);
  addCookie(res, cookie(req, SESSION_COOKIE, raw, SESSION_MS / 1000));
  return session;
}
const clearSessionCookie = (req, res) => addCookie(res, cookie(req, SESSION_COOKIE, '', 0));
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt, verified: u.verifiedAt != null });

// ---------- credits ----------
const creditsShape = (balance, allowance, guest, t) => ({ balance, dailyAllowance: allowance, resetsAt: nextReset(t), guest });
async function creditsFor(s, owner, guest, t, allowance) {
  const balance = await s.refreshWallet(owner, allowance, utcDay(t), t, randomUUID());
  return creditsShape(balance, allowance, guest, t);
}
async function meFor(s, user, owner, guest, t, bonus = 0) {
  return { user: user ? publicUser(user) : null, credits: await creditsFor(s, owner, guest, t, user ? allowanceFor(user, bonus) : GUEST_DAILY + bonus), persistent: s.persistent, mail: mailReady(), reportsBonus: REPORTS_BONUS, reportsIdentity: /^email$/i.test(process.env.SABI_TELEMETRY_IDENTITY || '') ? 'email' : 'id' };
}

/** Check and spend one credit for a new class. Writes the refusal itself and returns { ok: false } when the learner is out of credits. */
export async function chargeForClass(req, res, info = {}) {
  if (info.followUp) return { ok: true };
  let refused;
  try {
    const s = getStore(); const t = clock();
    maintain(s, t);
    const { auth, owner, guest, allowance } = await identify(req, res, s, t);
    // One atomic store call: the daily reset, then one credit, never below zero even with two requests at once.
    const { spent } = await s.spendCredit(owner, allowance, utcDay(t), t, { refresh: randomUUID(), spend: randomUUID() }, `New class: ${clipTopic(info.topic)}`);
    if (spent) return { ok: true };
    const error = guest ? MSG.outGuest : auth.user.verifiedAt == null ? MSG.outUnconfirmed : MSG.outUser;
    refused = { error, credits: creditsShape(0, allowance, guest, t) };
  } catch (e) {
    // Never block teaching because the credit store failed.
    console.error('[accounts] credit check failed, allowing the class:', e?.message || e);
    return { ok: true };
  }
  sendJson(res, 402, refused);
  return { ok: false };
}

// ---------- mailed codes ----------
const codeHash = (userId, kind, code) => sha256(`${userId}|${kind}|${code}`);
const mailKey = (email) => sha256(`mail|${email}`);

/** Mail a new code to the user, if the per-address limits allow. → { sent, waitMs }. Throws when the mail could not go. */
async function mailCode(s, user, kind, t) {
  const gate = await s.allowMail(mailKey(user.email), t, MAIL_RULE);
  if (!gate.ok) return { sent: false, waitMs: gate.waitMs };
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await s.saveMailCode({ userId: user.id, kind, codeHash: codeHash(user.id, kind, code), createdAt: t, expiresAt: t + CODE_MS });
  await sendMail({ to: user.email, ...codeMail(kind, code) });
  return { sent: true, waitMs: gate.waitMs };
}
const waitError = (waitMs) => new HttpError(429, waitMs > 60_000 ? MSG.mailHour : MSG.mailWait, { waitSeconds: Math.ceil(waitMs / 1000) });

// ---------- routes ----------
async function requireUser(req, s, t) {
  const auth = await currentAuth(req, s, t);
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

const OPEN_ONLY = new Set(['POST /signup', 'POST /login', 'POST /password/forgot', 'POST /password/reset']);

async function handle(req, res, sub) {
  const method = req.method || 'GET';
  const s = getStore();
  const t = clock();
  maintain(s, t);
  if (method !== 'GET' && method !== 'HEAD') checkCsrf(req);
  const route = `${method} ${sub}`;

  if (route === 'GET /me') {
    const { auth, owner, guest, bonus } = await identify(req, res, s, t);
    return sendJson(res, 200, await meFor(s, auth?.user, owner, guest, t, bonus));
  }

  // The answer to "Can Sabi learn from how you use it?". Yes: a few more classes a day from now on (and today's
  // at once, the first time). No: back to the plain allowance from the next day on; nothing is taken away today.
  if (route === 'POST /reports') {
    const body = await readBody(req);
    if (typeof body.on !== 'boolean') throw new HttpError(400, 'Say yes or no: send "on" as true or false.');
    const { auth, owner, guest } = await identify(req, res, s, t);
    const plain = auth ? allowanceFor(auth.user) : GUEST_DAILY;
    addCookie(res, cookie(req, REPORTS_COOKIE, body.on ? '1' : '', body.on ? 365 * 86400 : 0));
    if (!body.on) return sendJson(res, 200, { on: false, bonus: REPORTS_BONUS, credits: await creditsFor(s, owner, guest, t, plain) });
    const { balance } = await s.thankYou(owner, REPORTS_BONUS, plain, plain + REPORTS_BONUS, utcDay(t), t, { refresh: randomUUID(), thanks: randomUUID() });
    return sendJson(res, 200, { on: true, bonus: REPORTS_BONUS, credits: creditsShape(balance, plain + REPORTS_BONUS, guest, t) });
  }

  if (!accountsOpen() && (OPEN_ONLY.has(route) || sub.startsWith('/link/'))) throw new HttpError(503, MSG.closed);

  if (route === 'POST /signup') {
    const ip = clientIp(req);
    if (isLimited(signupAttempts, ip, SIGNUPS)) throw new HttpError(429, MSG.tooManySignups);
    hit(signupAttempts, ip, SIGNUPS);
    const body = await readBody(req);
    const name = cleanName(body.name);
    const email = cleanEmail(body.email);
    const password = checkNewPassword(body.password);
    if (await s.userByEmail(email)) throw new HttpError(409, MSG.emailTaken);
    // With mail, the address must be confirmed with a mailed code; without mail there is nothing to confirm.
    const mail = mailReady();
    const createdAt = clock();
    const user = { id: randomUUID(), email, name, password: await hashPassword(password), createdAt, verifiedAt: mail ? null : createdAt };
    try { await s.createUser(user); } catch (e) { if (e.code === 'EXISTS') throw new HttpError(409, MSG.emailTaken); throw e; }
    const old = await currentAuth(req, s, t);
    if (old) await s.deleteSession(old.session.id);
    await startSession(req, res, s, user.id, clock());
    if (mail) background(`confirmation mail to ${maskEmail(email)}`, () => mailCode(s, user, 'verify', clock()));
    return sendJson(res, 201, await meFor(s, user, `u:${user.id}`, false, clock(), bonusOf(req)));
  }

  if (route === 'POST /login') {
    const body = await readBody(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
    const key = `${clientIp(req)}|${email}`;
    if (isLimited(loginFailures, key, LOGIN_FAILS)) throw new HttpError(429, MSG.tooManyLogins);
    const password = typeof body.password === 'string' && body.password.length <= 200 ? body.password : '';
    const user = email ? await s.userByEmail(email) : undefined;
    const ok = await verifyPassword(password, user ? user.password : await getDummyHash());
    if (!user || !ok || !password) { hit(loginFailures, key, LOGIN_FAILS); throw new HttpError(401, MSG.badLogin); }
    loginFailures.delete(key);
    const old = await currentAuth(req, s, t);
    if (old) await s.deleteSession(old.session.id);
    await startSession(req, res, s, user.id, clock());
    return sendJson(res, 200, await meFor(s, user, `u:${user.id}`, false, clock(), bonusOf(req)));
  }

  if (route === 'POST /logout') {
    await readBody(req);
    const auth = await currentAuth(req, s, t);
    if (auth) await s.deleteSession(auth.session.id);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { signedOut: true });
  }

  if (route === 'POST /profile') {
    const { user } = await requireUser(req, s, t);
    const name = cleanName((await readBody(req)).name);
    await s.setUserName(user.id, name);
    return sendJson(res, 200, { user: publicUser({ ...user, name }) });
  }

  if (route === 'POST /password') {
    const { user, session } = await requireUser(req, s, t);
    const body = await readBody(req);
    await checkOwnPassword(req, user, body.current, MSG.wrongCurrent);
    const next = checkNewPassword(body.next);
    const signedOutOthers = await s.changePassword(user.id, await hashPassword(next), session.id);
    return sendJson(res, 200, { signedOutOthers });
  }

  // ----- confirming the address -----
  if (route === 'POST /verify/send') {
    const { user } = await requireUser(req, s, t);
    await readBody(req);
    if (user.verifiedAt != null) throw new HttpError(409, MSG.confirmed);
    if (!mailReady()) throw new HttpError(503, MSG.noMail);
    const ip = clientIp(req);
    if (isLimited(codeSends, ip, CODE_SENDS)) throw new HttpError(429, MSG.tooManyCodes);
    hit(codeSends, ip, CODE_SENDS);
    let out;
    try { out = await mailCode(s, user, 'verify', t); }
    catch (e) {
      if (e?.code === 'STORE_DOWN') throw e;
      console.error(`[accounts] confirmation mail to ${maskEmail(user.email)} failed: ${e?.message || e}`);
      throw new HttpError(503, MSG.mailFailed);
    }
    if (!out.sent) throw waitError(out.waitMs);
    return sendJson(res, 200, { sent: true, waitSeconds: Math.ceil(out.waitMs / 1000) });
  }

  if (route === 'POST /verify') {
    const { user } = await requireUser(req, s, t);
    const body = await readBody(req);
    if (user.verifiedAt != null) return sendJson(res, 200, { user: publicUser(user), credits: await creditsFor(s, `u:${user.id}`, false, t, ACCOUNT_DAILY + bonusOf(req)) });
    const key = `${clientIp(req)}|${user.id}`;
    if (isLimited(codeFails, key, CODE_FAILS)) throw new HttpError(429, MSG.tooManyTries);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const ok = /^\d{6}$/.test(code) && await s.useMailCode(user.id, 'verify', codeHash(user.id, 'verify', code), t, CODE_TRIES);
    if (!ok) { hit(codeFails, key, CODE_FAILS); throw new HttpError(400, MSG.badCode); }
    const { balance } = await s.confirmEmail(user.id, t, utcDay(t), ALLOWANCE(bonusOf(req)), { refresh: randomUUID(), confirm: randomUUID() });
    return sendJson(res, 200, { user: publicUser({ ...user, verifiedAt: t }), credits: creditsShape(balance, ACCOUNT_DAILY + bonusOf(req), false, t) });
  }

  // ----- a forgotten password -----
  if (route === 'POST /password/forgot') {
    const body = await readBody(req);
    if (!mailReady()) throw new HttpError(503, MSG.noMailReset);
    const email = cleanEmail(body.email);
    const ip = clientIp(req);
    if (isLimited(codeSends, ip, CODE_SENDS)) throw new HttpError(429, MSG.tooManyCodes);
    hit(codeSends, ip, CODE_SENDS);
    // The answer never waits for the lookup or the mail, so it is the same, and as fast, for every address.
    background(`reset mail to ${maskEmail(email)}`, async () => {
      const user = await s.userByEmail(email);
      if (user) await mailCode(s, user, 'reset', t);
    });
    return sendJson(res, 200, { sent: true });
  }

  if (route === 'POST /password/reset') {
    const body = await readBody(req);
    const email = cleanEmail(body.email);
    const password = checkNewPassword(body.password);
    const key = `${clientIp(req)}|${email}`;
    if (isLimited(codeFails, key, CODE_FAILS)) throw new HttpError(429, MSG.tooManyTries);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    // The same work for a known and an unknown address: hash, one lookup, one code check.
    const hash = await hashPassword(password);
    const user = await s.userByEmail(email);
    const id = user ? user.id : '-';
    const ok = /^\d{6}$/.test(code) && await s.useMailCode(id, 'reset', codeHash(id, 'reset', code), t, CODE_TRIES);
    if (!user || !ok) { hit(codeFails, key, CODE_FAILS); throw new HttpError(400, MSG.badCode); }
    const old = await currentAuth(req, s, t);
    if (old && old.user.id !== user.id) await s.deleteSession(old.session.id);
    const { raw, session } = newSession(req, user.id, t);
    const { balance } = await s.resetPassword(user.id, hash, session, t, utcDay(t), ALLOWANCE(bonusOf(req)), { refresh: randomUUID(), confirm: randomUUID() });
    addCookie(res, cookie(req, SESSION_COOKIE, raw, SESSION_MS / 1000));
    loginFailures.delete(`${clientIp(req)}|${email}`);
    return sendJson(res, 200, { user: publicUser({ ...user, verifiedAt: user.verifiedAt ?? t }), credits: creditsShape(balance, ACCOUNT_DAILY + bonusOf(req), false, t) });
  }

  if (route === 'GET /sessions') {
    const { user, session } = await requireUser(req, s, t);
    const sessions = (await s.listSessions(user.id)).filter((x) => x.expiresAt > t)
      .map((x) => ({ id: x.id, current: x.id === session.id, device: x.device, createdAt: x.createdAt, lastSeenAt: x.lastSeenAt }));
    return sendJson(res, 200, { sessions });
  }

  if (route === 'POST /sessions/revoke-others') {
    const { user, session } = await requireUser(req, s, t);
    await readBody(req);
    return sendJson(res, 200, { signedOut: await s.deleteUserSessions(user.id, session.id) });
  }

  const one = /^\/sessions\/([A-Za-z0-9_-]{1,64})$/.exec(sub);
  if (one && method === 'DELETE') {
    const { user, session } = await requireUser(req, s, t);
    await readBody(req);
    const target = (await s.listSessions(user.id)).find((x) => x.id === one[1]);
    if (!target) throw new HttpError(404, MSG.noSession);
    await s.deleteSession(target.id);
    if (target.id === session.id) clearSessionCookie(req, res);
    return sendJson(res, 200, { signedOut: 1, current: target.id === session.id });
  }

  if (route === 'GET /credits') {
    const { auth, owner, guest, allowance } = await identify(req, res, s, t);
    const credits = await creditsFor(s, owner, guest, t, allowance);
    return sendJson(res, 200, { credits, ledger: await s.ledger(owner, 50), signedIn: Boolean(auth) });
  }

  if (route === 'DELETE ') {
    const { user } = await requireUser(req, s, t);
    const body = await readBody(req);
    await checkOwnPassword(req, user, body.password, MSG.wrongPassword);
    await s.deleteUser(user.id);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { deleted: true });
  }

  if (await syncRoutes(req, res, sub, method, s, t, SYNC_HELPERS)) return;

  const known = ['/me', '/signup', '/login', '/logout', '/profile', '/password', '/sessions', '/sessions/revoke-others', '/credits', '', '/verify', '/verify/send', '/password/forgot', '/password/reset'];
  if (known.includes(sub) || one) throw new HttpError(405, MSG.method);
  throw new HttpError(404, MSG.notFound);
}

/** The signed-in user for a request, { id, name, email }, or null. For other modules. Never throws. */
export async function signedInUser(req) {
  try {
    const auth = await currentAuth(req, getStore(), clock());
    return auth ? { id: auth.user.id, name: auth.user.name, email: auth.user.email } : null;
  } catch { return null; }
}

const SYNC_HELPERS = { HttpError, MSG, sendJson, readBody, requireUser, currentAuth, startSession, meFor, bonusOf, addCookie, parseCookies, clientIp, describeDevice, isHttps };

/** Handle /api/account/* requests. Returns true when the request was answered here. */
export async function accountRoutes(req, res, url) {
  const p = url.pathname;
  if (p !== '/api/account' && !p.startsWith('/api/account/')) return false;
  const sub = p.slice('/api/account'.length).replace(/\/+$/, '');
  try {
    await handle(req, res, sub);
  } catch (e) {
    const down = e?.code === 'STORE_DOWN';
    const status = e instanceof HttpError ? e.status : down ? 503 : 500;
    if (down) console.error(`[accounts] the account store cannot be reached: ${e.message}`);
    if (status === 500) { console.error('[accounts]', e?.message || e); res.sabiError = e; } // reported as $error by the server's status watch
    const message = status === 500 ? MSG.server : down ? MSG.storeDown : e.message;
    if (!res.headersSent) sendJson(res, status, { error: message, ...(e instanceof HttpError && e.extra ? e.extra : {}) });
    else if (!res.writableEnded) res.end();
  }
  return true;
}
