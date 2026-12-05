const test = require('node:test');
const assert = require('node:assert/strict');
const { checkYamSheet, templateCSV } = require('./calc-check.cjs');

test('correct LibreOffice CSV passes', () => {
  const r = checkYamSheet(templateCSV() + 'Yam,5,1200,2000,10000,6000,4000\n');
  assert.equal(r.ok, true);
});
test('total in unit price is diagnosed', () => {
  const r = checkYamSheet(templateCSV() + 'Yam,5,1200,10000,50000,6000,44000\n');
  assert.equal(r.ok, false);
  assert.match(r.messages.find((m) => m.cell === 'D2').say, /ONE yam/);
});
test('semicolon separators and ₦ formatting accepted', () => {
  assert.equal(checkYamSheet('a;b\nYam;5;"₦1,200";"₦2,000";"10,000";6000;4000\n').ok, true);
});
test('empty sheet reports missing item', () => {
  const r = checkYamSheet(templateCSV());
  assert.equal(r.ok, false);
  assert.equal(r.messages[0].cell, 'A2');
});
