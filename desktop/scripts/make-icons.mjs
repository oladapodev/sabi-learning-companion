// Draws the Sabi app icon from the real character rig (shared/persona.*), so the icon is always the same Sabi
// as in the app. Writes desktop/build/icon.png (1024), desktop/build/icons/<n>x<n>.png, the tray pictures and
// public/favicon.png. Then `python3 desktop/scripts/make-ico.py` turns the PNG into icon.ico.
// Run: node desktop/scripts/make-icons.mjs
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PERSONA_SVG } from '../../shared/persona.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'desktop', 'build');
const css = await readFile(join(ROOT, 'shared', 'persona.css'), 'utf8');
await mkdir(join(OUT, 'icons'), { recursive: true });

/** One flat blue tile with Sabi standing on its bottom edge. `tile:false` = Sabi's head only, for the tray. */
const html = ({ tile }) => `<!doctype html><meta charset="utf-8"><style>${css}
  html, body { margin: 0; background: transparent; }
  .tile { position: relative; width: 1024px; height: 1024px; overflow: hidden; border-radius: ${tile ? 232 : 0}px; background: ${tile ? '#2B6BF3' : 'transparent'}; }
  .sabi-persona { --sp-size: ${tile ? 1010 : 1180}px; position: absolute; left: 50%; bottom: ${tile ? -64 : -330}px; translate: -50% 0; animation: none !important; }
  .sabi-persona * { animation: none !important; transition: none !important; }
  .sp-ring { display: none; }
</style><div class="tile"><span class="sabi-persona" data-state="idle" data-look="gele"><span class="sp-ring"></span>${PERSONA_SVG}</span></div>`;

const b = await chromium.launch();
const shot = async (opts, size, file) => {
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: size / 1024 });
  await p.setContent(html(opts)); await p.waitForTimeout(150);
  await p.locator('.tile').screenshot({ path: file, omitBackground: true });
  await p.close();
};
await shot({ tile: true }, 1024, join(OUT, 'icon.png'));
for (const n of [16, 32, 48, 64, 128, 256, 512, 1024]) await shot({ tile: true }, n, join(OUT, 'icons', `${n}x${n}.png`));
await shot({ tile: false }, 32, join(OUT, 'tray.png'));
await shot({ tile: false }, 64, join(OUT, 'tray@2x.png'));
await shot({ tile: true }, 192, join(ROOT, 'public', 'favicon.png'));
await b.close();
console.log('icons written to', OUT);
