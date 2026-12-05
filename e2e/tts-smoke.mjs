// REAL smoke test: ~3 ElevenLabs calls (warm-up "Okay." + 2 lesson lines). Reports first-audio latency measured in the browser.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const PORT = 8813;
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: String(PORT), YARNGPT_API_KEY: '' } });
const out = []; srv.stdout.on('data', (d) => out.push(String(d)));
await new Promise((r) => srv.stdout.once('data', r));
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage();
try {
  await p.goto(`http://127.0.0.1:${PORT}/`);
  await p.getByText(/ElevenLabs Jessica/).first().waitFor();
  await p.getByRole('button', { name: '▶ Start lesson' }).click();
  await p.locator('.pill.muted', { hasText: 'first audio' }).waitFor({ timeout: 10000 });
  console.log('female:', (await p.locator('.status .pill').allTextContents()).slice(2).join(' | '));
  await p.waitForTimeout(1500);
  await p.getByRole('button', { name: '♂ Male' }).click();
  await p.waitForTimeout(4000);
  console.log('male:', (await p.locator('.status .pill').allTextContents()).slice(2).join(' | '), '| notice:', await p.locator('.notice').allTextContents());
  await p.getByRole('button', { name: /Stop/ }).click().catch(() => {});
  console.log('server:\n' + out.join('').split('\n').filter((l) => l.startsWith('[tts')).join('\n'));
} finally { await b.close(); srv.kill(); }
