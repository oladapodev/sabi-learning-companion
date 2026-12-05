// Client for the Sabi server's helper brain (POST /api/helper/step). Runs in the Electron main process.
// Keeps the Sabi guest/session cookie so class credits are counted for this person, like the website does.
// `base` may be a function (the server setting can change); `signedIn()` gives the cookies of the window's own
// session (the account the person signed in with in the Sabi window), which win over the helper's own jar.
const fs = require('node:fs');
const path = require('node:path');

function createBrain({ base = process.env.SABI_SERVER || 'http://127.0.0.1:8787', dir, fetchFn = fetch, log = () => {}, signedIn = null } = {}) {
  const baseOf = () => (typeof base === 'function' ? base() : base);
  const jarFile = dir ? path.join(dir, 'helper-cookies.json') : null;
  let jar = {};
  try { if (jarFile) jar = JSON.parse(fs.readFileSync(jarFile, 'utf8')) || {}; } catch { jar = {}; }
  const keep = (res) => {
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    let changed = false;
    for (const c of raw) {
      const m = /^(sabi_[a-z]+)=([^;]*)/.exec(c);
      if (!m) continue;
      if (m[2]) jar[m[1]] = m[2]; else delete jar[m[1]];
      changed = true;
    }
    if (changed && jarFile) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(jarFile, JSON.stringify(jar)); } catch { /* best effort */ } }
  };
  async function cookie() {
    const all = { ...jar };
    if (signedIn) {
      try { for (const [k, v] of Object.entries((await signedIn()) || {})) if (/^sabi_[a-z]+$/.test(k) && v) all[k] = v; } catch { /* the jar alone */ }
    }
    return Object.entries(all).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** One step. Returns the server's JSON, or { error, status } in plain words. */
  async function step(body, signal) {
    let res;
    try {
      const c = await cookie();
      res = await fetchFn(baseOf() + '/api/helper/step', { method: 'POST', signal, headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) });
    } catch (e) {
      if (signal?.aborted) return { error: 'stopped', status: 0 };
      log('brain unreachable', e.message);
      return { error: 'Sabi cannot reach the Sabi server. Check that it is running, then try again.', status: 0 };
    }
    keep(res);
    let data = null; try { data = await res.json(); } catch { data = null; }
    if (res.status === 402) return { error: data?.error || 'You have used all your classes for today. Each task uses one class.', status: 402 };
    if (!res.ok) return { error: data?.error || `The Sabi server answered with an error (${res.status}).`, status: res.status };
    return data;
  }
  /** One locate pass (POST /api/helper/locate): { box } in pixels of the picture sent, or { box: null }. */
  async function locate(body, signal) {
    let res;
    try {
      const c = await cookie();
      res = await fetchFn(baseOf() + '/api/helper/locate', { method: 'POST', signal, headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) });
    } catch (e) { return { box: null, error: signal?.aborted ? 'stopped' : 'unreachable' }; }
    let data = null; try { data = await res.json(); } catch { data = null; }
    if (!res.ok) return { box: null, error: data?.error || `status ${res.status}` };
    return data || { box: null };
  }
  /** Teach me (POST /api/helper/lesson): { kind: 'plan'|'ask'|'what', ... } -> the lesson plan or an answer. */
  async function lesson(body, signal) {
    let res;
    try {
      const c = await cookie();
      res = await fetchFn(baseOf() + '/api/helper/lesson', { method: 'POST', signal, headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) });
    } catch (e) {
      if (signal?.aborted) return { error: 'stopped', status: 0 };
      log('brain unreachable', e.message);
      return { error: 'Sabi cannot reach the Sabi server. Check that it is running, then try again.', status: 0 };
    }
    keep(res);
    let data = null; try { data = await res.json(); } catch { data = null; }
    if (res.status === 402) return { error: data?.error || 'You have used all your classes for today. Each task uses one class.', status: 402 };
    if (!res.ok) return { error: data?.error || `The Sabi server answered with an error (${res.status}).`, status: res.status };
    return data;
  }
  return { step, locate, lesson, get base() { return baseOf(); } };
}

module.exports = { createBrain };
