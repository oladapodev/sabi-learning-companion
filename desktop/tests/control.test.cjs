// The real control helper (native/linux_control.py) in DRY mode: the JSON-lines protocol, the dry log (typed text
// only as a length), pictures from a file with crop, zoom and masks. Nothing is sent to the real desktop.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createControl } = require('../lib/control.cjs');

const linux = process.platform === 'linux';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabi-control-'));
const shotFile = path.join(dir, 'screen.png'), logFile = path.join(dir, 'dry.jsonl');
// a 400 x 200 picture: left half white, right half black, a red square at 300,50 (40 x 40)
if (linux) execFileSync('python3', ['-c', `
from PIL import Image, ImageDraw
im = Image.new('RGB', (400, 200), (255, 255, 255)); d = ImageDraw.Draw(im)
d.rectangle([200, 0, 399, 199], fill=(0, 0, 0)); d.rectangle([300, 50, 339, 89], fill=(255, 0, 0))
im.save('${shotFile}')`]);
const control = linux ? createControl({ env: { ...process.env, SABI_DRY: '1', SABI_DRY_SHOT: shotFile, SABI_DRY_LOG: logFile } }) : null;
const events = [];
control?.events.on('dry', (m) => events.push(m.action));

test('ping, session and the installed apps', { skip: !linux }, async () => {
  const p = await control.ping();
  assert.equal(p.ok, true); assert.equal(p.dry, true); assert.equal(p.path, 'dry');
  const s = await control.startSession(path.join(dir, 'token'));
  assert.equal(s.status, 'ok'); assert.equal(control.info.status, 'ok');
  const a = await control.apps();
  assert.equal(a.ok, true);
  assert.ok(Array.isArray(a.apps) && a.apps.every((x) => typeof x.id === 'string' && typeof x.name === 'string'));
});

test('input is logged, not sent; typed text appears only as a length', { skip: !linux }, async () => {
  for (const r of [await control.launch('org.gnome.Calculator.desktop'), await control.click(10, 20), await control.double(5, 5), await control.key('Ctrl+S'), await control.type('secret words'), await control.scroll(3, 100, 100), await control.drag(1, 2, 3, 4), await control.releaseAll()]) {
    assert.equal(r.ok, true); assert.equal(r.dry, true);
  }
  const bad = await control.key('Hyper+Q');
  assert.equal(bad.ok, false);
  const log = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(log.map((l) => l.type), ['launch', 'click', 'double', 'key', 'type', 'scroll', 'drag', 'release_all']);
  assert.equal(log[0].id, 'org.gnome.Calculator.desktop');
  assert.deepEqual([log[1].x, log[1].y], [10, 20]);
  const typed = log.find((l) => l.type === 'type');
  assert.equal(typed.text, null); assert.equal(typed.chars, 12);
  assert.ok(!fs.readFileSync(logFile, 'utf8').includes('secret'));
  assert.equal(events.find((e) => e.type === 'type').text, 'secret words', 'the dry event (in memory) carries the text for the pretend desktop');
});

test('pictures: size, crop with zoom from the same frame, masks', { skip: !linux }, async () => {
  const s = await control.shot({ maxWidth: 200 });
  assert.equal(s.ok, true);
  assert.deepEqual([s.w, s.h], [200, 100]);
  assert.deepEqual(s.monitor, { w: 400, h: 200 });
  assert.equal(s.sig.length, 256);
  const c = await control.shot({ crop: { x: 290, y: 40, w: 60, h: 60 }, reuse: true, maxWidth: 240, upscale: true });
  assert.deepEqual([c.w, c.h], [240, 240]);
  assert.deepEqual(c.region, { x: 290, y: 40, w: 60, h: 60 });
  // a masked picture: the white half becomes black
  const m = await control.shot({ maxWidth: 400, mask: [{ x: 0, y: 0, w: 200, h: 200 }] });
  const plain = await control.shot({ maxWidth: 400 });
  const mean = (sig) => sig.reduce((a, b) => a + b, 0) / sig.length;
  assert.ok(mean(m.sig) < mean(plain.sig) - 60, `${mean(m.sig)} vs ${mean(plain.sig)}`);
});

test('the shot path is fast enough', { skip: !linux }, async () => {
  const times = [];
  for (let i = 0; i < 5; i++) { const t0 = Date.now(); const s = await control.shot({ maxWidth: 1280 }); assert.ok(s.ok); times.push(Date.now() - t0); }
  times.sort((a, b) => a - b);
  assert.ok(times[2] < 150, `median ${times[2]} ms`);
});

test.after(() => { control?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
