// sabi.oladapo.dev → the Sabi deployment. A plain pass-through: same paths, same methods, streaming bodies.
// It tells the server who the visitor really is (address, country) and which name they used, with a key only
// the two of them know (see server/proxy.mjs). Without that, every visitor would look like Cloudflare to the
// server's rate limits, and same-origin checks would fail.
//
// It also gives the Sabi server two things the server's host cannot keep (server/remoteStore.mjs, server/mail.mjs):
//   POST /__sabi/db     { batch: [{ sql, params }] } → runs the statements as ONE D1 batch (a transaction)
//                       → { results: [{ rows, changes }] }. BLOB values cross as { "$b64": "..." } both ways.
//   POST /__sabi/mail   { to, subject, text, html } → sends one mail through Cloudflare Email Service
//   GET  /__sabi/health → { ok: true, db, mail }
// Only the server may call them: the header x-sabi-cloud-key must equal the secret CLOUD_KEY. Without it the answer
// is the same plain 404 as for any unknown page, and nothing runs. These routes are never passed on to the deployment.

const INTERNAL = '/__sabi/';
const DB_BODY_MAX = 3 * 1024 * 1024;
const MAIL_BODY_MAX = 200 * 1024;
const MAX_STATEMENTS = 20;
const MAX_PARAMS = 100;
const EMAIL = /^[^\s@"<>()[\],;:\\]{1,64}@[a-z0-9.-]{1,189}\.[a-z]{2,}$/i;

const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Compares every character, so the time taken does not tell how much of the key was right. */
function sameKey(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

/** The body as text, but never more than max bytes (the length header may be missing or wrong). */
async function readCapped(request, max) {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch { /* ignore */ } return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

async function readJson(request, max) {
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return { error: json(415, { error: 'send JSON' }) };
  const text = await readCapped(request, max);
  if (text === null) return { error: json(413, { error: 'too large' }) };
  try { const body = JSON.parse(text); if (body && typeof body === 'object' && !Array.isArray(body)) return { body }; } catch { /* fall through */ }
  return { error: json(400, { error: 'not readable JSON' }) };
}

const b64ToBytes = (s) => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
// D1 takes a BLOB as an ArrayBuffer.
const param = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? b64ToBytes(v.$b64).buffer : v);
// D1 gives BLOB columns back as arrays of numbers.
function cell(v) {
  if (Array.isArray(v)) return { $b64: bytesToB64(Uint8Array.from(v)) };
  if (v instanceof ArrayBuffer) return { $b64: bytesToB64(new Uint8Array(v)) };
  if (ArrayBuffer.isView(v)) return { $b64: bytesToB64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
  return v;
}
const row = (r) => { const out = {}; for (const k of Object.keys(r)) out[k] = cell(r[k]); return out; };
const isScalar = (v) => v === null || typeof v === 'number' || typeof v === 'string' || (v && typeof v === 'object' && typeof v.$b64 === 'string' && Object.keys(v).length === 1);

async function runDb(request, env) {
  if (!env.DB) return json(503, { error: 'no database binding' });
  const { body, error } = await readJson(request, DB_BODY_MAX);
  if (error) return error;
  const batch = body.batch;
  if (!Array.isArray(batch) || batch.length < 1 || batch.length > MAX_STATEMENTS) return json(400, { error: `batch must hold 1 to ${MAX_STATEMENTS} statements` });
  for (const s of batch) {
    if (!s || typeof s.sql !== 'string' || !s.sql.trim() || s.sql.length > 100_000) return json(400, { error: 'each statement needs sql' });
    // One statement per entry: a ";" may only end it.
    if (s.sql.replace(/;\s*$/, '').includes(';')) return json(400, { error: 'one statement per entry' });
    const params = s.params ?? [];
    if (!Array.isArray(params) || params.length > MAX_PARAMS || !params.every(isScalar)) return json(400, { error: 'params must be a list of plain values' });
  }
  let out;
  try {
    // A D1 batch is a transaction: if one statement fails, none of them happened.
    out = await env.DB.batch(batch.map((s) => env.DB.prepare(s.sql).bind(...(s.params ?? []).map(param))));
  } catch (e) {
    return json(500, { error: String(e && e.message ? e.message : e).slice(0, 300) });
  }
  return json(200, { results: out.map((r) => ({ rows: (r.results || []).map(row), changes: Number(r.meta?.changes ?? 0) })) });
}

async function sendMail(request, env) {
  if (!env.EMAIL || !env.MAIL_FROM) return json(503, { error: 'no mail binding' });
  const { body, error } = await readJson(request, MAIL_BODY_MAX);
  if (error) return error;
  const { to, subject, text, html } = body;
  if (typeof to !== 'string' || to.length > 254 || !EMAIL.test(to)) return json(400, { error: 'bad address' });
  if (typeof subject !== 'string' || !subject || subject.length > 200 || /[\r\n]/.test(subject)) return json(400, { error: 'bad subject' });
  if (typeof text !== 'string' || !text || (html !== undefined && typeof html !== 'string')) return json(400, { error: 'bad body' });
  try {
    const sent = await env.EMAIL.send({ to, from: { email: env.MAIL_FROM, name: env.MAIL_NAME || 'Sabi' }, subject, text, ...(html ? { html } : {}) });
    return json(200, { sent: true, id: sent && sent.messageId ? String(sent.messageId) : null });
  } catch (e) {
    return json(502, { error: String((e && (e.code || e.message)) || e).slice(0, 200) });
  }
}

async function health(env) {
  let db = false;
  try { db = Boolean(env.DB) && (await env.DB.prepare('SELECT 1 AS one').first('one')) === 1; } catch { db = false; }
  return json(200, { ok: true, db, mail: Boolean(env.EMAIL && env.MAIL_FROM) });
}

async function internal(request, env, path) {
  if (!sameKey(request.headers.get('x-sabi-cloud-key'), env.CLOUD_KEY)) return notFound();
  const route = path.slice(INTERNAL.length);
  if (route === 'health') return request.method === 'GET' ? health(env) : json(405, { error: 'GET only' });
  if (route === 'db') return request.method === 'POST' ? runDb(request, env) : json(405, { error: 'POST only' });
  if (route === 'mail') return request.method === 'POST' ? sendMail(request, env) : json(405, { error: 'POST only' });
  return notFound();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith(INTERNAL) || url.pathname === '/__sabi') return internal(request, env, url.pathname);
    const upstream = new URL(url.pathname + url.search, env.UPSTREAM);
    const headers = new Headers(request.headers);
    for (const name of ['x-sabi-proxy-key', 'x-sabi-host', 'x-sabi-client-ip', 'x-sabi-country', 'x-sabi-cloud-key']) headers.delete(name);
    headers.set('x-sabi-proxy-key', env.PROXY_KEY);
    headers.set('x-sabi-host', url.host);
    const ip = request.headers.get('cf-connecting-ip');
    if (ip) headers.set('x-sabi-client-ip', ip);
    if (request.cf && request.cf.country) headers.set('x-sabi-country', request.cf.country);
    const response = await fetch(upstream, { method: request.method, headers, body: request.body, redirect: 'manual' });
    const out = new Response(response.body, response);
    // a redirect that names the host is sent back to the public name
    const location = out.headers.get('location');
    if (location && location.startsWith(env.UPSTREAM)) out.headers.set('location', url.origin + location.slice(env.UPSTREAM.length));
    return out;
  },
};
