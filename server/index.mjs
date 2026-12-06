// Sabi local API server. Holds provider keys server-side; the browser never sees them.
import http from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beatLine, planLine, planApproach, exploreMessages, createClassState, MAX_BEATS, planMessages, parsePlan } from './explore.mjs';
import { accountRoutes, chargeForClass, accountsOpen, signedInUser } from './accounts.mjs';
import { fromProxy } from './proxy.mjs';
import { liveRoutes, liveReady } from './live.mjs';
import { mediaRoutes, findSummary, resolveBeatMedia, findImage, topicQuery } from './media.mjs';
import { publicDemoLimit } from './publicLimits.mjs';
import { helperRoutes } from './helper.mjs';
import { telemetryRoutes, track, captureError, routePattern, flushForRequest, watchProcess } from './telemetry.mjs';
import { buildVoiceMatrix, parseYarnVoices, AZURE_VOICES } from '../shared/languages.mjs';
import { validateOps, actionToOps } from '../shared/ops.mjs';
import { checkSentence, parseAction, takeSentences, systemPrompt, BLOCKED_REPLACEMENT } from '../shared/guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(path.join(root, '.env'));
const PORT = Number(process.env.PORT || 8787);
const SERVE_DIST = process.argv.includes('--serve-dist');
const KEY = process.env.AZURE_SPEECH_KEY || '';
const REGION = process.env.AZURE_SPEECH_REGION || '';
const VOICE = /^[a-zA-Z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(process.env.AZURE_SPEECH_VOICE || '') ? process.env.AZURE_SPEECH_VOICE : 'en-NG-EzinneNeural';

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PROVIDERS = [
  process.env.GROQ_API_KEY && { name: 'Groq', model: 'openai/gpt-oss-120b', url: /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.GROQ_BASE_URL || '') ? `${process.env.GROQ_BASE_URL}/openai/v1/chat/completions` : 'https://api.groq.com/openai/v1/chat/completions', key: process.env.GROQ_API_KEY, extra: { reasoning_effort: 'low', max_tokens: 600 } },
  process.env.DEEPSEEK_API_KEY && { name: 'DeepSeek', model: 'deepseek-flash', url: 'https://api.deepseek.com/chat/completions', key: process.env.DEEPSEEK_API_KEY, extra: { thinking: { type: 'disabled' }, max_tokens: 400 } },
].filter(Boolean);
// Teaching quality comparison: Flash preserved the worked example and material inputs
// better than the faster Groq output. Keep fast chat routing unchanged.
watchProcess();
track('server_start', { node: process.versions.node.split('.')[0], host: process.env.VERCEL ? 'vercel' : 'local', providers: PROVIDERS.length, accounts: accountsOpen() });
/** An AI or voice provider failed before the fallback: status code, 'timeout' or 'network'. Never the message. */
function providerError(provider, e, route, timedOut = false) {
  const m = /HTTP (\d{3})/.exec(String(e?.message ?? e ?? ''));
  track('provider_error', { provider, status: typeof e === 'number' || typeof e === 'string' ? e : m ? Number(m[1]) : timedOut || e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'timeout' : 'network', route });
}
const EXPLORE_PROVIDERS = [...PROVIDERS].sort((a,b) =>
  Number(b.name === (process.env.SABI_TEACHER_PROVIDER || 'DeepSeek')) - Number(a.name === (process.env.SABI_TEACHER_PROVIDER || 'DeepSeek'))
).map(p => p.name === 'DeepSeek' && ['deepseek-flash','deepseek-v4-pro'].includes(process.env.SABI_TEACHER_MODEL)
  ? { ...p, model: process.env.SABI_TEACHER_MODEL } : p);

/** Stream one provider; calls onText for each content delta. Throws on HTTP/network failure. */
async function streamProvider(p, messages, signal, onText) {
  const r = await fetch(p.url, {
    method: 'POST', signal,
    headers: { authorization: `Bearer ${p.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: p.model, messages, stream: true, temperature: 0.4, ...p.extra }),
  });
  if (!r.ok) throw new Error(`${p.name} HTTP ${r.status}`);
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try { const t = JSON.parse(data).choices?.[0]?.delta?.content; if (t) onText(t); } catch { /* ignore keep-alives */ }
    }
  }
}

// Optional ElevenLabs voices. Both are AMERICAN-accented (Nigerian library voices need a paid plan); labelled as such.
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY || '';
// Realtime path: Nigerian ElevenLabs voices, only when the operator configures their IDs (paid plan needed).
// Gender is declared by whoever configures the ID. Languages: English only until translated lesson text exists.
const ELEVEN_NG = Object.fromEntries([['ng-female', process.env.ELEVENLABS_NG_FEMALE_VOICE_ID], ['ng-male', process.env.ELEVENLABS_NG_MALE_VOICE_ID]]
  .filter(([, id]) => ELEVEN_KEY && /^[A-Za-z0-9]{10,40}$/.test(id || ''))
  .map(([k, id]) => [k, { id, name: process.env[`ELEVENLABS_NG_${k === 'ng-female' ? 'FEMALE' : 'MALE'}_VOICE_NAME`] || (k === 'ng-female' ? 'Nigerian female' : 'Nigerian male'), accent: 'Nigerian English', gender: k === 'ng-female' ? 'female' : 'male' }]));
const ELEVEN_EN_MODEL = process.env.ELEVENLABS_EN_MODEL || 'eleven_flash_v2_5';
const ELEVEN_MULTI_MODEL = process.env.ELEVENLABS_MULTI_MODEL || 'eleven_v3_conversational';
const ELEVEN_VOICES = {
  female: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', accent: 'American English' },
  male: { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', accent: 'American English' },
};

// ElevenLabs auditions were rejected by the user (American accent). Hidden unless explicitly re-enabled.
const SHOW_AUDITIONS = process.env.SABI_SHOW_AUDITIONS === '1';

// YarnGPT (yarngpt.ai, api.yarngpt.ai). Key stays on the server. Voice catalogue is read live, never hardcoded.
// Disabled by default (no credits). Set SABI_YARNGPT=1 to enable.
const YARN_KEY = process.env.SABI_YARNGPT === '1' ? process.env.YARNGPT_API_KEY || '' : '';
const YARN_BASE = /^(https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d+)$/.test(process.env.YARNGPT_BASE_URL || '') ? process.env.YARNGPT_BASE_URL : 'https://api.yarngpt.ai';
// Candidate voices chosen by listening (provider metadata has NO gender). Override with env.
const YARN_FEMALE = process.env.YARNGPT_FEMALE_VOICE || 'mary';
const YARN_MALE = process.env.YARNGPT_MALE_VOICE || 'jude';
const YARN_TARGET = { pcm: 'pcm', yo: 'yo', ig: 'ig', ha: 'ha' };
// The account limits concurrent conversation streams (429), so every YarnGPT call goes through one serial queue.
let yarnChain = Promise.resolve();
// Last YarnGPT problem, shown to the learner (e.g. out of credits). Cleared on the next success.
let yarnProblem = null;
// Audio cache: provider+voice+language+text hash → MP3 under ./cache/tts (git-ignored). Cached lines play instantly.
const CACHE_DIR = path.resolve(process.env.SABI_TTS_CACHE || (process.env.VERCEL ? '/tmp/sabi/tts' : path.join(root, 'cache', 'tts')));
const cacheKey = (provider, voice, lang, text) => createHash('sha256').update([provider, voice, lang, text].join('\u0000')).digest('hex');
const cachePath = (k) => path.join(CACHE_DIR, `${k}.mp3`);
function yarnSerial(fn) { const p = yarnChain.then(fn, fn); yarnChain = p.catch(() => {}); return p; }
async function yarnFetch(body, signal) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error('cancelled');
    const r = await fetch(`${YARN_BASE}/api/v1/streaming/conversation`, { method: 'POST', signal, headers: { authorization: `Bearer ${YARN_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status !== 429 || attempt >= 3) return r;
    await r.arrayBuffer().catch(() => {});
    const wait = Math.min(4000, (Number(r.headers.get('retry-after')) || 0) * 1000 || 600 * (attempt + 1));
    console.log(`[tts-yarn] 429 rate limited, retry in ${wait} ms`);
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
// YarnGPT rejects chunks under 20 chargeable characters (422 INPUT_TOO_SHORT), so short sentences are merged.
export const splitSentences = (t, min = 40) => {
  const parts = (t.match(/[^.!?]+[.!?]*\s*/g) || [t]).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) { if (out.length && out[out.length - 1].length < min) out[out.length - 1] += ' ' + p; else out.push(p); }
  if (out.length > 1 && out[out.length - 1].length < min) out[out.length - 2] += ' ' + out.pop();
  return out;
};
let yarnCache = { at: 0, voices: null, error: null };
async function yarnCatalog() {
  if (!YARN_KEY) return { voices: null, error: null };
  if (Date.now() - yarnCache.at < 10 * 60_000) return yarnCache;
  try {
    const r = await fetch(`${YARN_BASE}/api/v1/voices`, { headers: { authorization: `Bearer ${YARN_KEY}` }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const raw = await r.json();
    yarnCache = { at: Date.now(), voices: parseYarnVoices(raw), error: null, raw };
  } catch (e) { console.log(`[yarn] voice catalogue failed: ${e.message || e}`); yarnCache = { at: Date.now() - 9 * 60_000, voices: yarnCache.voices, error: yarnCache.voices ? null : String(e.message || e) }; }
  return yarnCache;
}
let yarnInflight = null;
const yarnCatalogOnce = () => (yarnInflight ??= yarnCatalog().finally(() => { yarnInflight = null; }));
if (YARN_KEY) yarnCatalogOnce();
async function languageMatrix() {
  const y = await yarnCatalogOnce();
  return buildVoiceMatrix({ azure: Boolean(KEY && REGION), yarn: y.voices, yarnError: y.error, eleven: Object.entries(ELEVEN_NG).map(([k, v]) => ({ provider: 'elevenlabs', id: k, name: v.name, gender: v.gender, languages: ['en-NG'] })) });
}
const azureVoiceParam = (v) => (AZURE_VOICES.some((a) => a.id === v) ? v : VOICE);

const esc = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

async function readJson(req, limit = 8192) {
  if (req.body !== undefined) {
    const encoded = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (encoded.length > limit) throw new Error('too large');
    return typeof req.body === 'string' ? JSON.parse(encoded || '{}') : req.body;
  }
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > limit) throw new Error('too large'); }
  return JSON.parse(body || '{}');
}

// ---- Primary TTS (ElevenLabs English) with Azure en-NG fallback ----
const isLocal = (u) => /^http:\/\/127\.0\.0\.1:\d+$/.test(u || '');
const ELEVEN_BASE = isLocal(process.env.ELEVENLABS_BASE_URL) ? process.env.ELEVENLABS_BASE_URL : 'https://api.elevenlabs.io';
const AZURE_TTS_URL = isLocal(process.env.AZURE_TTS_BASE_URL) ? `${process.env.AZURE_TTS_BASE_URL}/cognitiveservices/v1` : `https://${encodeURIComponent(REGION || 'x')}.tts.speech.microsoft.com/cognitiveservices/v1`;
const ELEVEN_PRIMARY_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
const FIRST_BYTE_TIMEOUT = Number(process.env.SABI_TTS_FIRST_BYTE_MS) || 2500;
// Known voices so the UI can be honest about accent. Swap by env only (no code change).
const KNOWN_EL = {
  cgSgspJ2msm6clMCkdW9: { name: 'Jessica', accent: 'American English' },
  TX3LPaxmHKxFdv7VOQHJ: { name: 'Liam', accent: 'American English' },
  yvZYgGQRqLg9Q8UIL7VX: { name: 'Ifeoma', accent: 'Nigerian English' },
  FwuHn0Eo7p0DRprtUd4I: { name: 'Chinedu', accent: 'Nigerian English' },
};
const elVoice = (g) => {
  const id = (g === 'male' ? process.env.ELEVENLABS_VOICE_MALE : process.env.ELEVENLABS_VOICE_FEMALE) || (g === 'male' ? 'TX3LPaxmHKxFdv7VOQHJ' : 'cgSgspJ2msm6clMCkdW9');
  const k = KNOWN_EL[id] ?? {};
  return { id: /^[A-Za-z0-9]{10,40}$/.test(id) ? id : 'cgSgspJ2msm6clMCkdW9', name: process.env[`ELEVENLABS_VOICE_${g.toUpperCase()}_NAME`] || k.name || `${g} voice`, accent: k.accent || 'accent not stated' };
};
const ttsInfo = new Map(); // rid → { provider, voice, firstByteMs, fallbackReason }
const remember = (rid, info) => { if (!rid) return; ttsInfo.set(rid, info); if (ttsInfo.size > 200) ttsInfo.delete(ttsInfo.keys().next().value); };

// Replay audio: every finished /api/tts response is kept by its request id so replays and video export can use it.
const AUDIO_DIR = path.resolve(process.env.SABI_AUDIO_DIR || (process.env.VERCEL ? '/tmp/sabi/audio' : path.join(root, 'cache', 'audio')));
const RID_OK = /^[a-z0-9]{6,40}$/;
function keepAudio(rid, parts, complete) {
  // Partial MP3 frames are usable for an interrupted utterance, and its audio.end event limits playback.
  if (!rid || !RID_OK.test(rid) || !parts.length) return;
  try { fs.mkdirSync(AUDIO_DIR, { recursive: true }); fs.writeFileSync(path.join(AUDIO_DIR, `${rid}.mp3`), Buffer.concat(parts)); } catch { /* best effort */ }
}

async function primaryTts(req, res, { text, rate, gender, rid }) {
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const t0 = Date.now();
  let reason = null;
  if (ELEVEN_KEY) {
    const v = elVoice(gender);
    const tm = new AbortController();
    const timer = setTimeout(() => tm.abort(), FIRST_BYTE_TIMEOUT);
    try {
      const r = await fetch(`${ELEVEN_BASE}/v1/text-to-speech/${v.id}/stream?output_format=mp3_44100_128&optimize_streaming_latency=3`, {
        method: 'POST', signal: AbortSignal.any([ac.signal, tm.signal]),
        headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: ELEVEN_PRIMARY_MODEL, voice_settings: { stability: 0.38, similarity_boost: 0.75, style: 0.4, speed: Math.min(1.2, Math.max(0.7, 1.02 * rate)) } }),
      });
      if (!r.ok) {
        await r.body?.cancel().catch(() => {});
        providerError('elevenlabs', r.status, '/api/tts');
        reason = r.status === 402 ? 'ElevenLabs needs a paid plan or more credits (402)' : r.status === 429 ? 'ElevenLabs is busy (429)' : `ElevenLabs error ${r.status}`;
        console.log(`[tts] elevenlabs HTTP ${r.status}`);
      } else {
        const it = r.body[Symbol.asyncIterator]();
        const firstChunk = await it.next(); // timeout still armed until the first byte arrives
        clearTimeout(timer);
        if (firstChunk.done) { reason = 'ElevenLabs returned no audio'; providerError('elevenlabs', 'empty', '/api/tts'); }
        else {
          const fb = Date.now() - t0;
          res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-sabi-voice': 'elevenlabs' });
          res.write(firstChunk.value);
          let bytes = firstChunk.value.length;
          const parts = [Buffer.from(firstChunk.value)];
          try { for (let c = await it.next(); !c.done; c = await it.next()) { bytes += c.value.length; parts.push(Buffer.from(c.value)); res.write(c.value); } } catch { /* client stopped (barge-in) */ }
          keepAudio(rid, parts, !ac.signal.aborted);
          remember(rid, { provider: 'elevenlabs', voice: `${v.name} (${v.accent})`, firstByteMs: fb });
          track('tts', { ok: true, provider: 'elevenlabs', fallback: false, firstMs: fb, chars: text.length });
          console.log(`[tts] elevenlabs ${v.name} ${text.length} chars, first byte ${fb} ms, ${bytes} bytes in ${Date.now() - t0} ms${ac.signal.aborted ? ' STOPPED' : ''}`);
          return res.end();
        }
      }
    } catch (e) {
      if (ac.signal.aborted) return res.end();
      providerError('elevenlabs', tm.signal.aborted ? 'timeout' : e, '/api/tts', tm.signal.aborted);
      reason = tm.signal.aborted ? `ElevenLabs gave no audio within ${FIRST_BYTE_TIMEOUT / 1000} s` : 'ElevenLabs could not be reached';
    } finally { clearTimeout(timer); }
  } else reason = 'ElevenLabs is not configured';
  // Fallback: Azure Nigerian English.
  if (!KEY || !REGION) { track('tts', { ok: false, provider: 'none', fallback: true, chars: text.length }); remember(rid, { provider: 'none', fallbackReason: reason }); res.writeHead(503); return res.end(`${reason}; Azure fallback not configured.`); }
  const pct = Math.round((Math.min(1.5, Math.max(0.5, rate)) - 1) * 100);
  const az = gender === 'male' ? 'en-NG-AbeoNeural' : 'en-NG-EzinneNeural';
  const ssml = `<speak version="1.0" xml:lang="en-NG"><voice name="${az}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${esc(text)}</prosody></voice></speak>`;
  const r = await fetch(AZURE_TTS_URL, { method: 'POST', signal: ac.signal, headers: { 'Ocp-Apim-Subscription-Key': KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'sabi-prototype' }, body: ssml }).catch(() => null);
  if (!r?.ok) { if (!ac.signal.aborted) providerError('azure', r ? r.status : 'network', '/api/tts'); track('tts', { ok: false, provider: 'azure', fallback: true, chars: text.length }); remember(rid, { provider: 'none', fallbackReason: reason }); res.writeHead(502); return res.end(`${reason}; Azure fallback failed too.`); }
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-sabi-voice': 'azure-fallback' });
  let fb = 0, bytes = 0;
  const parts = [];
  try { for await (const c of r.body) { parts.push(Buffer.from(c)); if (!fb) { fb = Date.now() - t0; remember(rid, { provider: 'azure', voice: `${az} (Nigerian English)`, firstByteMs: fb, fallbackReason: reason }); } bytes += c.length; res.write(c); } } catch { /* stopped */ }
  keepAudio(rid, parts, !ac.signal.aborted);
  track('tts', { ok: bytes > 0, provider: 'azure', fallback: true, firstMs: fb, chars: text.length });
  console.log(`[tts] azure fallback (${reason}) ${text.length} chars, first byte ${fb} ms, ${bytes} bytes`);
  return res.end();
}

const planWindows = new Map();
const PLAN_LIMIT = Number(process.env.SABI_PLAN_LIMIT) || 30;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.ico': 'image/x-icon' };

// Every answer's status is watched: 5xx → http_error (500 also → $error with the route pattern), 429 → rate_limited.
function watchResponse(res, url) {
  try {
    if (url.pathname === '/api/t') return;
    const writeHead = res.writeHead;
    res.writeHead = function (status, ...rest) {
      try {
        const code = Number(status);
        const route = routePattern(url.pathname);
        if (code === 429) track('rate_limited', { route });
        else if (code >= 500) {
          track('http_error', { route, status: code });
          if (code === 500 && !res.sabiErrorSent) {
            const err = res.sabiError || Object.assign(new Error(`HTTP 500 at ${route}`), { name: 'HttpError', stack: '' });
            captureError(err, { source: 'route', props: { route } });
            res.sabiErrorSent = true;
          }
        }
      } catch { /* never */ }
      return writeHead.call(this, status, ...rest);
    };
  } catch { /* never */ }
}

export async function requestHandler(req, res) {
  fromProxy(req); // through our own proxy: the visitor's address and the public host are put back first
  const url = new URL(req.url, 'http://local');
  watchResponse(res, url);
  try {
    if (await telemetryRoutes(req, res, url, { userOf: signedInUser })) return;
    if (!publicDemoLimit(req, res, url)) return;
    if (url.pathname.startsWith('/api/account') && await accountRoutes(req, res, url)) return;
    if (url.pathname.startsWith('/api/media') && await mediaRoutes(req, res, url)) return;
    if (url.pathname.startsWith('/api/live') && await liveRoutes(req, res, url, { readJson, chargeForClass, userOf: signedInUser })) return;
    if (url.pathname.startsWith('/api/helper') && await helperRoutes(req, res, url, { providers: PROVIDERS, streamProvider, readJson, chargeForClass, route: url.pathname })) return;
    if (url.pathname === '/api/explore/plan' && req.method === 'POST') {
      // The plan step before a class: gather material (cached for the class that follows) and ask for a short outline.
      // No credit is spent. Same-origin only; a light limit per client.
      const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
      const origin = req.headers.origin;
      if (origin) { let host = ''; try { host = new URL(String(origin)).host; } catch { /* bad origin */ } if (host !== req.headers.host) return json(403, { error: 'Use the Sabi website to plan a class.' }); }
      const key = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'visitor').split(',')[0];
      const now = Date.now();
      if (planWindows.size > 2000) for (const [k, v] of planWindows) if (v.until <= now) planWindows.delete(k);
      let w = planWindows.get(key); if (!w || w.until <= now) { w = { until: now + 3600000, n: 0 }; planWindows.set(key, w); }
      if (w.n >= PLAN_LIMIT) return json(429, { error: 'You have planned many classes this hour. Wait a little and try again.' });
      w.n++;
      let body;
      try { body = await readJson(req, 6000); } catch (e) { return json(e.message === 'too large' ? 413 : 400, { error: e.message === 'too large' ? 'That request is too long.' : 'That request could not be read.' }); }
      const p = planMessages(body);
      if (!p.topic) return json(400, { error: 'Please type what you want to learn.' });
      if (!PROVIDERS.length) return json(503, { error: 'Live teaching is not set up on this server.' });
      const started = Date.now();
      // gather and plan at the same time
      const gather = findSummary(p.topic).catch(() => null);
      let planned = null, planProvider = 'none';
      for (const provider of EXPLORE_PROVIDERS) {
        let text = '', tooLong = false, timedOut = false;
        const ac = new AbortController(); const timer = setTimeout(() => { timedOut = true; ac.abort(); }, 15000);
        try {
          await streamProvider({ ...provider, extra: { ...provider.extra, max_tokens: 400 } }, p.messages, ac.signal, (d) => { text += d; if (text.length > 4000) { tooLong = true; ac.abort(); } });
          planned = parsePlan(text);
        } catch (e) { planned = null; if (!tooLong) providerError(provider.name, e, '/api/explore/plan', timedOut); } finally { clearTimeout(timer); }
        if (planned) { planProvider = provider.name; break; }
      }
      track('explore_plan', { ok: Boolean(planned), ms: Date.now() - started, provider: planProvider });
      const summary = await gather;
      if (!planned) return json(502, { error: 'Sabi could not plan this class right now. Try again, or start the class without a plan.' });
      // warm a few likely pictures so the class finds them at once (best effort, bounded wait)
      const phrases = [topicQuery(p.topic), ...planned.plan.slice(0, 2).filter((h) => !/your turn/i.test(h))].filter(Boolean).slice(0, 3);
      const found = await Promise.race([Promise.allSettled(phrases.map((q) => findImage(q))), new Promise((ok) => setTimeout(() => ok([]), 3500))]);
      const pictures = Array.isArray(found) ? found.filter((r) => r.status === 'fulfilled' && r.value).length : 0;
      console.log(`[plan] ${planned.plan.length} scenes, ${pictures} pictures, source ${summary ? 'yes' : 'no'} in ${Date.now() - started} ms`);
      return json(200, { plan: planned.plan, about: planned.about, approach: planned.approach ?? (p.way !== 'auto' ? p.way : null), sources: summary ? [{ title: `Wikipedia: ${summary.title}`, url: summary.url }] : [], pictures });
    }
    if (url.pathname === '/api/explore' && req.method === 'POST') {
      // Class stream (NDJSON). Events: provider, sources {sources:[{title,url,credit?}]}, first, beat (a validated
      // class beat, pictures already resolved), fallback, done, error. See shared/diagram.mjs for the beat shape.
      const body = await readJson(req, 16000);
      const followUp = typeof body.question === 'string' && Boolean(body.question.trim());
      const { topic } = exploreMessages(body);
      if (!topic) { res.writeHead(400); return res.end('Please choose a topic.'); }
      if (!PROVIDERS.length) { res.writeHead(503); return res.end('Live teaching is not configured. Try the practice lesson.'); }
      // A new class costs one credit; a follow-up question in the same class is free.
      if (!(await chargeForClass(req, res, { topic, followUp })).ok) return;
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
      res.flushHeaders?.();
      const send = (type, data) => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify({ type, ...data }) + '\n'); };
      const ac = new AbortController();
      res.on('close', () => ac.abort());
      const started = Date.now(); let emitted = 0; let firstSent = false; let firstMs; let fellBack = false; let lastProvider = 'none';
      // Grounding: a short source summary for a new class. Best effort; the class never waits more than ~2.5 s.
      const reference = followUp ? null : await findSummary(topic).catch(() => null);
      if (reference) send('sources', { sources: [{ title: `Wikipedia: ${reference.title}`, url: reference.url }] });
      const { messages, approach: suggested, level, look, way, variety } = exploreMessages(body, { reference });
      for (const provider of EXPLORE_PROVIDERS) {
        if (ac.signal.aborted) break;
        let buffer = '';
        const state = createClassState({ followUp });
        // Pictures are looked up while the model keeps writing; beats are still sent in order.
        let chain = Promise.resolve();
        const pc = new AbortController();
        const abort = () => pc.abort(); ac.signal.addEventListener('abort', abort, { once: true });
        let idle = setTimeout(() => pc.abort(), 30000);
        const hardStop = setTimeout(() => pc.abort(), 150000);
        const emit = (line) => {
          if (emitted >= MAX_BEATS) return;
          const beat = beatLine(line, state);
          if (!beat) { const plan = !emitted && planLine(line); if (plan) { const approach = planApproach(line) ?? suggested; chain = chain.then(() => send('plan', { chapters: plan, approach, level, look, way, variety })); } return; }
          emitted++;
          const resolving = resolveBeatMedia(beat);
          chain = chain.then(async () => {
            const { credits } = await resolving;
            if (credits.length) send('sources', { sources: credits });
            if (!firstSent) { firstSent = true; firstMs = Date.now() - started; send('first', { ms: firstMs }); }
            send('beat', beat);
          });
        };
        lastProvider = provider.name;
        try {
          send('provider', { name: provider.name, model: provider.model });
          await streamProvider({ ...provider, extra: { ...provider.extra, max_tokens: 8000 } }, messages, pc.signal, (delta) => {
            clearTimeout(idle); idle = setTimeout(() => pc.abort(), 30000);
            buffer += delta;
            if (buffer.length > 64000) throw new Error('Explanation exceeded its limit');
            let nl;
            while ((nl = buffer.indexOf('\n')) >= 0) { emit(buffer.slice(0, nl)); buffer = buffer.slice(nl + 1); }
          });
          if (buffer.trim()) emit(buffer);
          await chain;
          if (!emitted) throw new Error('No valid teaching beats received');
          send('done', { provider: provider.name, model: provider.model, ms: Date.now() - started, blocked: 0, chapters: state.chapterCount, checks: state.checks });
          console.log(`[explore] ${provider.name} ${emitted} beats, ${state.chapterCount} chapters, ${state.checks} checks in ${Date.now() - started} ms`);
          track('explore_class', { ok: true, firstMs, ms: Date.now() - started, provider: provider.name, fallback: fellBack, beats: emitted });
          return res.end();
        } catch (e) {
          await chain.catch(() => {});
          if (!ac.signal.aborted && !/exceeded its limit|No valid teaching beats/.test(String(e?.message))) providerError(provider.name, e, '/api/explore', pc.signal.aborted);
          console.log(`[explore] ${provider.name} ${ac.signal.aborted ? 'stopped by learner' : `failed: ${String(e?.message ?? e).slice(0, 120)}`}`);
          if (emitted || ac.signal.aborted) break;
          fellBack = true;
          send('fallback', { from: provider.name, reason: 'The teacher is busy. Trying the backup.' });
        } finally { clearTimeout(idle); clearTimeout(hardStop); ac.signal.removeEventListener('abort', abort); }
      }
      track('explore_class', { ok: ac.signal.aborted && emitted > 0, firstMs, ms: Date.now() - started, provider: lastProvider, fallback: fellBack, beats: emitted });
      if (!res.destroyed && !res.writableEnded) { send('error', { message: emitted ? 'The explanation was interrupted. Ask Sabi to continue.' : 'The teacher could not answer right now. Try again, or open the practice lesson.' }); res.end(); }
      return;
    }
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); // no secrets here; lets the desktop helper check voice status
      return res.end(JSON.stringify({ accounts: accountsOpen(), live: liveReady(), primary: ELEVEN_KEY ? { provider: 'elevenlabs', model: ELEVEN_PRIMARY_MODEL, female: (({ name, accent }) => ({ name, accent }))(elVoice('female')), male: (({ name, accent }) => ({ name, accent }))(elVoice('male')) } : null, azure: Boolean(KEY && REGION), voice: VOICE, ai: PROVIDERS.map((p) => ({ name: p.name, model: p.model })), eleven: ELEVEN_KEY && SHOW_AUDITIONS ? Object.entries(ELEVEN_VOICES).map(([k, v]) => ({ key: k, name: v.name, accent: v.accent })) : [] }));
    }
    // AI tutor: streamed, sentence-validated replies as Server-Sent Events.
    if (url.pathname === '/api/tutor' && req.method === 'POST') {
      const body = await readJson(req, 16000);
      const question = String(body.question || '').slice(0, 500).trim();
      const stepId = String(body.stepId || '').slice(0, 40);
      const stepSay = String(body.stepSay || '').slice(0, 600);
      const boardCtx = String(body.board || '').slice(0, 300);
      const recentLog = (Array.isArray(body.log) ? body.log : []).slice(-6).map((m) => `${m.from === 'tutor' ? 'Sabi' : 'Learner'}: ${String(m.text).slice(0, 300)}`).join('\n');
      if (!question) { res.writeHead(400); return res.end('empty question'); }
      if (!PROVIDERS.length) { res.writeHead(503); return res.end('No AI provider configured on the server.'); }
      // Streamed beats (NDJSON): one JSON object per line. {type:'beat', say, ops} is shown + spoken immediately.
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', connection: 'keep-alive' });
      const send = (type, data) => res.write(JSON.stringify({ type, ...data }) + '\n');
      const ac = new AbortController();
      res.on('close', () => ac.abort());
      const messages = [{ role: 'system', content: systemPrompt({ stepId, stepSay, recentLog }) }, { role: 'user', content: boardCtx ? `${question}\n\n(The learner is pointing at this on the board: ${boardCtx})` : question }];
      const t0 = Date.now();
      let emitted = 0, blocked = 0, action = null;
      const handle = (sentence) => {
        const a = parseAction(sentence);
        if (a) { action = a; return; }
        const clean = sentence.replace(/[*_#`>]/g, '').trim();
        if (!clean) return;
        if (emitted >= 4) return;
        const v = checkSentence(clean, stepId);
        if (v.ok) { if (!emitted) send('first', { ms: Date.now() - t0 }); emitted++; send('beat', { say: clean, ops: [] }); }
        else {
          blocked++;
          send('blocked', { reason: v.reason });
          const rep = BLOCKED_REPLACEMENT[v.reason];
          if (rep && emitted < 4) { emitted++; send('beat', { say: rep, ops: [] }); }
        }
      };
      for (const p of PROVIDERS) {
        if (ac.signal.aborted) break;
        let buf = '';
        const pc = new AbortController();
        ac.signal.addEventListener('abort', () => pc.abort());
        const timer = setTimeout(() => pc.abort(new Error('timeout')), 20000);
        try {
          send('provider', { name: p.name, model: p.model });
          await streamProvider(p, messages, pc.signal, (t) => {
            buf += t;
            const [ss, rest] = takeSentences(buf); buf = rest;
            ss.forEach(handle);
          });
          if (buf.trim()) handle(buf.trim());
          clearTimeout(timer);
          if (!emitted) { send('beat', { say: "Sorry, I don't have a good answer for that. Try asking in another way.", ops: [] }); }
          const { ops } = validateOps(actionToOps(action), { stepId });
          if (ops.length) send('beat', { say: '', ops });
          send('wait', { type: 'answer' });
          send('done', { provider: p.name, model: p.model, ms: Date.now() - t0, blocked, action: action || 'none' });
          console.log(`[tutor] ${p.name} ${Date.now() - t0} ms, ${emitted} sentences, ${blocked} blocked, action ${action || 'none'}`);
          return res.end();
        } catch (e) {
          clearTimeout(timer);
          console.log(ac.signal.aborted ? `[tutor] ${p.name} stopped by learner` : `[tutor] ${p.name} failed: ${e.message}`);
          if (!ac.signal.aborted) providerError(p.name, e, '/api/tutor', pc.signal.aborted);
          if (emitted || ac.signal.aborted) break;
          send('fallback', { from: p.name, reason: String(e.message).slice(0, 120) });
        }
      }
      if (!res.writableEnded) { send('error', { message: emitted ? 'The AI stopped early.' : 'No AI provider answered.' }); res.end(); }
      return;
    }
    // ElevenLabs streaming TTS (optional, upbeat American voices).
    if (url.pathname === '/api/languages') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      return res.end(JSON.stringify({ yarn: YARN_KEY ? (yarnCache.error ? 'error' : 'configured') : 'no-key', candidates: { female: YARN_FEMALE, male: YARN_MALE }, realtime: Object.keys(ELEVEN_NG), languages: await languageMatrix() }));
    }
    if (url.pathname === '/api/yarn-health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ configured: Boolean(YARN_KEY), problem: yarnProblem }));
    }
    if (url.pathname === '/api/tts-yarn' && req.method === 'GET') {
      if (!YARN_KEY) { res.writeHead(503); return res.end('YarnGPT is not configured (no YARNGPT_API_KEY).'); }
      const lang = url.searchParams.get('lang') || 'en-NG';
      const voice = url.searchParams.get('voice') || '';
      const text = url.searchParams.get('text') || '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      if (text.replace(/\s/g, '').length < 20) { res.writeHead(422); return res.end('Too short for YarnGPT (minimum 20 characters).'); }
      const row = (await languageMatrix()).find((l) => l.code === lang);
      const ok = row && ['female', 'male', 'unstated'].some((g) => row.genders[g].voices.some((v) => v.provider === 'yarngpt' && v.id === voice));
      if (!ok) { res.writeHead(409); return res.end(`Voice ${voice} does not list ${lang}.`); }
      // English lesson text is spoken as written. Other languages use YarnGPT's machine translation (target_language),
      // which the UI labels as experimental and unreviewed. English is never substituted silently.
      const target = row.text === 'reviewed' ? null : YARN_TARGET[lang];
      if (row.text !== 'reviewed' && !target) { res.writeHead(409); return res.end(row.textNote); }
      const key = cacheKey('yarngpt', voice, lang, text);
      if (fs.existsSync(cachePath(key))) {
        const buf = fs.readFileSync(cachePath(key));
        res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-sabi-cache': 'hit', 'x-sabi-translation': target ? 'machine-unreviewed' : 'none' });
        console.log(`[tts-yarn] ${voice} ${lang} cache hit ${buf.length} bytes`);
        return res.end(buf);
      }
      // Remember uncached lines so `npm run tts:pregen -- --yes` can generate them once credits are available.
      try { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.appendFileSync(path.join(CACHE_DIR, 'misses.jsonl'), JSON.stringify({ voice, lang, text }) + '\n'); } catch { /* best effort */ }
      if (url.searchParams.get('cacheOnly') === '1') { res.writeHead(404); return res.end('not cached'); }
      const ac = new AbortController();
      res.on('close', () => ac.abort());
      const t0 = Date.now();
      let first = 0, bytes = 0, started = false, complete = true;
      const parts = [];
      const warns = new Set();
      // Sentence chunks are synthesised one at a time and their MP3 frames are concatenated. Playback starts after chunk 1.
      for (const chunk of splitSentences(text)) {
        if (ac.signal.aborted) break;
        let r;
        try { r = await yarnSerial(() => yarnFetch({ text: chunk, voice, output_format: 'mp3', ...(target ? { target_language: target } : {}) }, ac.signal)); }
        catch (e) { complete = false; if (ac.signal.aborted) break; throw e; }
        if (!r.ok) {
          const body = (await r.text().catch(() => '')).replace(/sk_[A-Za-z0-9._-]+/g, '[key]');
          console.log(`[tts-yarn] ${voice} ${lang} HTTP ${r.status} ${body.slice(0, 300)}`);
          complete = false;
          yarnProblem = r.status === 402 ? { code: 'QUOTA_EXCEEDED', message: 'YarnGPT is out of credits.' } : r.status === 429 ? { code: 'RATE_LIMITED', message: 'YarnGPT is busy (rate limited).' } : { code: `HTTP_${r.status}`, message: `YarnGPT failed (HTTP ${r.status}).` };
          if (!started) { res.writeHead(r.status === 402 ? 402 : r.status === 429 ? 429 : 502); return res.end(yarnProblem.message); }
          break;
        }
        const w = r.headers.get('x-synthesis-warning'); if (w) warns.add(w);
        if (!started) { res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-sabi-translation': target ? 'machine-unreviewed' : 'none' }); started = true; }
        try { for await (const c of r.body) { if (!first) first = Date.now() - t0; bytes += c.length; parts.push(Buffer.from(c)); res.write(c); } } catch { complete = false; break; }
      }
      if (complete && !ac.signal.aborted && bytes > 0) { yarnProblem = null; fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(cachePath(key), Buffer.concat(parts)); }
      console.log(`[tts-yarn] ${voice} ${lang}${target ? ' (MT)' : ''} ${text.length} chars, first byte ${first} ms, ${bytes} bytes in ${Date.now() - t0} ms${ac.signal.aborted ? ' CANCELLED' : ''}${warns.size ? ' warn=' + [...warns] : ''}`);
      return res.end();
    }
    if (url.pathname === '/api/warm') {
      // Pre-open TLS connections so the first real request skips the handshake. Spends no credits.
      const hosts = [ELEVEN_KEY && `${ELEVEN_BASE}/`, YARN_KEY && `${YARN_BASE}/`, KEY && REGION && `https://${REGION}.tts.speech.microsoft.com/`].filter(Boolean);
      const t0 = Date.now();
      await Promise.allSettled(hosts.map((h) => fetch(h, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.arrayBuffer())));
      // Connection warm-up is deliberately synthesis-free. Opening a lesson must not make a hidden paid call.
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ warmed: hosts.length, ms: Date.now() - t0 }));
    }
    if (url.pathname === '/api/tts-eleven' && req.method === 'GET') {
      const key = url.searchParams.get('voice');
      const ng = ELEVEN_NG[key];
      if (!ng && !SHOW_AUDITIONS) { res.writeHead(404); return res.end('ElevenLabs auditions are disabled.'); }
      const v = ng ?? ELEVEN_VOICES[key];
      const elLang = url.searchParams.get('lang') || 'en-NG';
      if (ng && elLang !== 'en-NG') { res.writeHead(409); return res.end('No translated lesson text for this language yet.'); }
      if (!ELEVEN_KEY || !v) { res.writeHead(503); return res.end('ElevenLabs is not configured.'); }
      const text = url.searchParams.get('text') || '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const speed = Math.min(1.2, Math.max(0.7, 1.02 * (Number(url.searchParams.get('rate')) || 1)));
      const t0 = Date.now();
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${v.id}/stream?output_format=mp3_44100_128`, {
        method: 'POST', signal: ac.signal,
        headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: ng ? (elLang === 'en-NG' ? ELEVEN_EN_MODEL : ELEVEN_MULTI_MODEL) : 'eleven_multilingual_v2', voice_settings: { stability: 0.38, similarity_boost: 0.75, style: 0.4, speed } }),
      });
      if (!r.ok) { const b = (await r.text().catch(() => '')).slice(0, 200); console.log(`[tts-eleven] HTTP ${r.status} ${b}`); res.writeHead(r.status === 402 || r.status === 401 ? r.status : 502); return res.end(r.status === 402 ? 'ElevenLabs needs a paid plan or more credits for this voice.' : `ElevenLabs failed with HTTP ${r.status}`); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      let first = 0, bytes = 0;
      for await (const chunk of r.body) { if (!first) first = Date.now() - t0; bytes += chunk.length; res.write(chunk); }
      console.log(`[tts-eleven] ${v.name} ${text.length} chars, first byte ${first} ms, ${bytes} bytes in ${Date.now() - t0} ms`);
      return res.end();
    }
    // Streaming variant: the browser starts playing MP3 while Azure is still synthesising.
    if (url.pathname === '/api/tts-stream' && req.method === 'GET') {
      if (!KEY || !REGION) { res.writeHead(503); return res.end('Azure Speech is not configured on the server (.env).'); }
      const text = url.searchParams.get('text') || '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const pct = Math.round((Math.min(1.5, Math.max(0.5, Number(url.searchParams.get('rate')) || 1)) - 1) * 100);
      const ssml = `<speak version="1.0" xml:lang="en-NG"><voice name="${azureVoiceParam(url.searchParams.get('voice'))}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${esc(text)}</prosody></voice></speak>`;
      const t0 = Date.now();
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const r = await fetch(`https://${encodeURIComponent(REGION)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST', signal: ac.signal,
        headers: { 'Ocp-Apim-Subscription-Key': KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'sabi-prototype' },
        body: ssml,
      });
      if (!r.ok) { res.writeHead(502); return res.end(`Azure TTS failed with HTTP ${r.status}`); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      let first = 0, bytes = 0;
      for await (const chunk of r.body) { if (!first) first = Date.now() - t0; bytes += chunk.length; res.write(chunk); }
      console.log(`[tts-stream] ${text.length} chars, first byte ${first} ms, ${bytes} bytes in ${Date.now() - t0} ms`);
      return res.end();
    }
    // PRIMARY voice: ElevenLabs English (flash), streamed straight through. GET for <audio src> progressive playback, POST for API use.
    // Fallback (error, 402, 429, or no first byte within 2.5 s): Azure en-NG-EzinneNeural in the same response.
    if (url.pathname === '/api/tts' && (req.method === 'GET' || req.method === 'POST')) {
      const q = req.method === 'POST' ? await readJson(req) : Object.fromEntries(url.searchParams);
      const text = typeof q.text === 'string' ? q.text : '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const gender = q.voice === 'male' ? 'male' : 'female';
      const rid = typeof q.rid === 'string' ? q.rid.slice(0, 40) : '';
      return primaryTts(req, res, { text, rate: Number(q.rate) || 1, gender, rid });
    }
    if (url.pathname.startsWith('/api/audio/')) {
      const rid = url.pathname.slice(11).replace(/\.mp3$/, '');
      const f = path.join(AUDIO_DIR, `${rid}.mp3`);
      if (!RID_OK.test(rid) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=86400' });
      return res.end(fs.readFileSync(f));
    }
    if (url.pathname === '/api/tts-info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(ttsInfo.get(url.searchParams.get('rid') || '') ?? null));
    }
    if (url.pathname === '/voice-sample.mp3') {
      const f = path.join(root, 'demo', 'sabi-nigerian-voice.mp3');
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end('no recorded sample'); }
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      return fs.createReadStream(f).pipe(res);
    }
    if (SERVE_DIST) {
      const dist = path.join(root, 'dist');
      if (/\.map$/i.test(url.pathname)) { res.writeHead(404); return res.end('not found'); } // source maps stay on the server
      let f = path.normalize(path.join(dist, url.pathname));
      if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error('[server]', e.message);
    if (e?.message !== 'too large' && !(e instanceof SyntaxError)) {
      res.sabiError = e;
      // an answer already under way cannot become a 500: report it here instead
      if (res.headersSent) { captureError(e, { source: 'route', props: { route: routePattern(url.pathname) } }); res.sabiErrorSent = true; }
    }
    if (!res.headersSent) { res.writeHead(e.message === 'too large' ? 413 : e instanceof SyntaxError ? 400 : 500); res.end(e.message === 'too large' ? 'Request is too large.' : e instanceof SyntaxError ? 'Invalid request.' : 'server error'); }
    else if (!res.writableEnded) res.end();
  } finally {
    await flushForRequest();
  }
}
export const server = http.createServer(requestHandler);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`Sabi API on http://127.0.0.1:${PORT} (azure ${KEY && REGION ? 'configured' : 'not configured'})${SERVE_DIST ? ' serving dist/' : ''}`));
}
