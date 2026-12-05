// Offline YarnGPT check against a local MOCK (spends no credits). Run by `npm run check`.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const MP3 = fs.readFileSync('e2e/fixtures/voice.mp3');
const state = { mode: 'ok', calls: 0, bodies: [] };
const voices = ['mary', 'jude', 'tayo'].map((n) => ({ name: n, display_name: n[0].toUpperCase() + n.slice(1), description: null, languages: ['english', 'pidgin', 'hausa', 'yoruba', 'igbo'] }));
const mock = http.createServer(async (req, res) => {
  if (req.headers.authorization !== 'Bearer mock-key') { res.writeHead(401); return res.end(); }
  if (req.url === '/api/v1/voices') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(voices)); }
  if (req.url === '/api/v1/streaming/conversation') {
    let b = ''; for await (const c of req) b += c;
    state.calls++; state.bodies.push(JSON.parse(b));
    if (state.mode === '402') { res.writeHead(402, { 'content-type': 'application/json' }); return res.end('{"error":{"code":"QUOTA_EXCEEDED"}}'); }
    if (state.mode === '429once') { state.mode = 'ok'; res.writeHead(429, { 'retry-after': '0' }); return res.end('{"error":{"code":"RATE_LIMITED"}}'); }
    res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end(MP3);
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-tts-'));
const PORT = 8793;
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(PORT), YARNGPT_API_KEY: 'mock-key', SABI_YARNGPT: '1', YARNGPT_BASE_URL: `http://127.0.0.1:${mock.address().port}`, SABI_TTS_CACHE: cache, ...(process.env.WITH_AZURE ? {} : { AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '' }), GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '' } });
const out = []; srv.stdout.on('data', (d) => out.push(String(d))); srv.stderr.on('data', (d) => out.push(String(d)));
await new Promise((r) => srv.stdout.once('data', r));
const base = `http://127.0.0.1:${PORT}`;
const tts = (t, lang = 'en-NG', voice = 'mary') => fetch(`${base}/api/tts-yarn?voice=${voice}&lang=${lang}&text=${encodeURIComponent(t)}`);
const ok = (...a) => console.log('✓', ...a);
let browser;
try {
  const T = 'Well done, you have recorded your first sale today.';
  let r = await tts(T); assert.equal(r.status, 200); await r.arrayBuffer(); assert.equal(state.calls, 1); ok('first request synthesised');
  r = await tts(T); assert.equal(r.headers.get('x-sabi-cache'), 'hit'); await r.arrayBuffer(); assert.equal(state.calls, 1); ok('second request served from cache, no upstream call');
  r = await fetch(`${base}/api/tts-yarn?voice=mary&lang=en-NG&cacheOnly=1&text=${encodeURIComponent('Something never generated before today.')}`); assert.equal(r.status, 404); assert.equal(state.calls, 1); ok('cacheOnly never calls upstream');
  state.mode = '429once'; r = await tts('A different sentence that is long enough to send.'); assert.equal(r.status, 200); await r.arrayBuffer(); ok('429 retried then succeeded');
  r = await tts('Short. Sentences. Get. Merged. Into. Bigger. Chunks. Okay.'); await r.arrayBuffer();
  assert.ok(state.bodies.at(-1).text.length >= 20); ok('short sentences merged (min 20 chars upstream)');
  r = await tts('E kaaro, this one goes through translation.', 'yo'); await r.arrayBuffer(); assert.equal(state.bodies.at(-1).target_language, 'yo'); ok('Yoruba uses labelled machine translation (target_language=yo)');
  const [a, b] = await Promise.all([tts('Parallel request number one, long enough.'), tts('Parallel request number two, long enough.')]);
  assert.equal(a.status, 200); assert.equal(b.status, 200); await a.arrayBuffer(); await b.arrayBuffer(); ok('parallel requests queued, both 200');
  state.mode = '402'; r = await tts('This request will hit the out of credits error.'); assert.equal(r.status, 402); assert.match(await r.text(), /out of credits/);
  const h = await (await fetch(`${base}/api/yarn-health`)).json(); assert.equal(h.problem.code, 'QUOTA_EXCEEDED'); ok('402 → QUOTA_EXCEEDED surfaced');

  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto(base + '/');
  await p.getByText(/YarnGPT Mary/).first().waitFor();
  ok('YarnGPT Mary is the default voice');
  await p.getByRole('button', { name: '▶ Start lesson' }).click();
  await p.locator('.notice').filter({ hasText: 'out of credits' }).waitFor({ timeout: 8000 });
  const notice = (await p.locator('.notice').allTextContents()).join(' ');
  assert.match(notice, process.env.WITH_AZURE ? /YarnGPT is out of credits\. Switched to the Azure voice \(Nigerian English\)/ : /YarnGPT is out of credits\. Switched to captions\./);
  ok('UI notice:', notice.trim());
  assert.ok(await p.locator('.msg.tutor').count() > 0); ok('lesson text still shown, learner not blocked');
  const w = await (await fetch(`${base}/api/warm`)).json(); assert.equal(typeof w.warmed, 'number'); ok('warm-up endpoint', JSON.stringify(w));
  assert.equal(state.calls >= 1, true);
  console.log('YARN MOCK CHECKS PASSED');
} catch (e) { console.error('YARN MOCK FAILED', e.message, '\n' + out.join('')); process.exitCode = 1; }
finally { await browser?.close(); srv.kill(); mock.close(); fs.rmSync(cache, { recursive: true, force: true }); }
