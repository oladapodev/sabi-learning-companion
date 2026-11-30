// LIVE voice-selection check (uses a few ElevenLabs/Azure characters). Keys stay in the server.
// Usage: npm run build && node e2e/voices-live.mjs     BAD_ELEVEN=1 → proves fallback to Azure
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const PORT = 8790;
const env = { ...process.env, PORT: String(PORT), YARNGPT_API_KEY: '' }; // never spend YarnGPT credits here
if (process.env.BAD_ELEVEN) env.ELEVENLABS_API_KEY = 'invalid-for-fallback-test';
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env });
const out = []; srv.stdout.on('data', (d) => out.push(String(d)));
await new Promise((r) => srv.stdout.once('data', r));
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
try {
  await p.goto(`http://127.0.0.1:${PORT}/`);
  await p.locator('details.settings summary').click();
  const sel = p.locator('details.settings select').last();
  const opts = await sel.locator('option').allTextContents();
  console.log('options:', opts);
  assert.ok(opts.some((o) => /Jessica.*American.*not Nigerian/.test(o)) && opts.some((o) => /Liam.*American.*not Nigerian/.test(o)));
  for (const v of process.env.BAD_ELEVEN ? ['eleven-female'] : ['eleven-female', 'eleven-male']) {
    await sel.selectOption(v);
    if (!(await p.getByRole('button', { name: '▶ Start lesson' }).count())) { await p.getByRole('button', { name: 'Restart lesson' }).click(); }
    else await p.getByRole('button', { name: '▶ Start lesson' }).click();
    await p.waitForTimeout(6000);
    const pills = await p.locator('.status .pill').allTextContents();
    console.log(v, '->', pills.join(' | '), '| notice:', await p.locator('.notice').allTextContents());
    await p.getByRole('button', { name: '■ Stop' }).click().catch(() => {});
  }
  console.log('server:', out.join('').split('\n').filter((l) => /tts/.test(l)).join(' | '));
  console.log('VOICE CHECK DONE');
} catch (e) { console.error('VOICE CHECK FAILED', e.message); process.exitCode = 1; }
finally { await b.close(); srv.kill(); }
