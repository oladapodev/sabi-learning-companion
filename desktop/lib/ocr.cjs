// Words on the app window, read on THIS computer (G3): nothing leaves the machine, and the boxes are exact.
// tesseract.js 7 (Apache-2.0; WebAssembly, no system install) with the English data from @tesseract.js-data/eng
// (MIT), loaded from the installed package folder: never downloaded at run time, no cache files written.
// Input: a grey PNG from the control helper (`shot { format: 'png', zoom: 2, invert: 'auto' }`); small interface
// text is read far better at twice its size. Output: words with their boxes in the PNG's pixels and a confidence.
const path = require('node:path');

function langDir(variant = '4.0.0_best_int') {
  try { return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), variant); } catch { return null; }
}

/**
 * createOcr({ log }) -> { read(pngBase64 | Buffer, { psm }) -> { ok, words: [{ text, conf, x, y, w, h }], ms }, stop() }
 * One worker, started on first use (about 0.5 s), kept for the next reads.
 */
function createOcr({ log = () => {}, variant = process.env.SABI_OCR_DATA || '4.0.0_best_int', load = () => require('tesseract.js') } = {}) {
  let worker = null, starting = null, failed = null;
  async function start() {
    if (worker) return worker;
    if (failed) throw failed;
    if (!starting) {
      starting = (async () => {
        const t0 = Date.now();
        const dir = langDir(variant);
        if (!dir) throw new Error('the English data for the text reader is not installed');
        const { createWorker, OEM } = load();
        const w = await createWorker('eng', OEM.LSTM_ONLY, { langPath: dir, gzip: true, cacheMethod: 'none', logger: () => {}, errorHandler: (e) => log('text reader:', String(e?.message || e).slice(0, 120)) });
        worker = w;
        log(`text reader ready in ${Date.now() - t0} ms (${variant})`);
        return w;
      })().catch((e) => { failed = e; starting = null; throw e; });
    }
    return starting;
  }
  return {
    async read(png, { psm = '11' } = {}) {
      const t0 = Date.now();
      try {
        const w = await start();
        await w.setParameters({ tessedit_pageseg_mode: String(psm), preserve_interword_spaces: '0' });
        const buf = Buffer.isBuffer(png) ? png : Buffer.from(String(png), 'base64');
        const { data } = await w.recognize(buf, {}, { blocks: true, text: false });
        const words = [];
        for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const x of l.words || []) {
          const bb = x.bbox; if (!bb) continue;
          words.push({ text: String(x.text || '').trim(), conf: Math.round(x.confidence ?? 0), x: bb.x0, y: bb.y0, w: bb.x1 - bb.x0, h: bb.y1 - bb.y0 });
        }
        return { ok: true, words: words.filter((x) => x.text), ms: Date.now() - t0 };
      } catch (e) {
        return { ok: false, error: String(e?.message || e).slice(0, 160), words: [], ms: Date.now() - t0 };
      }
    },
    async stop() { const w = worker; worker = null; starting = null; if (w) await w.terminate().catch(() => {}); },
    get ready() { return !!worker; },
  };
}

module.exports = { createOcr, langDir };
