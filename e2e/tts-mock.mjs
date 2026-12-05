// Offline check of the primary voice path (ElevenLabs English → Azure en-NG fallback) against local MOCKS. 0 credits.
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const MP3 = fs.readFileSync('e2e/fixtures/voice.mp3');
const st = { mode: 'ok', el: [], az: 0, closed: 0 };
const mock = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.method === 'HEAD') { res.writeHead(200); return res.end(); }
  const m = req.url.match(/^\/v1\/text-to-speech\/([^/]+)\/stream/);
  if (m) {
    assert.equal(req.headers['xi-api-key'], 'mock-el');
    st.el.push({ id: m[1], body: JSON.parse(b) });
    if (st.mode === '402') { res.writeHead(402); return res.end('{"detail":{"status":"paid_plan_required"}}'); }
    if (st.mode === '429') { res.writeHead(429); return res.end('{}'); }
    if (st.mode === 'slow') { await new Promise((r) => setTimeout(r, 3200)); if (res.destroyed) return; }
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    if (st.mode === 'trickle') { // long stream so barge-in can cut it
      res.on('close', () => st.closed++);
      for (let i = 0; i < MP3.length && !res.destroyed; i += 2048) { res.write(MP3.subarray(i, i + 2048)); await new Promise((r) => setTimeout(r, 120)); }
      return res.end();
    }
    return res.end(MP3);
  }
  if (req.url === '/cognitiveservices/v1') { st.az++; assert.equal(req.headers['ocp-apim-subscription-key'], 'mock-az'); res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end(MP3); }
  res.writeHead(404); res.end();
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const M = `http://127.0.0.1:${mock.address().port}`;
const start = (port, extra = {}) => new Promise((resolve) => {
  const p = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(port), ELEVENLABS_API_KEY: 'mock-el', ELEVENLABS_BASE_URL: M, AZURE_SPEECH_KEY: 'mock-az', AZURE_SPEECH_REGION: 'mock', AZURE_TTS_BASE_URL: M, ELEVENLABS_VOICE_FEMALE: '', ELEVENLABS_VOICE_MALE: '', YARNGPT_API_KEY: '', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ...extra } });
  p.out = []; p.stdout.on('data', (d) => p.out.push(String(d))); p.stderr.on('data', (d) => p.out.push(String(d)));
  p.stdout.once('data', () => resolve(p)); p.once('exit', (c) => { if (p.killed) return; console.error('server exited', c, p.out.join('')); srv?.kill?.(); srv2?.kill?.(); process.exit(1); });
});
const ok = (...a) => console.log('✓', ...a);
const srv = await start(8811); const base = 'http://127.0.0.1:8811';
let browser, srv2;
const tts = async (q) => { const r = await fetch(`${base}/api/tts?${new URLSearchParams(q)}`); const n = (await r.arrayBuffer()).byteLength; const info = q.rid ? await (await fetch(`${base}/api/tts-info?rid=${q.rid}`)).json() : null; return { status: r.status, voice: r.headers.get('x-sabi-voice'), n, info }; };
try {
  let r = await tts({ text: 'Hello, let us record your sale.', rid: 'a1' });
  assert.equal(r.voice, 'elevenlabs'); assert.equal(st.el.at(-1).id, 'cgSgspJ2msm6clMCkdW9'); assert.equal(st.el.at(-1).body.model_id, 'eleven_flash_v2_5'); assert.equal(r.info.provider, 'elevenlabs');
  ok('female → Jessica, eleven_flash_v2_5, streamed', r.n, 'bytes');
  r = await tts({ text: 'Hello again.', voice: 'male', rid: 'a2' }); assert.equal(st.el.at(-1).id, 'TX3LPaxmHKxFdv7VOQHJ'); ok('male → Liam');
  const pr = await fetch(`${base}/api/tts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Posted text works too.', voice: 'female' }) });
  assert.equal(pr.status, 200); assert.equal(pr.headers.get('x-sabi-voice'), 'elevenlabs'); await pr.arrayBuffer(); ok('POST /api/tts streams');
  for (const mode of ['402', '429', 'slow']) {
    st.mode = mode; const az0 = st.az; const t0 = Date.now();
    r = await tts({ text: 'Fallback please.', rid: `f${mode}` });
    assert.equal(r.voice, 'azure-fallback'); assert.equal(st.az, az0 + 1); assert.equal(r.info.provider, 'azure'); assert.ok(r.info.fallbackReason);
    ok(`${mode} → Azure en-NG fallback in ${Date.now() - t0} ms:`, r.info.fallbackReason);
  }
  st.mode = 'ok';
  srv2 = await start(8812, { ELEVENLABS_VOICE_FEMALE: 'yvZYgGQRqLg9Q8UIL7VX', ELEVENLABS_VOICE_MALE: 'FwuHn0Eo7p0DRprtUd4I' });
  const s2 = await (await fetch('http://127.0.0.1:8812/api/status')).json();
  assert.equal(s2.primary.female.name, 'Ifeoma'); assert.equal(s2.primary.female.accent, 'Nigerian English'); assert.equal(s2.primary.male.name, 'Chinedu');
  await (await fetch('http://127.0.0.1:8812/api/tts?text=Swap%20check.&voice=male')).arrayBuffer(); assert.equal(st.el.at(-1).id, 'FwuHn0Eo7p0DRprtUd4I');
  ok('env-only swap to Ifeoma/Chinedu (Nigerian English), no code change'); srv2.kill();
  assert.ok(!JSON.stringify(s2).includes('mock-el')); ok('status never exposes the key');

  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  // a learner who has finished the first-time questions and starts classes without the plan screen
  await p.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });
  // the voice and its accent are named on the Account page
  await p.goto(base + '/#/account');
  await p.getByText('Jessica, American English').first().waitFor(); ok('voice sample labels its accent');
  await p.goto(base + '/#/');
  await p.getByRole('button', { name: 'Start lesson', exact: true }).click();
  await p.waitForFunction(() => window.__sabiFirstAudioMs != null, null, { timeout: 8000 });
  ok('first audio starts in new canvas UI');
  const langs = await p.getByLabel('Language', { exact: true }).locator('option').allTextContents();
  assert.equal(langs.filter(l => /soon/.test(l)).length, 4); ok('other languages marked coming soon');
  await p.getByRole('radio', { name: 'Male voice', exact: true }).click();
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Message Sabi', exact: true }).count();
  // Repeat is exposed after the intro, so use a contextual question to trigger a new male clip.
  await p.getByLabel('Message Sabi').fill('What will I learn?'); await p.getByLabel('Message Sabi').press('Enter');
  await p.waitForTimeout(1200); assert.equal(st.el.at(-1).id, 'TX3LPaxmHKxFdv7VOQHJ'); ok('gender toggle → Liam');
  st.mode = '402'; await p.keyboard.press('Escape');
  await p.getByLabel('Message Sabi').fill('What is a sales book?'); await p.getByLabel('Message Sabi').press('Enter');
  await p.locator('.toast', { hasText: 'backup Nigerian English' }).waitFor({ timeout: 8000 }); ok('fallback explained in plain language');
  st.mode = 'trickle'; await p.keyboard.press('Escape'); const c0 = st.closed;
  await p.getByLabel('Message Sabi').fill('What is revenue?'); await p.getByLabel('Message Sabi').press('Enter');
  await p.waitForTimeout(700); await p.keyboard.press('Escape'); await p.waitForTimeout(800);
  assert.ok(st.closed > c0); ok('barge-in stopped the audio stream');
  console.log('TTS MOCK CHECKS PASSED');
} catch (e) { console.error('TTS MOCK FAILED', e.message, '\n' + srv.out.join('')); process.exitCode = 1; }
finally { await browser?.close(); srv.kill(); srv2?.kill(); mock.close(); }
