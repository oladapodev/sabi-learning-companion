// Finding a thing on the screen from a picture, in two passes (docs/design/COMPUTER_HELPER_REPORT.md, "Locate"):
// pass 1 on the whole picture gives a coarse box; the control helper cuts a zoomed crop around it from the SAME frame;
// pass 2 on the crop gives the exact box. When the two passes disagree, the answer is marked unsure.
// `ask(body)` is POST /api/helper/locate (one pass). Everything is in monitor pixels (M) on the way out.
const { zoomRegion, pictureToMonitor, centre } = require('./locate.cjs');

function toPicture(box, shot) {
  const kx = shot.w / shot.region.w, ky = shot.h / shot.region.h;
  return { x: (box.x - shot.region.x) * kx, y: (box.y - shot.region.y) * ky, w: box.w * kx, h: box.h * ky };
}
/** Do two boxes point at the same thing? The second centre must sit inside the first box, grown a little. */
function agree(a, b) {
  const c = centre(b), gx = Math.max(10, a.w * 0.35), gy = Math.max(10, a.h * 0.35);
  return c.x >= a.x - gx && c.x <= a.x + a.w + gx && c.y >= a.y - gy && c.y <= a.y + a.h + gy;
}

async function locateOnScreen({ control, ask, target, shot, passes = 2, taskId, maxWidth = 1280, crop, mask }) {
  const t0 = Date.now();
  const s1 = shot || await control.shot({ maxWidth, quality: 70, ...(crop ? { crop } : {}), ...(mask?.length ? { mask } : {}) });
  if (!s1?.ok) return { box: null, error: s1?.error || 'no picture', ms: Date.now() - t0 };
  const r1 = await ask({ image: s1.jpeg, w: s1.w, h: s1.h, target, pass: 1, taskId });
  const ms1 = Date.now() - t0;
  if (!r1?.box) return { box: null, passes: 1, ms: ms1, error: r1?.error || 'not found' };
  const coarse = pictureToMonitor(r1.box, s1, s1.region);
  if (passes < 2) return { box: coarse, sure: true, passes: 1, ms: ms1 };
  const zoom = zoomRegion(coarse, s1.monitor);
  const s2 = await control.shot({ crop: zoom, reuse: true, maxWidth: 768, upscale: true, quality: 80 });
  if (!s2?.ok) return { box: coarse, sure: false, passes: 1, ms: Date.now() - t0 };
  const r2 = await ask({ image: s2.jpeg, w: s2.w, h: s2.h, target, pass: 2, hint: toPicture(coarse, s2), taskId });
  const fine = r2?.box ? pictureToMonitor(r2.box, s2, s2.region) : null;
  const ms = Date.now() - t0;
  if (!fine) return { box: coarse, sure: false, passes: 2, ms };
  return agree(coarse, fine) ? { box: fine, coarse, sure: true, passes: 2, ms } : { box: coarse, fine, sure: false, passes: 2, ms };
}

module.exports = { locateOnScreen, agree, toPicture };
