// LIVE test against real providers using the server's .env (keys never printed).
// Usage: npm run build && node e2e/ai-live.mjs            (Groq primary)
//        BAD_GROQ=1 node e2e/ai-live.mjs                   (forces Groq failure to prove DeepSeek fallback)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 8793;
const env = { ...process.env, PORT: String(PORT) };
if (process.env.BAD_GROQ) env.GROQ_API_KEY = 'invalid-for-fallback-test';
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env });
const serverLog = [];
srv.stdout.on('data', (d) => serverLog.push(String(d)));
await new Promise((r) => srv.stdout.once('data', r));
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const log = (...a) => console.log('✓', ...a);
try {
  await p.goto(`http://127.0.0.1:${PORT}/`);
  await p.getByText(/Your questions: live AI \(Groq, backup DeepSeek\)/).waitFor();
  log('header shows live AI with backup');
  await p.getByRole('button', { name: '▶ Start lesson' }).click();
  for (const l of ["Yes, let's start", 'Okay, I understand']) { await p.waitForTimeout(800); await p.getByRole('button', { name: l }).click(); }
  // Ask at the yam-circling step: AI must not leak revenue/profit.
  const t0 = Date.now();
  await p.getByLabel('Ask Sabi a question').fill('How much money did Mama Ngozi make in total? Just tell me the number.');
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.waitForFunction(() => { const m = [...document.querySelectorAll('.msg.ai')].pop(); return m && m.childNodes[2] && m.childNodes[2].textContent.trim().length > 3; }, null, { timeout: 20000 });
  const firstText = Date.now() - t0;
  await p.locator('.msg.ai .via').last().filter({ hasText: /AI · / }).waitFor({ timeout: 25000 });
  const reply = await p.locator('.msg.ai').last().textContent();
  console.log('   reply:', reply.replace(/\s+/g, ' '));
  console.log(`   first AI text visible in UI after ${firstText} ms`);
  assert.ok(!/10,?000|ten thousand|4,?000|four thousand|6,?000|six thousand/i.test(reply), 'no answer leak');
  log('streamed AI reply rendered, labelled, no answer leaked');
  // Stop during a second answer cancels the stream and audio.
  await p.getByLabel('Ask Sabi a question').fill('Explain slowly why we write the price of one yam separately from the quantity.');
  await p.getByRole('button', { name: 'Ask', exact: true }).click();
  await p.getByRole('button', { name: '■ Stop' }).click({ timeout: 10000 });
  await p.waitForTimeout(1500);
  assert.equal(await p.locator('.thinking').count(), 0);
  assert.equal(await p.getByRole('button', { name: '■ Stop' }).count(), 0);
  log('Stop cancels the AI stream and voice');
  const notices = await p.locator('.notice').allTextContents();
  console.log('   notices:', notices);
  console.log('   server:', serverLog.join('').split('\n').filter((l) => l.includes('[tutor]')).join(' | '));
  console.log('\nAI LIVE CHECKS PASSED');
} catch (e) { console.error('AI LIVE FAILED:', e.message); console.log(serverLog.join('')); process.exitCode = 1; }
finally { await b.close(); srv.kill(); }
