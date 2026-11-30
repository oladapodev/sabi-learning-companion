// LIVE YarnGPT check (uses a few YarnGPT credits). Key stays in the server.
// Usage: npm run build && node e2e/yarn-live.mjs      BAD_YARN=1 → proves English falls back to Azure, others to captions
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const PORT = 8792;
const env = { ...process.env, PORT: String(PORT) };
if (process.env.BAD_YARN) env.YARNGPT_API_KEY = 'invalid-for-fallback-test';
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env });
const out = []; srv.stdout.on('data', (d) => out.push(String(d)));
await new Promise((r) => srv.stdout.once('data', r));
const base = `http://127.0.0.1:${PORT}`;
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
try {
  if (!process.env.BAD_YARN) {
    // Concurrency: two parallel requests must both succeed (server queues them; no 429 to the client).
    const t0 = Date.now();
    const rs = await Promise.all(['Well done, you have recorded your first sale.', 'You are doing very well, keep going like this.'].map((t) => fetch(`${base}/api/tts-yarn?voice=jude&lang=en-NG&text=${encodeURIComponent(t)}`).then(async (r) => [r.status, (await r.arrayBuffer()).byteLength])));
    console.log('parallel:', rs, Date.now() - t0, 'ms'); assert.ok(rs.every(([s, n]) => s === 200 && n > 1000));
    // Cancel: abort mid-request, server must log CANCELLED and stay healthy.
    const ac = new AbortController();
    const pr = fetch(`${base}/api/tts-yarn?voice=mary&lang=en-NG&text=${encodeURIComponent('This is the first sentence of a longer narration. This is the second sentence, which keeps going. And here is a third sentence for good measure.')}`, { signal: ac.signal }).catch(() => 'aborted');
    setTimeout(() => ac.abort(), 1500); await pr; await new Promise((r) => setTimeout(r, 2500));
  }
  await p.goto(base + '/');
  await p.locator('details.settings summary').click();
  const langSel = p.getByLabel('Lesson language'); const voiceSel = p.getByLabel('Voice', { exact: true });
  console.log('languages:', await langSel.locator('option').allTextContents());
  for (const [lang, voice] of [['en-NG', 'yarn:mary'], ['en-NG', 'yarn:jude'], ['yo', 'yarn:mary'], ['ha', 'yarn:jude']]) {
    await langSel.selectOption(lang);
    if (await voiceSel.locator(`option[value="${voice}"]`).count()) await voiceSel.selectOption(voice);
    if (await p.getByRole('button', { name: '▶ Start lesson' }).count()) await p.getByRole('button', { name: '▶ Start lesson' }).click();
    else await p.getByRole('button', { name: 'Restart lesson' }).click();
    await p.waitForTimeout(12000);
    console.log(lang, voice, '->', (await p.locator('.status .pill').allTextContents()).join(' | '), '| note:', await p.locator('.warn-note').allTextContents(), '| notice:', await p.locator('.notice').allTextContents());
    await p.getByRole('button', { name: '■ Stop' }).click().catch(() => {});
  }
  console.log('server:\n' + out.join('').split('\n').filter((l) => /tts/.test(l)).join('\n'));
  console.log('YARN CHECK DONE');
} catch (e) { console.error('YARN CHECK FAILED', e.message, out.join('')); process.exitCode = 1; }
finally { await b.close(); srv.kill(); }
