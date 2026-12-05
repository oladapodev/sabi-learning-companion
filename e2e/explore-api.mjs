// Real HTTP streaming against a local model stub. No paid provider calls, no picture lookups.
import http from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const beat = (i) => ({ chapter: i < 8 ? 'What is a *cell*?' : 'Your *turn*', ...(i === 0 ? { field: 'computer', layout: 'steps' } : {}), ...(i === 3 ? { show: ['row'] } : {}), say: `A spreadsheet keeps information in rows and columns. Idea ${i + 1}.`, add: { nodes: [i === 3 ? { id: 'grid', kind: 'diagram', shape: 'tree', nodes: [{ id: 'sheet', label: 'Sheet', draw: 'file' }, { id: 'row', label: 'Row' }, { id: 'col', label: 'Column' }] } : i === 2 ? { id: 'pc', kind: 'draw', draw: 'laptops', count: 3, label: 'Three laptops' } : { id: `cell${i}`, kind: i === 1 ? 'person' : 'point', label: i === 1 ? 'Kemi' : `Cell ${i + 1}`, detail: i === 1 ? 'Keeps the shop list.' : 'One box holds one value.', look: 'girl', ...(i < 8 ? { step: i + 1 } : {}) }] }, ...(i === 9 ? { check: { question: 'What does a cell hold?', options: ['One value', 'A whole sheet', 'A chart'], answer: 0, explain: 'A cell is one box in the grid. It holds one value.' } } : {}) });
const expected = [{ plan: ['What is a *cell*?', 'Your *turn*'], approach: 'howto' }, ...Array.from({ length: 18 }, (_, i) => beat(i))];
const promptChecks = [], planPrompts = [], classPrompts = [];
const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  if (body.messages[0].content.startsWith('You plan a short class')) {
    planPrompts.push(body.messages[0].content);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const text = JSON.stringify({ plan: ['What a *cell* is', 'How cells hold numbers', 'Your turn'], about: 'We will see how a spreadsheet cell holds one value.', approach: 'howto' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Here: ' + text } }] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  classPrompts.push(body.messages[0].content);
  // checked after the run, so a failed check never leaves the API process behind
  promptChecks.push(body.messages[0].content.includes('HOW YOU TALK') && body.messages[0].content.includes('LEVEL: VERY SIMPLE') && body.messages[0].content.includes('THE LEARNER ASKED FOR PICTURES AND DIAGRAMS') && body.messages[0].content.includes('THE LEARNER CHOSE THIS WAY: HOWTO') && body.stream === true);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const line of expected) {
    // Split inside a JSON string to exercise incomplete streamed lines.
    const text = JSON.stringify(line) + '\n';
    for (const delta of [text.slice(0, 20), text.slice(20)]) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
  }
  res.end('data: [DONE]\n\n');
});
await new Promise(r => mock.listen(8816, '127.0.0.1', r));
const child = spawn('node', ['server/index.mjs'], { env: { ...process.env, SABI_TELEMETRY: 'off', PORT: '8817', GROQ_API_KEY: 'mock-only', GROQ_BASE_URL: 'http://127.0.0.1:8816', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '', SABI_PUBLIC_DEMO: '', SABI_MEDIA: 'off', SABI_PLAN_LIMIT: '4' }, stdio: ['ignore', 'pipe', 'pipe'] });
try {
  await new Promise((ok, bad) => { child.stdout.once('data', ok); child.once('exit', () => bad(new Error('API failed to start'))); });
  const r = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'Excel for a beginner', level: 'easy', look: 'visual', way: 'howto', outline: ['What a cell is', 'Your turn'], note: 'Use a shop list', learner: { name: 'Tobi', age: '10-13', reads: 'little' } }) });
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /ndjson/);
  const events = (await r.text()).trim().split('\n').map(JSON.parse);
  const beats = events.filter(e => e.type === 'beat');
  assert.deepEqual(promptChecks, [true], 'the prompt has the teaching rules and the level');
  assert.ok(classPrompts[0].includes('THE LEARNER AGREED TO THIS PLAN') && classPrompts[0].includes('1. What a cell is 2. Your turn'), 'the class follows the agreed outline');
  assert.ok(classPrompts[0].includes('"Use a shop list"') && classPrompts[0].includes('THE LEARNER: about 10 to 13 years old, reads a little. Their name is Tobi.'), 'the wishes and the learner reach the prompt');
  assert.equal(beats.length, 14, 'beat budget enforced');
  const plan = events.find(e => e.type === 'plan');
  assert.deepEqual({ ...plan, variety: undefined }, { type: 'plan', chapters: ['What is a cell?', 'Your turn'], approach: 'howto', level: 'easy', look: 'visual', way: 'howto', variety: undefined }, 'plan, approach, level, look and way forwarded');
  assert.equal(plan.variety.length, 3, 'three suggested visual kinds');
  assert.equal(events.filter(e => e.type === 'wait').length, 0, 'the stream never gates; checks are answered in the app');
  assert.equal(events.at(-1).type, 'done');
  assert.equal(beats[0].chapter, 'What is a *cell*?', 'the key word mark is kept for the board');
  assert.equal(beats[0].layout, 'steps'); assert.equal(beats[0].field, 'computer'); assert.equal(beats[0].newChapter, true);
  assert.equal(beats[1].nodes[0].kind, 'person'); assert.equal(beats[1].nodes[0].look, 'girl');
  assert.ok(beats.every(b => b.nodes.length === 1 && !b.notes), 'blocks carry their written point; no notes field');
  assert.deepEqual([beats[2].nodes[0].kind, beats[2].nodes[0].draw, beats[2].nodes[0].count], ['draw', 'laptop', 3], 'drawings come from the library, plurals included');
  assert.equal(beats[8].newChapter, true, 'a new heading starts a new scene');
  assert.ok(beats[9].check && beats[9].check.options.length === 3);
  const grid = beats[3].nodes[0];
  assert.equal(grid.kind, 'diagram'); assert.equal(grid.graph.shape, 'tree'); assert.deepEqual(beats[3].show, ['row'], 'a diagram and the tile a beat talks about');
  // the plan step: no credit, a short JSON outline, the material gathered on the way
  const planRes = await fetch('http://127.0.0.1:8817/api/explore/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: 'Excel for a beginner', level: 'easy', look: 'visual', way: 'howto', note: 'Shorter please', previous: ['A', 'B'] }) });
  assert.equal(planRes.status, 200);
  const pj = await planRes.json();
  assert.deepEqual(Object.keys(pj).sort(), ['about', 'approach', 'pictures', 'plan', 'sources']);
  assert.deepEqual(pj.plan, ['What a cell is', 'How cells hold numbers', 'Your turn'], 'plain headings, no * marks');
  assert.equal(pj.approach, 'howto'); assert.equal(typeof pj.pictures, 'number'); assert.ok(Array.isArray(pj.sources));
  assert.ok(planPrompts[0].includes('"Shorter please"') && planPrompts[0].includes('Your last outline was: 1. A 2. B'));
  const foreign = await fetch('http://127.0.0.1:8817/api/explore/plan', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.test' }, body: JSON.stringify({ topic: 'x' }) });
  assert.equal(foreign.status, 403); assert.ok((await foreign.json()).error);
  const noTopic = await fetch('http://127.0.0.1:8817/api/explore/plan', { method: 'POST', body: '{}' });
  assert.equal(noTopic.status, 400); assert.equal((await noTopic.json()).error, 'Please type what you want to learn.');
  const broken = await fetch('http://127.0.0.1:8817/api/explore/plan', { method: 'POST', body: '{' });
  assert.equal(broken.status, 400);
  let limited = 0;
  for (let i = 0; i < 4; i++) { const r2 = await fetch('http://127.0.0.1:8817/api/explore/plan', { method: 'POST', body: JSON.stringify({ topic: 'Rain' }) }); if (r2.status === 429) limited++; }
  assert.ok(limited >= 1, 'a light limit per client');
  const empty = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: '{}' });
  assert.equal(empty.status, 400);
  const malformed = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: '{' });
  assert.equal(malformed.status, 400);
  const large = await fetch('http://127.0.0.1:8817/api/explore', { method: 'POST', body: JSON.stringify({ topic: 'a'.repeat(17000) }) });
  assert.equal(large.status, 413);
  const media = await fetch('http://127.0.0.1:8817/api/media/image?q=https://evil.test/a.png');
  assert.equal(media.status, 400, 'picture search refuses URLs');
  console.log('EXPLORE API PASSED: plan step (outline, limits, same-origin), class following the outline, diagrams with show, open-board beats, plan with approach and level, scenes, person, check, 14-beat cap, no waits, input errors');
} finally { child.kill(); mock.close(); }
