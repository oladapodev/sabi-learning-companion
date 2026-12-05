const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReplay, readReplay } = require('./replay.cjs');

test('replay appends JSON lines with relative time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-replay-'));
  let clock = 1000;
  const r = createReplay(dir, { now: () => clock });
  assert.match(path.basename(r.file), /^desktop-.*\.jsonl$/);
  assert.equal(fs.existsSync(r.file), false, 'file is created lazily');
  r.record('step', { index: 1, title: 'Type Yam in A2' });
  clock = 1500;
  r.record('caption', { text: 'Hello' });
  r.record('status', { status: 'turn' });
  r.record('status', { status: 'turn' });
  assert.equal(r.record('bogus', {}), false);
  const ev = readReplay(r.file);
  assert.deepEqual(ev.map((e) => e.kind), ['step', 'caption', 'status']);
  assert.equal(ev[0].t, 0);
  assert.equal(ev[1].t, 500);
  assert.equal(ev[1].payload.text, 'Hello');
});
