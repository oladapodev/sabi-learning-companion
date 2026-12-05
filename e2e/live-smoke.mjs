// Explicit live smoke: at most one tutor request and one TTS request. Never prints keys or provider bodies.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const port = 8819, base = `http://127.0.0.1:${port}`;
const server = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
await new Promise((resolve, reject) => { server.stdout.once('data', resolve); server.once('exit', () => reject(new Error('Live smoke server failed to start'))); });
const result = { date: new Date().toISOString(), ai: null, voice: null };
let browser;
try {
  const status = await (await fetch(`${base}/api/status`)).json();
  if (status.ai?.length) {
    const start = performance.now(); let first = null, done = null, error = null;
    const response = await fetch(`${base}/api/tutor`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'What is a sales book? Answer in one short sentence.', stepId: 'intro', stepSay: 'Shall we start?', log: [] }), signal: AbortSignal.timeout(20000) });
    if (response.ok) { let pending = ''; for await (const chunk of response.body) { pending += new TextDecoder().decode(chunk); let newline; while ((newline = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, newline); pending = pending.slice(newline + 1); try { const event = JSON.parse(line); if (event.type === 'beat' && first == null) first = Math.round(performance.now() - start); if (event.type === 'done') done = event.provider; if (event.type === 'error') error = event.message; } catch {} } } }
    result.ai = { http: response.status, firstBeatMs: first, provider: done, error };
  } else result.ai = { blocker: 'No live AI provider configured' };
  if (status.primary || status.azure) {
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage();
    await page.route('**/api/warm*', route => route.fulfill({ json: { ok: true } }));
    await page.goto(base);
    result.voice = await page.evaluate(async () => {
      const rid = `smoke${Date.now()}`, start = performance.now(), audio = new Audio(`/api/tts?text=Hello.%20Let%20us%20learn%20together.&rid=${rid}`);
      const outcome = await new Promise(resolve => { const timer = setTimeout(() => { audio.pause(); resolve({ blocker: 'Voice did not start within 15 seconds' }); }, 15000); audio.onplaying = () => { clearTimeout(timer); resolve({ firstAudioMs: Math.round(performance.now() - start) }); }; audio.onerror = () => { clearTimeout(timer); resolve({ blocker: 'Voice request or playback failed' }); }; audio.play().catch(() => { clearTimeout(timer); resolve({ blocker: 'Browser could not play voice' }); }); });
      // Allow the short clip to finish so its cache is complete. No extra synthesis call.
      await new Promise(resolve => setTimeout(resolve, 2000)); audio.pause();
      const info = await fetch(`/api/tts-info?rid=${rid}`).then(r => r.json()).catch(() => null);
      return { ...outcome, provider: info?.provider, firstByteMs: info?.firstByteMs, fallbackReason: info?.fallbackReason };
    });
  } else result.voice = { blocker: 'No voice provider configured' };
} catch (e) { result.error = e instanceof Error ? e.message : 'Live smoke failed'; }
finally { await browser?.close(); server.kill(); }
await fs.writeFile('design/screens/live-smoke.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
