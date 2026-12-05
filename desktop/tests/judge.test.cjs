// What the planner is told about the app, and when "nothing changed" is a finished step.
const test = require('node:test');
const assert = require('node:assert/strict');
const { appHints, seesLine, mayLeaveUnchanged, actionKey } = require('../lib/judge.cjs');

// what the reader gave for GNOME Calculator after "500+400=" then C (measured on a throwaway Calculator, Xvfb)
const calc = (display = '') => ({
  ok: true, app: 'gnome-calculator', title: 'Calculator', coords: 'window', frame: [0, 0, 1280, 688],
  elements: [
    { id: 'a0', role: 'label', name: '500+400', in: 'list', x: 0, y: 0, w: 188, h: 24 },
    { id: 'a1', role: 'label', name: '=', in: 'list', x: 0, y: 0, w: 46, h: 24 },
    { id: 'a2', role: 'label', name: '900', in: 'list', x: 0, y: 0, w: 92, h: 24 },
    { id: 'a3', role: 'textbox', name: '', value: display, focused: true, x: 0, y: 0, w: 314, h: 46 },
    { id: 'a5', role: 'textbox', name: '', value: '', readonly: true, x: 0, y: 0, w: 360, h: 22 },
    { id: 'a6', role: 'button', name: 'C', desc: 'Clear Display [Escape]', x: 0, y: 0, w: 64, h: 44 },
    { id: 'a7', role: 'button', name: '7', x: 0, y: 0, w: 64, h: 44 },
  ],
});

test('calculator: the display is named, history rows are marked, Sabi says what it sees', () => {
  const els = appHints(calc(''));
  assert.equal(els.find((e) => e.id === 'a3').name, 'Display');
  assert.equal(els.find((e) => e.id === 'a5').name, '', 'the read-only line is not the display');
  assert.match(els.find((e) => e.id === 'a2').note, /history/);
  assert.equal(seesLine(calc('')), 'The display is empty');
  assert.equal(seesLine(calc('84')), 'The display shows 84');
  assert.equal(calc('').elements[3].name, '', 'the original list is not changed');
});

test('nothing changed after C on an empty display: done, not failed', () => {
  const s = calc('');
  const c = s.elements.find((e) => e.name === 'C');
  assert.equal(mayLeaveUnchanged({ type: 'click', target: 'a6' }, c, s), 'it was already clear');
  assert.equal(mayLeaveUnchanged({ type: 'click', target: 'a6' }, c, calc('0')), 'it was already clear');
  assert.equal(mayLeaveUnchanged({ type: 'click', target: 'a6' }, c, calc('12×7')), null, 'there was something to clear');
  assert.equal(mayLeaveUnchanged({ type: 'click', target: 'a7' }, s.elements[6], s), null, 'a digit that changed nothing is a real failure');
});

test('other steps that may leave things as they are', () => {
  const s = { ok: true, popup: false, elements: [
    { id: 't', role: 'tab', name: 'Week', selected: true }, { id: 'r', role: 'radio', name: 'Small', value: 'checked' },
    { id: 'b', role: 'textbox', name: 'Title', value: 'Test', focused: true }, { id: 'k', role: 'checkbox', name: 'All day', value: 'not checked' },
  ] };
  const el = (id) => s.elements.find((e) => e.id === id);
  assert.ok(mayLeaveUnchanged({ type: 'click' }, el('t'), s));
  assert.ok(mayLeaveUnchanged({ type: 'click' }, el('r'), s));
  assert.ok(mayLeaveUnchanged({ type: 'click' }, el('b'), s), 'focusing a box that has the cursor');
  assert.ok(mayLeaveUnchanged({ type: 'type', text: 'Test' }, el('b'), s));
  assert.equal(mayLeaveUnchanged({ type: 'type', text: 'Lunch' }, el('b'), s), null);
  assert.ok(mayLeaveUnchanged({ type: 'click', expect: { value: { name: 'All day', equals: 'not checked' } } }, el('k'), s));
  assert.equal(mayLeaveUnchanged({ type: 'click' }, el('k'), s), null, 'a toggle that did not toggle');
  assert.ok(mayLeaveUnchanged({ type: 'scroll', direction: 'down' }, null, s));
  assert.ok(mayLeaveUnchanged({ type: 'key', key: 'Escape' }, null, s));
  assert.equal(mayLeaveUnchanged({ type: 'key', key: 'Enter' }, null, s), null);
});

test('the same action on the same thing, whatever its id', () => {
  const a = actionKey({ type: 'click', target: 'a6' }, { role: 'button', name: 'C' });
  assert.equal(a, actionKey({ type: 'click', target: 'a9' }, { role: 'button', name: 'C' }));
  assert.notEqual(a, actionKey({ type: 'click', target: 'a7' }, { role: 'button', name: '7' }));
  assert.notEqual(actionKey({ type: 'type', text: '12' }, null), actionKey({ type: 'type', text: '7' }, null));
});
