// Building the screen map of one app window (G2 + G3): the list first; when the list is poor, ONE picture of that
// app's window (never the whole screen), its words read on this computer, and labelled boxes from the vision model,
// merged in lib/screenmap.cjs. Electron-free; the engine passes its control helper, text reader and brain.
// Tested with fakes in desktop/tests/mapper.test.cjs; live in tests/sandbox/teach-map.cjs.
//
// Spaces: S = the snapshot's own space (window places, or screen places for X11 apps); L = logical screen pixels;
// M = monitor picture pixels; P = pixels of one picture sent to the model.
const { spaces, pictureToMonitor } = require('./locate.cjs');
const { cropFor, intersect } = require('./look.cjs');
const { listQuality, blindAreas, documentRects, phrases, buildMap, mapLogLine, frameOf } = require('./screenmap.cjs');

/** Converters between the snapshot's space and the screen, for one window place. */
function converters(snap, win, disp, mon) {
  const f = frameOf(snap);
  const local = snap?.coords !== 'screen';
  const sp = spaces(disp, mon);
  const sToL = (r) => (local ? { x: win.x + r.x - f.x, y: win.y + r.y - f.y, w: r.w, h: r.h } : { ...r });
  const lToS = (r) => (local ? { x: r.x - win.x + f.x, y: r.y - win.y + f.y, w: r.w, h: r.h } : { ...r });
  return { sToL, lToS, sToM: (r) => sp.toM(sToL(r)), mToS: (r) => lToS(sp.toL(r)) };
}
const round = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

/**
 * createMapper({ control, ocr, brain, log, now }) -> { build(opts) }
 * build({ snap, win (L rect of the window, known and checked), disp, mon, canPicture: { ok, why }, selfMasks (M),
 *         app, taskId, signal, why, vision (false: words only), keep (boxes of an earlier map, true places) }) ->
 *   { entries, quality, picture: boolean, why, ms: { shot, ocr, vision, total }, model, taskId, words, boxes }
 */
function createMapper({ control, ocr = null, brain = null, log = () => {}, now = Date.now } = {}) {
  async function build({ snap, win, disp, mon, canPicture = { ok: false, why: 'no permission' }, selfMasks = [], app = '', taskId = null, signal, why = null, vision = true, keep = [] }) {
    const t0 = now();
    const quality = listQuality(snap);
    const out = { entries: [], quality, picture: false, why: null, ms: { shot: 0, ocr: 0, vision: 0, total: 0 }, model: null, taskId, words: [], boxes: [] };
    const listOnly = () => { out.entries = buildMap({ snap }); out.ms.total = now() - t0; return out; };
    const reason = why || (quality.poor ? `the list is poor: ${quality.why}` : null);
    if (!reason) { log(`[look] list only: ${quality.why}`); return listOnly(); }
    if (!canPicture.ok || !win || !snap?.ok) { out.why = `${reason}; no picture: ${canPicture.why || 'the window place is not known'}`; log(`[look] ${out.why}`); return listOnly(); }
    const cv = converters(snap, win, disp, mon);
    const crop = cropFor(win, disp, mon);
    if (!crop) { out.why = `${reason}; no picture: the window is not on the screen Sabi can see`; log(`[look] ${out.why}`); return listOnly(); }
    // the person's document (the sheet grid, a page) is blacked out: it is never read or sent
    const docMasks = documentRects(snap).map((r) => round(cv.sToM(r)));
    const mask = [...selfMasks, ...docMasks].slice(0, 8);
    const ts = now();
    const shot = await control.shot({ crop, maxWidth: Math.min(1280, crop.w), quality: 75, mask });
    out.ms.shot = now() - ts;
    if (!shot?.ok) { out.why = `${reason}; the picture failed (${shot?.error || 'no picture'})`; log(`[look] ${out.why}`); return listOnly(); }
    out.picture = true; out.why = reason; out.shot = shot;
    log(`[look] picture of the ${app || 'app'} window only, because ${reason}: ${shot.w}x${shot.h} px (window ${crop.w}x${crop.h}), ${out.ms.shot} ms, ${docMasks.length} document area(s) blacked out`);
    // 1) words, read on this computer, in the blind parts only (2x, grey, dark themes turned light)
    const wordsS = [];
    const readWords = async () => {
      if (!ocr) return;
      const t1 = now();
      for (const a of blindAreas(snap, quality.cov || undefined).slice(0, 4)) {
        const m = intersect(round(cv.sToM(a)), crop);
        if (!m || m.w < 16 || m.h < 12) continue;
        const png = await control.shot({ crop: m, reuse: true, format: 'png', zoom: 2, invert: 'auto' });
        if (!png?.ok || !png.png) continue;
        const r = await ocr.read(png.png);
        if (!r.ok) { log(`[look] text reader failed: ${r.error}`); continue; }
        const z = png.zoom || 2;
        for (const w of r.words) wordsS.push({ ...w, ...cv.mToS({ x: png.region.x + w.x / z, y: png.region.y + w.y / z, w: w.w / z, h: w.h / z }) });
      }
      out.ms.ocr = now() - t1;
    };
    // 2) labelled boxes for things without words, from the vision model (in parallel with the words)
    const boxesS = [];
    const askVision = async () => {
      // a second look for one name (the person asked about it) reads the words again and keeps the earlier boxes
      if (!vision) { for (const k of keep) boxesS.push({ ...k, fitted: true }); return; }
      if (!brain?.lesson) return;
      const t2 = now();
      const known = buildMap({ snap }).slice(0, 120).map((e) => ({ id: e.id, role: e.role, name: e.name, x: 0, y: 0, w: 1, h: 1 }));
      const b = await brain.lesson({ kind: 'map', task: 'map the app window', app, image: shot.jpeg, w: shot.w, h: shot.h, withPicture: true, taskId, screen: { app, title: '', elements: known } }, signal);
      out.ms.vision = now() - t2;
      if (b?.taskId) out.taskId = b.taskId;
      if (!b || b.error) { log(`[look] vision model gave no boxes: ${b?.error || 'no answer'} (${out.ms.vision} ms)`); return; }
      out.model = b.provider || null;
      for (const it of b.items || []) {
        if (!it?.box) continue;
        const m = pictureToMonitor(it.box, shot, shot.region);
        boxesS.push({ name: it.name, kind: it.kind, ...round(cv.mToS(m)) });
      }
      log(`[look] vision model ${b.provider || '?'} gave ${boxesS.length} boxes in ${out.ms.vision} ms`);
    };
    // 3) the separators between a ribbon's groups (thin vertical lines in the blind bands), from the same frame
    const seps = [];
    const findLines = async () => {
      for (const bd of (quality.cov?.bands || []).slice(0, 2)) {
        const m = intersect(round(cv.sToM(bd)), crop);
        if (!m || m.h < 40) continue;
        const v = await control.shot({ crop: m, reuse: true, format: 'vlines' }).catch(() => null);
        if (v?.ok) for (const x of v.lines || []) seps.push(Math.round(cv.mToS({ x, y: m.y, w: 0, h: 0 }).x));
      }
    };
    await Promise.all([readWords().then(findLines), askVision()]);
    const ph = phrases(wordsS);
    out.words = ph; out.boxes = boxesS;
    if (ocr) log(`[look] text reader: ${wordsS.length} words, ${ph.length} labels in ${out.ms.ocr} ms`);
    out.entries = buildMap({ snap, words: ph, boxes: boxesS, separators: seps, bands: quality.cov?.bands || [] });
    out.fit = out.entries.fit || null;
    out.ms.total = now() - t0;
    log(`[look] the model's boxes ${out.fit ? `checked against ${out.fit.pairs} words and corrected (x ${out.fit.ax.toFixed(2)}, y ${out.fit.ay.toFixed(2)}, error ${out.fit.err} px)` : `not checked: ${out.entries.fitWhy || 'no boxes'} (no rings on them)`}${seps.length ? `; ${seps.length} group separators seen` : ''}`);
    const by = (src) => out.entries.filter((e) => e.source === src).length;
    log(`[look] map: ${out.entries.length} parts (list ${by('list')}, words ${by('text')}, picture ${by('picture')}) in ${out.ms.total} ms`);
    for (const e of out.entries.filter((x) => x.source !== 'list')) log(`[map] ${mapLogLine(e)}`);
    return out;
  }
  return { build };
}

module.exports = { createMapper, converters };
