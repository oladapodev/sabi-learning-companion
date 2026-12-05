// G7: the helper's log file (<userData>/helper.log): what goes in, what never does, and rotation at about 1 MB.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogFile, redact } = require('../lib/logfile.cjs');

test('G7: keys, file names, paths, e-mail addresses, web paths and long quoted words never reach the file', () => {
  assert.equal(redact('GROQ_API_KEY=gsk_abcdefghijklmnop1234 loaded'), 'GROQ_API_KEY=<secret> loaded');
  assert.equal(redact('provider key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX failed'), 'provider key <secret> failed');
  assert.equal(redact('Authorization: Bearer abc.def.ghi'), 'Authorization: <secret>');
  assert.equal(redact('brain unreachable http://127.0.0.1:8787/api/helper/lesson?q=secret'), 'brain unreachable http://127.0.0.1:8787');
  assert.equal(redact('task failed: Error at /home/dev/Documents/taxes/engine.cjs:12:3'), 'task failed: Error at <path>:12:3');
  assert.equal(redact('step 2 click Budget 2026.xlsx: observe 30'), 'step 2 click <file>: observe 30');
  assert.equal(redact('opened notes.txt'), 'opened <file>');
  assert.equal(redact('signed in as a.person@example.com'), 'signed in as <email>');
  assert.equal(redact(`said "${'my private sentence that is long enough '.repeat(2)}"`), 'said "…"');
  // what the log is for stays readable
  assert.equal(redact('[map] t3 text text "Insert" 431,54 42x14 conf 0.94'), '[map] t3 text text "Insert" 431,54 42x14 conf 0.94');
  assert.equal(redact('text reader ready in 575 ms (4.0.0_best_int)'), 'text reader ready in 575 ms (4.0.0_best_int)');
  assert.equal(redact('[look] picture of the LibreOffice Calc window only, because the list is poor: 1280x688 px'), '[look] picture of the LibreOffice Calc window only, because the list is poor: 1280x688 px');
});

test('G7: lines go to <dir>/helper.log with a time; at about 1 MB the file rotates to helper.log.1 (one old file kept)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-log-'));
  const lf = createLogFile({ dir, max: 400, now: () => new Date('2026-12-04T09:00:00Z') });
  assert.equal(lf.file, path.join(dir, 'helper.log'));
  lf.write('[task] start, mode teach');
  assert.equal(fs.readFileSync(lf.file, 'utf8'), '2026-12-04T09:00:00.000Z [task] start, mode teach\n');
  for (let i = 0; i < 20; i++) lf.write(`[ring] part ${i}: drawn at 1,2 3x4`);
  assert.ok(fs.existsSync(`${lf.file}.1`), 'rotated');
  assert.ok(fs.statSync(lf.file).size <= 400);
  for (let i = 0; i < 40; i++) lf.write(`[look] line ${i}`);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['helper.log', 'helper.log.1'], 'only one old file');
  // a log must never break the helper: an unwritable place is ignored
  createLogFile({ dir: path.join(lf.file, 'not-a-folder') }).write('x');
});

test('G7: main.cjs writes every log() line to the file and offers the log folder', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
  assert.match(src, /createLogFile\(\{ dir: USER \}\)/);
  assert.match(src, /const log = \(\.\.\.a\) => \{ console\.log\('\[sabi-helper\]', \.\.\.a\); logFile\.write\(\.\.\.a\); \};/);
  assert.match(src, /label: 'Open the log folder'/);
  assert.match(src, /case 'log\.open':/);
});

test('G7: the engine logs no words of the person: a task start says the mode only', async () => {
  const { createEngine } = require('../lib/engine.cjs');
  const { fakeDesktop, memSettings, memHistory } = require('./fakes.cjs');
  const logs = [];
  const desk = fakeDesktop();
  const engine = createEngine({ platform: 'linux', settings: memSettings({}), history: memHistory(), control: desk.control, reader: desk.reader, brain: { step: async () => ({ say: 'Done.', action: { type: 'done' }, taskId: 'T' }), lesson: async () => ({ error: 'no' }) }, log: (...a) => logs.push(a.join(' ')), emit: () => {} });
  await engine.call('task.start', { text: 'open Calculator and type my secret 4111 1111', mode: 'show' });
  await new Promise((r) => setTimeout(r, 300));
  engine.stop();
  assert.ok(logs.some((l) => /^\[task\] start, mode show$/.test(l)), logs.join('\n'));
  assert.ok(!logs.some((l) => /secret|4111/.test(l)), 'the task text is never logged');
});
