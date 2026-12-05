// The screen map: what is really on the app's window, where, and how Sabi knows. Pure and Electron-free, tested in
// desktop/tests/screenmap.test.cjs.
//
// The owner, 4 Dec 2026, after a lesson about LibreOffice Calc in its Tabbed interface: "it does not actually know
// where things are, what I am seeing, or how to even do stuff". The accessibility list of that window had NOTHING
// between y 37 and y 196 (the whole ribbon: tabs, Paste, Bold, the font box), and Sabi answered from its general
// knowledge of the classic layout ("between the Format and Data tabs": there is no Format tab there).
//
// Now: (1) Sabi works out how much of the window the list covers and where it is blind (coverage, blindBands);
// (2) a poor list means a picture of the app window (only that window) before Sabi plans, answers "where" or names
// a place; (3) the picture's words (read on this computer) and the vision model's labelled boxes are merged with the
// list into ONE map (the list wins where both have a thing), each entry with its source and a confidence;
// (4) places in words are written HERE, from the rectangles ("between Home and Layout"), never by a model.
//
// Space: every rectangle in this file is in the snapshot's own space (snap.coords 'window': places inside the
// window, the window's own place is snap.frame; 'screen': screen places, snap.frame is the window).
const { appHints } = require('./judge.cjs');

const WRAPPER = /^please press enter to go into child control/i;
const ADDRESS = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}(:\$?[A-Z]{1,3}\$?[1-9]\d{0,6})?$/;
// what a ring may be drawn on: a list thing, a word read with confidence, a picture box the words agree with
const RING_MIN = 0.6;
// roles whose inside is the person's document: never read as words, masked in pictures sent to a model
const DOCUMENT_ROLES = new Set(['grid', 'document', 'table']);

const frameOf = (snap) => {
  const f = Array.isArray(snap?.frame) ? snap.frame : [0, 0, 0, 0];
  return { x: f[0] || 0, y: f[1] || 0, w: f[2] || 0, h: f[3] || 0 };
};
const areaOf = (r) => (r ? Math.max(0, r.w) * Math.max(0, r.h) : 0);
function intersect(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
}
const iou = (a, b) => { const i = areaOf(intersect(a, b)); return i ? i / (areaOf(a) + areaOf(b) - i) : 0; };
const contains = (outer, inner, slack = 2) => inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack;
const centreIn = (r, o) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= o.x && cy >= o.y && cx < o.x + o.w && cy < o.y + o.h; };
const rectOf = (e) => ({ x: e.x, y: e.y, w: e.w, h: e.h });

// ---------------------------------------------------------------- G2: how much of the window the list covers
/**
 * Coverage of the window by the listed things, on a grid of `cell` px. Returns
 * { frame, covered (0..1), bands: [{ x, y, w, h }] (full-width rows with no listed thing), regions: [{x,y,w,h,share}]
 *   (big connected empty areas), count }.
 * A band is at least `minBand` px tall (a title bar, 37 px, or a margin under the last row of keys is not one) and the rows in it are covered on less than `rowEmpty` of their width.
 */
function coverage(snap, { cell = 8, minBand = 56, rowEmpty = 0.12, minRegionShare = 0.06 } = {}) {
  const f = frameOf(snap);
  const out = { frame: f, covered: 0, bands: [], regions: [], count: 0 };
  if (!(f.w > 0 && f.h > 0)) return out;
  const cols = Math.ceil(f.w / cell), rows = Math.ceil(f.h / cell);
  const grid = new Uint8Array(cols * rows);
  const els = (snap.elements || []).filter((e) => e && e.w > 0 && e.h > 0 && !e.offscreen);
  out.count = els.length;
  // known content areas (an empty history list, a blank page) are not blind; one that is (almost) the whole window
  // tells nothing
  const areas = (snap.areas || []).filter((a) => a && a.w > 0 && a.h > 0 && a.w * a.h < f.w * f.h * 0.9);
  for (const e of [...els, ...areas]) {
    const r = intersect(rectOf(e), f);
    if (!r) continue;
    const c0 = Math.floor((r.x - f.x) / cell), c1 = Math.max(c0, Math.ceil((r.x + r.w - f.x) / cell) - 1);
    const r0 = Math.floor((r.y - f.y) / cell), r1 = Math.max(r0, Math.ceil((r.y + r.h - f.y) / cell) - 1);
    for (let y = r0; y <= Math.min(rows - 1, r1); y++) for (let x = c0; x <= Math.min(cols - 1, c1); x++) grid[y * cols + x] = 1;
  }
  // the part of the window the app's content spans (below the title bar row): margins beside centred content (a
  // calculator's keys in a wide window) are empty, not blind
  // the title bar row: down to the bottom of the things at the very top (window buttons, a header bar), at most 48 px
  const top = els.filter((e) => e.y - f.y < 20 && e.h <= 48);
  const titleH = top.length ? Math.min(48, Math.max(...top.map((e) => e.y + e.h - f.y))) : 0;
  out.titleH = titleH;
  const body = [...els, ...areas].filter((e) => e.y + e.h > f.y + titleH + 2);
  let hc0 = 0, hc1 = cols - 1;
  if (body.length) {
    hc0 = Math.max(0, Math.floor((Math.min(...body.map((e) => e.x)) - f.x) / cell));
    hc1 = Math.min(cols - 1, Math.ceil((Math.max(...body.map((e) => e.x + e.w)) - f.x) / cell) - 1);
    if (hc1 - hc0 < 4) { hc0 = 0; hc1 = cols - 1; }
  }
  for (let y = Math.ceil(titleH / cell); y < rows; y++) for (let x = 0; x < cols; x++) if (x < hc0 || x > hc1) grid[y * cols + x] = 1;
  out.hull = { x: f.x + hc0 * cell, w: (hc1 - hc0 + 1) * cell };
  let n = 0;
  for (const v of grid) n += v;
  out.covered = n / grid.length;
  // bands: runs of rows that are (almost) empty across the content
  let start = -1;
  const rowCov = (y) => { let k = 0; for (let x = hc0; x <= hc1; x++) k += grid[y * cols + x]; return k / (hc1 - hc0 + 1); };
  for (let y = 0; y <= rows; y++) {
    // the title bar row (window buttons at the edges, a title in the middle) is never a band
    const empty = y < rows && (y + 1) * cell > titleH && rowCov(y) < rowEmpty;
    if (empty && start < 0) start = y;
    if (!empty && start >= 0) {
      const top = f.y + start * cell, bottom = Math.min(f.y + f.h, f.y + y * cell);
      if (bottom - top >= minBand) out.bands.push({ x: out.hull.x, y: top, w: Math.min(out.hull.w, f.x + f.w - out.hull.x), h: bottom - top });
      start = -1;
    }
  }
  // regions: connected empty cells (4-neighbours), as bounding boxes, when big
  const seen = new Uint8Array(cols * rows);
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    let k = 0, minx = cols, miny = rows, maxx = 0, maxy = 0;
    while (stack.length) {
      const j = stack.pop(); k++;
      const x = j % cols, y = (j - x) / cols;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const q = ny * cols + nx;
        if (!grid[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    const share = k / grid.length;
    if (share >= minRegionShare) out.regions.push({ x: f.x + minx * cell, y: f.y + miny * cell, w: (maxx - minx + 1) * cell, h: (maxy - miny + 1) * cell, share: Math.round(share * 1000) / 1000 });
  }
  out.regions.sort((a, b) => b.share - a.share);
  return out;
}

/**
 * Is the list too poor to teach from? (G2) Returns { poor, why, cov }. Poor when a band of the window has nothing
 * listed, when big parts of it are empty, or when there are very few things for a window of that size.
 */
function listQuality(snap, opts = {}) {
  if (!snap?.ok) return { poor: true, why: 'the app gives no list', code: 'empty_list', cov: null };
  const cov = coverage(snap, opts);
  const f = cov.frame;
  if (!(f.w > 0 && f.h > 0)) return { poor: !(snap.elements || []).length, why: (snap.elements || []).length ? 'the window has no size' : 'the list is empty', code: 'empty_list', cov };
  const band = cov.bands.sort((a, b) => b.h - a.h)[0];
  if (band) return { poor: true, why: `nothing is listed in a band ${band.h} px tall across the window (y ${band.y} to ${band.y + band.h})`, code: 'blind_band', cov };
  const empty = cov.regions.reduce((s, r) => s + r.share, 0);
  // (side margins around centred content are empty too: only a large share counts)
  if (empty >= 0.35) return { poor: true, why: `${Math.round(empty * 100)}% of the window is in big areas where nothing is listed`, code: 'blind_band', cov };
  if (cov.count < 8 && f.w * f.h > 200_000) return { poor: true, why: `only ${cov.count} things are listed for a big window`, code: 'empty_list', cov };
  return { poor: false, why: `the list covers ${Math.round(cov.covered * 100)}% of the window`, cov };
}

/** The parts of the window to read as words: the blind bands and regions, never the person's document. */
function blindAreas(snap, cov = coverage(snap)) {
  const out = [];
  const docs = documentRects(snap);
  for (const b of cov.bands) out.push({ ...b });
  // a big empty region that reaches into the person's document is not read (its box would hold the document)
  // (a region that is mostly a band already read is not read twice)
  for (const r of cov.regions) if (!out.some((o) => contains(o, r, 8) || areaOf(intersect(o, r)) > areaOf(r) * 0.5) && !docs.some((d) => intersect(d, r))) out.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  return out;
}
/** The listed things whose inside is the person's document (masked in pictures, never read as words). */
const documentRects = (snap) => (snap?.elements || []).filter((e) => DOCUMENT_ROLES.has(e.role) && e.w > 0 && e.h > 0 || (e.role === 'textbox' && e.w * e.h > 120_000)).map(rectOf);

// ---------------------------------------------------------------- G3: words read from the picture
/**
 * Words (from the text reader) -> short phrases a person sees as one label ("Find & Replace", "Sheet 1"): words on the
 * same line with a small gap. `words`: [{ text, conf (0..100), x, y, w, h }] in snapshot space.
 */
function phrases(words, { minConf = 55 } = {}) {
  const ws = [];
  for (const w0 of words || []) {
    if (!w0 || !(w0.w > 0) || !(w0.h > 0) || !String(w0.text || '').trim()) continue;
    const w = { ...w0, text: String(w0.text).trim() };
    if (!/[\p{L}\p{N}]/u.test(w.text) || (w.conf ?? 100) < minConf) continue;
    // the same word read twice (two parts of the picture that overlap) counts once
    if (ws.some((v) => v.text === w.text && iou(v, w) > 0.5)) continue;
    ws.push(w);
  }
  ws.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const w of ws) {
    const line = lines.find((l) => Math.abs((l.y + l.h / 2) - (w.y + w.h / 2)) <= Math.max(4, Math.min(l.h, w.h) * 0.45));
    if (line) { line.words.push(w); line.y = Math.min(line.y, w.y); line.h = Math.max(line.h, w.h); } else lines.push({ y: w.y, h: w.h, words: [w] });
  }
  const out = [];
  for (const l of lines) {
    l.words.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const w of l.words) {
      const gap = cur ? w.x - (cur.x + cur.w) : Infinity;
      const join = cur && gap <= Math.max(6, Math.min(cur.h, w.h) * 0.8);
      if (join) {
        const x2 = Math.max(cur.x + cur.w, w.x + w.w), y2 = Math.max(cur.y + cur.h, w.y + w.h);
        cur.text += ` ${w.text}`; cur.x = Math.min(cur.x, w.x); cur.y = Math.min(cur.y, w.y); cur.w = x2 - cur.x; cur.h = y2 - cur.y;
        cur.conf = Math.min(cur.conf, w.conf ?? 100);
      } else {
        if (cur) out.push(cur);
        cur = { text: w.text, x: w.x, y: w.y, w: w.w, h: w.h, conf: w.conf ?? 100 };
      }
    }
    if (cur) out.push(cur);
  }
  // a phrase that is only signs or one letter is noise from icons
  // short bits read with doubt are icon glyphs (the X₂ / X² icons read as "x2" at 73%), not labels
  return out.filter((p) => (p.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 || /^\d$/.test(p.text)) && !(p.text.length <= 3 && p.conf < 80));
}

/**
 * A box from the vision model is kept only when it is a sane box inside the window: not tiny, not the whole window,
 * not in the title bar's buttons, not over the person's document unless it IS that area. Returns a reason or null.
 */
function badBox(box, frame, { docs = [], kind = '' } = {}) {
  if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) return 'not a box';
  if (box.w < 8 || box.h < 8) return 'too small';
  if (!contains(frame, box, 4)) return 'outside the window';
  if (box.w * box.h > frame.w * frame.h * 0.9) return 'the whole window';
  if (kind !== 'area' && box.w * box.h > frame.w * frame.h * 0.35) return 'too big for one thing';
  if (kind !== 'area' && docs.some((d) => contains(d, box, 2))) return 'inside the document';
  return null;
}

/** Name things from their role, value and neighbours when the app gives no useful name (G6). */
function nameUnnamed(els, frame) {
  const out = [];
  for (const e of els) {
    const el = { ...e };
    if (WRAPPER.test(el.name || '')) {
      // LibreOffice's wrappers: a long one is the Input line; one around a box with a cell address is the Name Box
      if (el.role === 'textbox' && ADDRESS.test(String(el.value || ''))) el.name = 'Name Box';
      else if (el.w > 300) el.name = 'Input line';
      else continue;
    }
    if (!el.name && el.role === 'textbox' && el.in === 'toolbar' && ADDRESS.test(String(el.value || '')) && el.x - frame.x < frame.w * 0.25) el.name = 'Name Box';
    if (!el.name) continue;
    out.push(el);
  }
  return out;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The vision model's boxes are not in the picture's true pixels: measured live (4 Dec 2026, Tabbed Calc, 1280x688
 * picture) Groq's model put every y at about 0.54 of the truth (its 0..1000 scale follows the width), DeepSeek's gave
 * pixels where 0..1000 was asked (x 1.28, y 0.69 of the truth). The words read on this computer have exact boxes, so
 * the model's boxes for things it named with those same words ("Home", "Cut", "Clear") give a linear fit
 * (x' = ax x + bx, y' = ay y + by), outliers dropped. Returns { boxes, fit } (fit null: not checked).
 */
function calibrate(boxes, words) {
  const one = (name) => { const hits = (words || []).filter((w) => norm(w.text) === norm(name)); return hits.length === 1 ? hits[0] : null; };
  // boxes kept from an earlier map are already in true places (fitted): only new ones are checked
  if ((boxes || []).length && boxes.every((b) => b.fitted)) return { boxes, fit: { ax: 1, bx: 0, ay: 1, by: 0, pairs: 0, err: 0, kept: true } };
  let pairs = (boxes || []).filter((b) => !b.fitted && ['tab', 'button', 'box'].includes(b.kind) && b.w > 0 && b.h > 0).map((b) => ({ b, w: one(b.name) })).filter((p) => p.w)
    .map((p) => ({ mx: p.b.x + p.b.w / 2, my: p.b.y + p.b.h / 2, tx: p.w.x + p.w.w / 2, ty: p.w.y + p.w.h / 2, h: p.w.h }));
  const fit1 = (ps, k) => {
    const n = ps.length, xs = ps.map((p) => p[`m${k}`]), ys = ps.map((p) => p[`t${k}`]);
    const mx = xs.reduce((a, v) => a + v, 0) / n, my = ys.reduce((a, v) => a + v, 0) / n;
    const sxx = xs.reduce((a, v) => a + (v - mx) ** 2, 0), sxy = xs.reduce((a, v, i) => a + (v - mx) * (ys[i] - my), 0);
    if (sxx < 1e-6) return null;
    const a = sxy / sxx;
    return { a, b: my - a * mx };
  };
  const spread = (ps, k) => Math.max(...ps.map((p) => p[`t${k}`])) - Math.min(...ps.map((p) => p[`t${k}`]));
  const usable = (ps) => ps.length >= 3 && spread(ps, 'x') >= 100 && spread(ps, 'y') >= 15;
  if (!usable(pairs)) return { boxes, fit: null, why: `${pairs.length} names to check against, too few or all on one line` };
  const hmax = Math.max(...pairs.map((p) => p.h));
  let fx, fy, med;
  for (let round = 0; round < 3; round++) {
    fx = fit1(pairs, 'x'); fy = fit1(pairs, 'y');
    if (!fx || !fy) return { boxes, fit: null, why: 'no spread' };
    const res = pairs.map((p) => Math.hypot(fx.a * p.mx + fx.b - p.tx, fy.a * p.my + fy.b - p.ty));
    med = [...res].sort((a, b) => a - b)[Math.floor(res.length / 2)];
    // a box around an icon and its label sits a little off the label's centre: only clear outliers go
    const keep = pairs.filter((_, i) => res[i] <= Math.max(14, 3 * med, 1.5 * hmax));
    if (keep.length === pairs.length || !usable(keep)) break;
    pairs = keep;
  }
  const ok = fx.a > 0.3 && fx.a < 3 && fy.a > 0.3 && fy.a < 3 && med <= Math.max(10, 1.2 * hmax);
  if (!ok) return { boxes, fit: null, why: `the model's boxes do not agree with the words (median error ${Math.round(med)} px)` };
  const fit = { ax: fx.a, bx: fx.b, ay: fy.a, by: fy.b, pairs: pairs.length, err: Math.round(med * 10) / 10 };
  return { boxes: boxes.map((b) => (b.fitted ? b : { ...b, x: fx.a * b.x + fx.b, y: fy.a * b.y + fy.b, w: fx.a * b.w, h: fy.a * b.h, fitted: true })), fit };
}

/**
 * A row of words across the top part of the window, each one a tab the picture shows (LibreOffice's ribbon tabs):
 * one entry for the whole row, so a teacher can point at "the tabs". Built by code from the words' rectangles.
 */
function tabRows(textEntries, boxes, frame) {
  const out = [];
  const used = new Set();
  for (const t of textEntries) {
    if (used.has(t)) continue;
    const row = textEntries.filter((u) => !used.has(u) && Math.abs((u.y + u.h / 2) - (t.y + t.h / 2)) <= Math.max(4, t.h * 0.5)).sort((a, b) => a.x - b.x);
    if (row.length < 4) continue;
    const x0 = row[0].x, x1 = row.at(-1).x + row.at(-1).w;
    if (x1 - x0 < frame.w * 0.3) continue;
    const tabs = row.filter((u) => (boxes || []).some((b) => b.kind === 'tab' && norm(b.name) === norm(u.name)));
    if (tabs.length < Math.ceil(row.length * 0.6)) continue;
    row.forEach((u) => used.add(u));
    const y0 = Math.min(...row.map((u) => u.y)), y1 = Math.max(...row.map((u) => u.y + u.h));
    out.push({ name: 'Tabs', role: 'tabs', x: x0 - 6, y: y0 - 4, w: x1 - x0 + 12, h: y1 - y0 + 8, conf: Math.min(...row.map((u) => u.conf)), members: row.map((u) => u.id) });
  }
  return out;
}

/**
 * One map from the list, the words and the picture boxes. The list wins where both have a thing.
 *  snap   the reader's snapshot (its elements are named with judge.appHints first)
 *  words  phrases() output (snapshot space)
 *  boxes  [{ name, kind: 'tab'|'button'|'group'|'area'|'box', x, y, w, h }] from the vision model (snapshot space)
 *  separators  x of thin vertical lines in the blind bands (a ribbon's group separators), snapshot space
 *  bands  the blind bands the picture was read in: a picture box is cut to the band it sits in
 * Entry: { id, name, role, source: 'list'|'text'|'picture', x, y, w, h, conf, ring: boolean, listId? }
 */
function buildMap({ snap, words = [], boxes = [], separators = [], bands = [] }) {
  const f = frameOf(snap);
  const entries = [];
  const listEls = nameUnnamed(appHints(snap).filter((e) => e.w > 0 && e.h > 0 && !e.offscreen && intersect(rectOf(e), f)), f);
  for (const e of listEls) {
    if (['tablist', 'recent-list'].includes(e.role)) { entries.push({ id: e.id, name: e.role === 'tablist' ? 'Sheet tabs' : 'Recent list', role: e.role, source: 'list', ...rectOf(e), conf: 1, ring: true, listId: e.id }); continue; }
    entries.push({ id: e.id, name: String(e.name).slice(0, 80), role: e.role, source: 'list', ...rectOf(e), conf: 1, ring: true, listId: e.id, ...(e.value != null && !DOCUMENT_ROLES.has(e.role) ? { value: e.value } : {}), ...(e.desc ? { desc: e.desc } : {}) });
  }
  const docs = documentRects(snap);
  const listed = entries.slice();
  // a word inside a listed control is that control's label: the list already has it
  const labelOf = (p) => listed.find((e) => centreIn(p, e) && e.w * e.h <= 400 * 120 && !['toolbar', 'menubar', 'statusbar', 'grid', 'tablist'].includes(e.role));
  let t = 0;
  for (const p of words) {
    if (docs.some((d) => centreIn(p, d))) continue;            // the person's document is never read
    if (!intersect(p, f)) continue;
    const owner = labelOf(p);
    if (owner) continue;
    if (listed.some((e) => norm(e.name) === norm(p.text) && iou(e, p) > 0.2)) continue;
    const conf = Math.max(0, Math.min(1, (p.conf ?? 100) / 100));
    entries.push({ id: `t${++t}`, name: p.text.slice(0, 60), role: 'text', source: 'text', x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), h: Math.round(p.h), conf: Math.round(conf * 100) / 100, ring: conf >= RING_MIN });
  }
  // the model's boxes, checked and corrected against the exact words (calibrate); unchecked boxes are not trusted
  const textNow = entries.filter((e) => e.source === 'text');
  const cal = calibrate(boxes, textNow.map((e) => ({ text: e.name, x: e.x, y: e.y, w: e.w, h: e.h })));
  entries.fit = cal.fit; entries.fitWhy = cal.why || null;
  for (const r of tabRows(textNow, boxes, f)) {
    entries.push({ id: `r${entries.filter((e) => e.role === 'tabs').length + 1}`, name: r.name, role: 'tabs', source: 'text', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h), conf: Math.round(r.conf * 100) / 100, ring: r.conf >= RING_MIN, members: r.members });
    for (const id of r.members) { const m = entries.find((e) => e.id === id); if (m) m.role = 'tab'; }
  }
  let k = 0;
  for (const b of cal.boxes) {
    const kind = ['tab', 'button', 'group', 'area', 'box'].includes(b?.kind) ? b.kind : 'button';
    const name = String(b?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) continue;
    let box = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) };
    const band = bands.find((bd) => centreIn(box, bd));
    if (band) { const cut = intersect(box, band); if (cut) box = cut; }
    if (badBox(box, f, { docs, kind })) continue;
    // the list (or a word with the same name in the same place) already has it
    // (a word with the group's name inside a bigger group box is its label, not the same thing: the group stays)
    const same = entries.find((e) => (norm(e.name) === norm(name) && (e.source === 'list' ? iou(e, box) > 0.15 || centreIn(e, box) : kind === 'group' || kind === 'area' ? iou(e, box) > 0.5 : centreIn(e, box) || centreIn(box, e) || !b.fitted)) || (e.source === 'list' && iou(e, box) > 0.6));
    if (same) continue;
    // the picture's box is surer when words the text reader found agree with it: its name inside it
    const agree = entries.find((e) => e.source === 'text' && centreIn(e, box) && (norm(name).includes(norm(e.name)) || norm(e.name).includes(norm(name))));
    // checked against the words: a group that holds its own printed name is sure; an icon box is near, not exact
    let conf = !b.fitted ? 0.35 : agree ? 0.75 : kind === 'area' ? 0.55 : 0.5;
    // a group's sides are the separator lines on each side of its printed name (seen in the picture, by code)
    if (kind === 'group' && agree && separators.length) {
      const left = Math.max(...separators.filter((x) => x <= agree.x && agree.x - x < 700), -Infinity);
      const right = Math.min(...separators.filter((x) => x >= agree.x + agree.w && x - (agree.x + agree.w) < 700), Infinity);
      const x0 = Number.isFinite(left) ? left + 1 : Math.max(f.x, Math.min(box.x, agree.x)), x1 = Number.isFinite(right) ? right - 1 : Math.max(box.x + box.w, agree.x + agree.w);
      if (x1 - x0 >= agree.w) { box = { ...box, x: x0, w: x1 - x0 }; if (Number.isFinite(left) || Number.isFinite(right)) conf = 0.85; }
    }
    entries.push({ id: `p${++k}`, name, role: kind, source: 'picture', ...box, conf, ring: conf >= RING_MIN, ...(b.fitted ? {} : { unchecked: true }) });
    // a group's printed name ("Clipboard" under its buttons) is the group: one entry, the group's box
    if (agree && ['group', 'area'].includes(kind) && norm(agree.name) === norm(name)) entries.splice(entries.indexOf(agree), 1);
  }
  return entries;
}

// ---------------------------------------------------------------- G4: places in words, written by code
const short = (e) => (e.role === 'tablist' ? 'the sheet tabs' : `"${e.name}"`);
const hOverlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
const vOverlap = (a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
/** Where in the window, in thirds: "at the top left of the window". */
function thirds(r, f) {
  if (!(f.w > 0 && f.h > 0)) return '';
  const cx = (r.x + r.w / 2 - f.x) / f.w, cy = (r.y + r.h / 2 - f.y) / f.h;
  const wide = r.w >= f.w * 0.7, tall = r.h >= f.h * 0.7;
  const row = cy < 1 / 3 ? 'top' : cy > 2 / 3 ? 'bottom' : 'middle';
  const col = cx < 1 / 3 ? 'left' : cx > 2 / 3 ? 'right' : 'middle';
  if (wide && tall) return 'over most of the window';
  if (wide) return row === 'middle' ? 'across the middle of the window' : `across the ${row} of the window`;
  if (tall) return col === 'middle' ? 'down the middle of the window' : `down the ${col} side of the window`;
  if (row === 'middle' && col === 'middle') return 'in the middle of the window';
  if (row === 'middle') return `on the ${col} of the window`;
  return `at the ${row}${col === 'middle' ? '' : ` ${col}`} of the window`;
}
/**
 * Where a map entry is, in plain words, from the rectangles only: the window third, then the neighbours on the same
 * row ("between Home and Layout"), or the thing it sits under, or the bar it is in.
 */
function placeWords(entry, map, frame) {
  if (!entry) return '';
  const f = frame || { x: 0, y: 0, w: 0, h: 0 };
  const parts = [thirds(entry, f)].filter(Boolean);
  // a place Sabi is not sure of (a picture box the words could not check) gets the window third only
  if ((entry.conf ?? 1) < 0.5) return parts.join(', ');
  const sure = (e) => (e.conf ?? 1) >= RING_MIN && e.role !== 'tabs';
  const others = (map || []).filter((e) => e !== entry && e.id !== entry.id && sure(e) && e.w > 0 && e.h > 0 && !contains(e, entry, 1) && !contains(entry, e, 1) && e.name && !DOCUMENT_ROLES.has(e.role));
  // the same row: things of a similar height that overlap it vertically
  const row = others.filter((e) => vOverlap(e, entry) >= Math.min(e.h, entry.h) * 0.5 && e.h <= entry.h * 2.5 && entry.h <= e.h * 2.5);
  const gapMax = Math.max(120, entry.h * 8);   // the tabs of a ribbon sit 50 to 100 px apart
  const left = row.filter((e) => e.x + e.w <= entry.x + 3 && entry.x - (e.x + e.w) <= gapMax).sort((a, b) => (b.x + b.w) - (a.x + a.w))[0];
  const right = row.filter((e) => e.x >= entry.x + entry.w - 3 && e.x - (entry.x + entry.w) <= gapMax).sort((a, b) => a.x - b.x)[0];
  if (left && right) parts.push(`between ${short(left)} and ${short(right)}`);
  else if (left) parts.push(`just right of ${short(left)}`);
  else if (right) parts.push(`just left of ${short(right)}`);
  else {
    // (a small button above a long row is no landmark for it: "under Minimize" helps nobody)
    const above = others.filter((e) => hOverlap(e, entry) >= Math.min(e.w, entry.w) * 0.3 && e.w >= entry.w * 0.3 && e.y + e.h <= entry.y + 3 && entry.y - (e.y + e.h) <= 40).sort((a, b) => (b.y + b.h) - (a.y + a.h))[0];
    if (above && above.w < f.w * 0.9) parts.push(`under ${short(above)}`);
  }
  // the bar or group it is in (the smallest one that holds it)
  const holder = (map || []).filter((e) => e !== entry && (e.conf ?? 1) >= RING_MIN && ['toolbar', 'menubar', 'statusbar', 'group', 'area', 'tablist', 'tabs'].includes(e.role) && contains(e, entry, 2) && areaOf(e) > areaOf(entry) * 1.5)
    .sort((a, b) => areaOf(a) - areaOf(b))[0];
  if (holder) parts.push(holder.role === 'tabs' ? 'in the row of tabs' : `in ${holder.role === 'group' ? `the ${short(holder)} group` : /\b(bar|ribbon|area|panel|sidebar|toolbar)\b/i.test(holder.name) ? `the ${holder.name}` : short(holder)}`);
  return parts.join(', ');
}
/** One sentence: "It is at the top left of the window, between "Home" and "Layout"." */
const placeSentence = (entry, map, frame) => { const w = placeWords(entry, map, frame); return w ? `It is ${w}.` : ''; };

// ---------------------------------------------------------------- G4: finding a thing the person names
const ROLE_WORDS = /\b(tab|tabs|button|buttons|menu|icon|key|box|field|bar|toolbar|ribbon|group|section|area|panel|option|link|thing|part)$/;
const STOP = /^(the|a|an|this|that|my|your)\s+/;
/**
 * "where is the insert tab" -> { kind: 'where', name: 'insert tab' }; "what is the Name Box for" -> { kind: 'what', ... }.
 * null when the question is not about one named thing.
 */
function namedQuestion(text) {
  const t = norm(text).replace(/\s+/g, ' ');
  const m = /^(?:please\s+)?(?:where\s+(?:is|are|can i find|do i find|will i see|s)|how\s+(?:do|can)\s+i\s+find|show\s+me|point\s+(?:to|at)|find)\s+(.+?)(?:\s+(?:on|in)\s+(?:the\s+)?(?:screen|window|app|here))?$/.exec(t);
  if (m) return { kind: 'where', name: m[1].replace(STOP, '').trim() };
  const w = /^what\s+(?:is|are|does)\s+(.+?)(?:\s+(?:for|do|mean|used for))?$/.exec(t);
  if (w && w[1].split(' ').length <= 5 && !/^(this|that|it|these|those)$/.test(w[1])) return { kind: 'what', name: w[1].replace(STOP, '').trim() };
  return null;
}
/** The map entry that best matches a name the person used, or null. Exact names first, then without "tab", "button"… */
function findByName(map, name) {
  const want = norm(name).replace(STOP, '');
  if (!want) return null;
  const bare = want.replace(ROLE_WORDS, '').trim() || want;
  const score = (e) => {
    const n = norm(e.name);
    if (!n) return 0;
    if (n === want) return 100;
    if (n === bare) return 90;
    if (n.replace(ROLE_WORDS, '').trim() === bare) return 85;
    const ws = bare.split(' '), ns = n.split(' ');
    if (ws.length > 1 && ws.every((w) => ns.includes(w))) return 70;
    return 0;
  };
  const roleWord = (ROLE_WORDS.exec(want) || [])[1] || '';
  const fits = (e) => !roleWord || ({ tab: ['tab', 'text', 'tablist'], tabs: ['tab', 'tablist', 'text'], button: ['button', 'text', 'tab'], box: ['textbox', 'combobox', 'text', 'box'], bar: ['toolbar', 'menubar', 'statusbar', 'text', 'area'], group: ['group', 'area'], section: ['group', 'area'] }[roleWord] || null)?.includes(e.role) !== false;
  const hits = (map || []).map((e) => ({ e, s: score(e) + (fits(e) ? 5 : 0) + e.conf })).filter((x) => x.s >= 70).sort((a, b) => b.s - a.s || b.e.conf - a.e.conf);
  return hits[0]?.e || null;
}

/** The map as THINGS ON THE SCREEN for the planner (ids, roles, names, places inside the window). */
function mapForBrain(map, snap) {
  const f = frameOf(snap);
  const local = snap?.coords === 'screen';
  return map.slice(0, 150).map((e) => ({
    id: e.id, role: e.role, name: e.name,
    x: local ? e.x - f.x : e.x, y: local ? e.y - f.y : e.y, w: e.w, h: e.h,
    ...(e.value != null ? { value: String(e.value).slice(0, 60) } : {}),
    ...(e.source !== 'list' ? { note: e.source === 'text' ? 'words seen on the screen' : 'seen in the picture' } : {}),
  }));
}

/** Map entries in the log: source, rectangle, confidence (names of the app's own parts only, no values). */
const mapLogLine = (e) => `${e.id} ${e.source} ${e.role} "${String(e.name).slice(0, 40)}" ${e.x},${e.y} ${e.w}x${e.h} conf ${e.conf}${e.ring ? '' : ' (no ring)'}`;

module.exports = {
  coverage, listQuality, blindAreas, documentRects, phrases, badBox, nameUnnamed, buildMap, calibrate, tabRows, placeWords, placeSentence, thirds,
  namedQuestion, findByName, mapForBrain, mapLogLine, intersect, iou, contains, frameOf, RING_MIN, WRAPPER,
};
