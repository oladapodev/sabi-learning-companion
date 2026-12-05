const { test } = require('node:test');
const assert = require('node:assert/strict');
const { expectedChange } = require('../lib/expected-change.cjs');

test('opening a folder menu waits for its expected item and ignores unrelated changes', () => {
  const target = { role: 'button', name: 'Current Folder Menu' };
  const before = { elements: [target] };
  const action = { type: 'click', expect: { appears: 'New Folder' } };
  const unrelated = { elements: [{ ...target, focused: true }, { role: 'cell', name: 'Other file' }] };
  assert.equal(expectedChange(before, unrelated, action, target), null);
  const opened = { elements: [...unrelated.elements, { role: 'menuitem', name: 'New Folder' }] };
  assert.equal(expectedChange(before, opened, action, target), 'New Folder appeared');
});

test('equals waits for the correct calculator result', () => {
  const screen = (value) => ({ app: 'GNOME Calculator', elements: [{ role: 'textbox', value }] });
  const target = { role: 'button', name: '=' };
  assert.equal(expectedChange(screen('12×7'), screen('12'), { type: 'click' }, target), null);
  assert.equal(expectedChange(screen('12×7'), screen('84'), { type: 'click' }, target), 'The calculator shows the result');
});

test('a menu item opens a same-named form only after the entry appears', () => {
  const target = { name: 'New Folder…', role: 'menuitem' };
  const before = { elements: [target] };
  const after = { elements: [{ name: 'New Folder', role: 'label' }, { name: 'Folder Name', role: 'textbox' }] };
  assert.equal(expectedChange(before, after, { type: 'click' }, target), 'New Folder… opened a form');
});

test('saving a draft requires the named document to replace the dialog', () => {
  const target = { name: 'Save', role: 'button' };
  const before = { popup: true, elements: [{ name: 'Name', role: 'textbox', value: '/tmp/scratch/test' }, target] };
  const after = { title: 'test (/tmp/scratch) - Text Editor', elements: [{ name: 'test', role: 'label' }] };
  assert.equal(expectedChange(before, { ...after, title: 'Untitled' }, { type: 'click' }, target), null);
  assert.equal(expectedChange(before, after, { type: 'click' }, target), 'The saved document is open');
});

test('Create waits for the entered folder name to appear in Files', () => {
  const target = { name: 'Create', role: 'button' };
  const before = { elements: [{ name: 'Folder Name', role: 'textbox', value: 'sabi-test' }, target] };
  const after = { elements: [{ name: 'sabi-test. Folder', role: 'cell' }] };
  assert.equal(expectedChange(before, { elements: [] }, { type: 'click' }, target), null);
  assert.equal(expectedChange(before, after, { type: 'click' }, target), 'The new folder appeared');
});
