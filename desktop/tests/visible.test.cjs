// G1: phantoms out. The reader's rule (native/visible.py, used by linux_atspi.py) on fake trees shaped like the
// owner's LibreOffice Calc in its Tabbed interface (4 Dec 2026): the hidden classic menu bar is 0 px tall but it and
// its menus say VISIBLE + SHOWING with 19 px heights; the person sees none of them.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const VISIBLE = path.join(__dirname, '..', 'native', 'visible.py');
function walk(tree) {
  const r = spawnSync('python3', ['-I', VISIBLE, '--walk'], { input: JSON.stringify(tree), encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const names = (list) => list.map((e) => e.name);

// window-relative, frame 0,0,1280,694, maximised (as measured on the owner's window)
const MENUS = ['File', 'Edit', 'View', 'Insert', 'Format', 'Styles', 'Sheet', 'Data', 'Tools', 'Window', 'Help'];
const ownerCalc = () => ({
  frame: [0, 0, 1280, 694],
  root: {
    role: 'frame', name: 'Untitled 1 - LibreOffice Calc', box: [0, 0, 1280, 694], children: [
      { role: 'push button', name: 'Restore', box: [1200, 4, 30, 30] },
      { role: 'push button', name: 'Close', box: [1240, 4, 30, 30] },
      { role: 'root pane', name: '', box: [0, 37, 1280, 657], children: [
        // the phantom: VISIBLE + SHOWING, 0 px tall, children with real-looking 19 px boxes over the ribbon
        { role: 'menu bar', name: '', box: [0, 37, 1280, 0], children: MENUS.map((m, i) => ({ role: 'menu', name: m, box: [i * 40 + (m === 'Insert' ? 105 - 120 : 0), 37, 44, 19], children: [{ role: 'menu item', name: `${m} item`, box: [i * 40, 60, 120, 20] }] })) },
        { role: 'tool bar', name: 'Formula Tool Bar', box: [0, 196, 1280, 30], children: [
          { role: 'text', name: '', box: [4, 199, 120, 24] },
          { role: 'push button', name: 'Please press enter to go into child control for more operations', box: [280, 199, 990, 24] },
        ] },
        { role: 'table', name: 'Sheet grid', box: [48, 248, 1200, 400] },
        { role: 'panel', name: 'Status', box: [0, 670, 1280, 24], children: [{ role: 'label', name: 'Sheet 1 of 1', box: [4, 672, 90, 20] }] },
      ] },
    ],
  },
});

test('G1: the 0 px tall menu bar hides its menus and their items, whatever the states say', () => {
  const list = walk(ownerCalc());
  for (const m of MENUS) assert.ok(!names(list).includes(m), `phantom menu "${m}" listed`);
  assert.ok(!names(list).some((n) => / item$/.test(n)), 'phantom menu items listed');
  // the real things stay
  for (const n of ['Restore', 'Close', 'Formula Tool Bar', 'Sheet grid', 'Sheet 1 of 1']) assert.ok(names(list).includes(n), `${n} missing`);
});

test('G1: a 0 px wide container hides its subtree; a thing is cut to its containers', () => {
  const tree = {
    frame: [0, 0, 800, 600],
    root: { role: 'frame', name: 'w', box: [0, 0, 800, 600], children: [
      { role: 'panel', name: 'thin', box: [10, 10, 0, 300], children: [{ role: 'push button', name: 'Ghost', box: [10, 10, 80, 30] }] },
      { role: 'scroll pane', name: 'list', box: [0, 100, 400, 200], children: [
        { role: 'push button', name: 'Half', box: [0, 280, 100, 40] },     // cut at the pane's bottom (y 300)
        { role: 'push button', name: 'Below', box: [0, 320, 100, 40] },    // scrolled out: not on the screen
        { role: 'panel', name: 'Out', box: [0, 400, 300, 100], children: [{ role: 'push button', name: 'Deep', box: [0, 410, 50, 20] }] },
      ] },
      { role: 'push button', name: 'Outside window', box: [900, 10, 40, 20] },
    ] },
  };
  const list = walk(tree);
  assert.deepEqual(names(list), ['list', 'Half']);
  assert.deepEqual(list.find((e) => e.name === 'Half').box, [0, 280, 100, 20], 'cut to the scroll pane');
});

test('G1: a container with a stale (smaller) rectangle does not hide what was drawn outside it', () => {
  // LibreOffice right after switching its interface: the dock panel still says 40 px tall, its second toolbar is at y 104
  const tree = {
    frame: [0, 0, 1280, 688],
    root: { role: 'frame', name: 'w', box: [0, 0, 1280, 688], children: [
      { role: 'panel', name: '', box: [0, 64, 1280, 40], children: [
        { role: 'tool bar', name: 'Standard', box: [0, 64, 1262, 40], children: [{ role: 'toggle button', name: 'Hyperlink', box: [1000, 66, 33, 35] }] },
        { role: 'tool bar', name: 'Formatting', box: [0, 104, 1280, 40], children: [{ role: 'toggle button', name: 'Bold', box: [357, 106, 33, 35] }] },
      ] },
      // but the zero-height menu bar still hides its menus
      { role: 'menu bar', name: '', box: [0, 64, 1280, 0], children: [{ role: 'menu', name: 'Format', box: [192, 64, 65, 23] }] },
    ] },
  };
  assert.deepEqual(names(walk(tree)), ['Standard', 'Hyperlink', 'Formatting', 'Bold']);
});

test('G1: in a web page a thing below the visible part is kept, marked offscreen (scroll to reach)', () => {
  const tree = {
    frame: [0, 0, 1000, 700],
    root: { role: 'frame', name: 'b', box: [0, 0, 1000, 700], children: [
      { role: 'document web', name: 'Page', box: [0, 80, 1000, 620], children: [
        { role: 'link', name: 'Top link', box: [10, 100, 80, 20] },
        { role: 'link', name: 'Footer link', box: [10, 1500, 80, 20] },
      ] },
      { role: 'panel', name: 'Not a page', box: [0, 0, 1000, 80], children: [{ role: 'push button', name: 'Off', box: [0, 900, 50, 20] }] },
    ] },
  };
  const list = walk(tree);
  assert.deepEqual(list.find((e) => e.name === 'Footer link'), { role: 'link', name: 'Footer link', box: [10, 1500, 80, 20], offscreen: true });
  assert.ok(list.find((e) => e.name === 'Top link' && !e.offscreen));
  assert.ok(!names(list).includes('Off'), 'outside its container and not in a page: not listed');
});

test('G1: the reader imports the rule (no copy of it that could drift)', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'native', 'linux_atspi.py'), 'utf8');
  assert.match(src, /from visible import clip as clip_box/);
  assert.match(src, /clip_box\(kind_box, area, in_page, role in CLIPPERS\)/);
});
