// The app matcher and the locate maths.
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchApp, windowMatchesApp, looksLikeWeb } = require('../lib/apps.cjs');
const { spaces, pictureToMonitor, zoomRegion, elementRect, centre } = require('../lib/locate.cjs');
const { agree, toPicture } = require('../lib/vision.cjs');

// names as Gio lists them on the build machine (a part)
const APPS = [
  ['org.gnome.Calculator.desktop', 'Calculator', '', 'gnome-calculator', ['calculation', 'arithmetic']],
  ['libreoffice-calc.desktop', 'LibreOffice Calc', 'Spreadsheet', 'libreoffice', ['Accounting']],
  ['libreoffice-writer.desktop', 'LibreOffice Writer', 'Word Processor', 'libreoffice', ['Text', 'Letter']],
  ['org.gnome.TextEditor.desktop', 'Text Editor', 'Text Editor', 'gnome-text-editor', ['write', 'notepad']],
  ['org.neovim.nvim.desktop', 'Neovim', 'Text Editor', 'nvim', ['Text', 'editor']],
  ['sublime_text.desktop', 'Sublime Text', 'Text Editor', 'sublime_text', []],
  ['org.gnome.Nautilus.desktop', 'Files', '', 'nautilus', ['folder', 'manager']],
  ['firefox.desktop', 'Firefox Web Browser', 'Web Browser', 'firefox', []],
  ['org.gnome.Settings.desktop', 'Settings', '', 'gnome-control-center', ['Preferences']],
  ['org.gnome.Ptyxis.desktop', 'Terminal', 'Terminal', 'ptyxis', ['terminal', 'shell']],
  ['org.gnome.clocks.desktop', 'Clocks', 'Clocks', 'gnome-clocks', ['time', 'timer', 'alarm']],
].map(([id, name, generic, exec, keywords]) => ({ id, name, generic, exec, keywords }));
const pick = (t) => matchApp(t, APPS)?.app.name ?? null;

test('the matcher forgives how people name apps', () => {
  assert.equal(pick('Open Calculator and work out 12 times 7'), 'Calculator');
  assert.equal(pick('open the calculator'), 'Calculator');
  assert.equal(pick('open calc and add 2 and 2'), 'Calculator');
  assert.equal(pick('use the CALCULATOR app'), 'Calculator');
  assert.equal(pick('Open Text Editor and write a shopping list'), 'Text Editor');
  assert.equal(pick('open notepad'), 'Text Editor');
  assert.equal(pick('Open Files and make a folder called test'), 'Files');
  assert.equal(pick('open the file manager'), 'Files');
  assert.equal(pick('open my browser'), 'Firefox Web Browser');
  assert.equal(pick('open firefox'), 'Firefox Web Browser');
  assert.equal(pick('open LibreOffice Calc'), 'LibreOffice Calc');
  assert.equal(pick('make a spreadsheet of my sales'), 'LibreOffice Calc');
  assert.equal(pick('open word and write a letter'), 'LibreOffice Writer');
  assert.equal(pick('open the terminal'), 'Terminal');
  assert.equal(pick('set an alarm clock'), 'Clocks');
});
test('the matcher does not guess from weak words', () => {
  assert.equal(pick('write a shopping list'), null);          // a keyword only ("write")
  assert.equal(pick('make a folder called test'), null);      // "folder" is a keyword, not an app name
  assert.equal(pick('what time is it'), null);
  assert.equal(pick(''), null);
});
test('windows are matched to apps by program, id or title', () => {
  const calc = APPS[0];
  assert.ok(windowMatchesApp({ app: 'gnome-calculator', title: 'Calculator' }, calc));
  assert.ok(windowMatchesApp({ app: 'org.gnome.Calculator', title: '' }, calc));
  assert.ok(!windowMatchesApp({ app: 'nautilus', title: 'Home' }, calc));
  assert.ok(windowMatchesApp({ app: 'nautilus', title: 'Home' }, APPS[6]));
});
test('web tasks are recognised', () => {
  assert.ok(looksLikeWeb('Search Wikipedia for mango'));
  assert.ok(looksLikeWeb('open example.com'));
  assert.ok(!looksLikeWeb('Open Calculator and work out 12 times 7'));
});

test('spaces: logical <-> monitor pixels on a scaled, offset display', () => {
  const d = { bounds: { x: 1920, y: 0, width: 1280, height: 720 }, scaleFactor: 2 };
  const sp = spaces(d, { w: 2560, h: 1440 });
  assert.deepEqual(sp.toM({ x: 2020, y: 50, w: 40, h: 20 }), { x: 200, y: 100, w: 80, h: 40 });
  assert.deepEqual(sp.toL({ x: 200, y: 100, w: 80, h: 40 }), { x: 2020, y: 50, w: 40, h: 20 });
  assert.deepEqual(sp.toRing({ x: 200, y: 100, w: 80, h: 40 }), { x: 100, y: 50, w: 40, h: 20 });
});
test('a box in a downscaled crop maps back to the monitor', () => {
  const region = { x: 400, y: 300, w: 400, h: 200 };
  const pic = { w: 800, h: 400 };
  assert.deepEqual(pictureToMonitor({ x: 100, y: 50, w: 40, h: 20 }, pic, region), { x: 450, y: 325, w: 20, h: 10 });
  const shot = { ...pic, region };
  assert.deepEqual(toPicture({ x: 450, y: 325, w: 20, h: 10 }, shot), { x: 100, y: 50, w: 40, h: 20 });
});
test('the zoom keeps the thing in the middle and stays on the monitor', () => {
  const m = { w: 1280, h: 720 };
  const z = zoomRegion({ x: 600, y: 300, w: 40, h: 30 }, m);
  const c = centre(z);
  assert.ok(Math.abs(c.x - 620) <= 1 && Math.abs(c.y - 315) <= 1);
  assert.ok(z.w >= 220 && z.h >= 150);
  const corner = zoomRegion({ x: 1260, y: 5, w: 18, h: 18 }, m);
  assert.ok(corner.x >= 0 && corner.y === 0 && corner.x + corner.w <= 1280);
});
test('element places: screen, inside a window with its frame, or unknown', () => {
  const el = { x: 10, y: 20, w: 30, h: 40 };
  assert.deepEqual(elementRect(el, { coords: 'screen' }), { x: 10, y: 20, w: 30, h: 40 });
  assert.deepEqual(elementRect(el, { coords: 'window', frame: [0, 0, 300, 200] }, { x: 500, y: 100 }), { x: 510, y: 120, w: 30, h: 40 });
  assert.equal(elementRect(el, { coords: 'window' }, null), null);
  assert.equal(elementRect(el, { coords: 'none' }), null);
  assert.equal(elementRect({ x: 0, y: 0, w: 0, h: 0 }, { coords: 'screen' }), null);
});
test('two locate passes agree only when they point at the same thing', () => {
  const a = { x: 100, y: 100, w: 80, h: 40 };
  assert.ok(agree(a, { x: 104, y: 102, w: 70, h: 36 }));
  assert.ok(!agree(a, { x: 200, y: 100, w: 80, h: 40 }));
});
