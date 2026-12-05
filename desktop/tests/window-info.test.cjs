const { createHash } = require('node:crypto');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { locate } = require('../lib/window-info.cjs');
test('matches PID and title, corrects the decoration offset, and rejects a covered target', () => {
  const target = { pid: 42, title: 'Files', frame: [-8, -8, 816, 616], rect: { x: 20, y: 40, w: 30, h: 20 } };
  const window = { pid: 42, titleHash: createHash('sha256').update('Files').digest('hex'), frame: [-900, 40, 800, 600], buffer: [-908, 32, 816, 616], stack: 2 };
  assert.deepEqual(locate(target, [window]), { x: -880, y: 80, w: 30, h: 20 });
  assert.equal(locate(target, [window, { stack: 3, frame: [-885, 75, 70, 60] }]), null);
  assert.equal(locate(target, [{ ...window, minimized: true }]), null);
  assert.equal(locate(target, [{ ...window, titleHash: createHash('sha256').update('Other').digest('hex') }]), null);
});
