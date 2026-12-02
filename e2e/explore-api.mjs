// Real HTTP streaming against a local model stub. No paid provider calls.
import http from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const expected = Array.from({ length: 10 }, (_, i) => ({ say: `A spreadsheet organises information in rows and columns. Idea ${i + 1}.`, diagram: { title:'Cells', nodes:[{id:'cell',label:`Cell ${i + 1}`,column:0,row:0}], edges:[] } }));
const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  assert.ok(body.messages[0].content.includes('CANVAS EXPLANATION'));
  assert.equal(body.stream, true);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const beat of expected) {
    // Split inside a JSON string to exercise incomplete streamed lines.
    const text = JSON.stringify(beat) + '\n';
    for (const delta of [text.slice(0, 20), text.slice(20)]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(r => mock.listen(8816, '127.0.0.1', r));
const child = spawn('node', ['server/index.mjs'], { env: { ...process.env, PORT: '8817', GROQ_API_KEY: 'mock-only', GROQ_BASE_URL: 'http://127.0.0.1:8816', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', SABI_PUBLIC_DEMO: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
try {
  await new Promise((ok, bad) => { child.stdout.once('data', ok); child.once('exit', () => bad(new Error('API failed to start'))); });
  const r = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'Excel for a beginner' }) });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /ndjson/);
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  assert.equal(events.filter(e => e.type === 'beat').length, 8, 'beat budget enforced');
  assert.equal(events.filter(e => e.type === 'wait').length, 0, 'canvas explanation never gates on learner action');
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.find(e => e.type === 'beat').diagram.nodes[0].label, 'Cell 1');
  const empty = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: '{}' });
  assert.equal(empty.status, 400);
  const malformed = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: '{' });
  assert.equal(malformed.status, 400);
  const large = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: JSON.stringify({ topic: 'a'.repeat(17000) }) });
  assert.equal(large.status, 413);
  console.log('EXPLORE API PASSED: streaming, validated ops, 8-beat cap, no waits, input errors');
} finally { child.kill(); mock.close(); }
