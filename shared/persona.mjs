// Sabi, the teacher character. One SVG rig, animated purely by CSS (shared/persona.css)
// so the web app and the Electron desktop helper render the exact same character.
// Art direction (docs/design/DESIGN_DIRECTION.md): lazy-drawn ink doodle. Wobbly single-weight
// outline, flat fills. Real eyes (white, iris, pupil, glint) that follow the pointer;
// personality lives in the eyes, brows and motion, not in costume detail.
// State is set with data-state on the wrapper; data-look picks the headwear
// ('gele' = loose green wrap, female voice; 'fila' = amber cap, male voice).
// No ids inside the SVG, so many copies can live on one page.

/** The seven working states the app drives, then five extra emotions. */
export const PERSONA_STATES = ['idle', 'listening', 'thinking', 'speaking', 'drawing', 'pointing', 'yourTurn', 'celebrate'];
/** Where the lit tip of Sabi's pointing stick is, as a fraction of the rig's box (it reaches outside the box, up and to the left). */
export const POINTER_TIP = { x: -14 / 120, y: 50 / 120 };
export const PERSONA_EMOTIONS = ['curious', 'surprised', 'oops', 'wink', 'proud'];

/** Short status copy, written in Sabi's voice. Never claims AI when the step is scripted. */
export const PERSONA_COPY = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Talking',
  drawing: 'Drawing',
  pointing: 'Look here',
  yourTurn: 'Your turn',
  celebrate: 'Correct',
  curious: 'Tell me more',
  surprised: 'Good question',
  oops: 'Not correct. Let us try again',
  wink: 'Here is a hint',
  proud: 'You finished',
};

const eye = (side, cx, cy) => `
      <g class="sp-eye sp-eye-${side}">
        <ellipse class="sp-white" cx="${cx}" cy="${cy}" rx="5.6" ry="6.3"/>
        <g class="sp-look">
          <circle class="sp-iris" cx="${cx}" cy="${cy + 0.3}" r="3.5"/>
          <circle class="sp-pupil" cx="${cx}" cy="${cy + 0.3}" r="1.9"/>
          <circle class="sp-glint" cx="${cx + 1.4}" cy="${cy - 1.3}" r="1.05"/>
        </g>
        <g class="sp-lid">
          <path class="sp-lidskin" d="M${cx - 6.6} ${cy - 7.6} H${cx + 6.6} V${cy - 0.9} Q${cx} ${cy + 1.1} ${cx - 6.6} ${cy - 0.9} Z"/>
          <path class="sp-lidline" d="M${cx - 5.7} ${cy - 0.7} Q${cx} ${cy + 1.2} ${cx + 5.7} ${cy - 0.7}"/>
        </g>
      </g>`;

// Every outline below is deliberately a little wobbly: hand-drawn, one pass, no cleanup.
export const PERSONA_INNER = `
<g class="sp-rig">
  <path class="sp-body" d="M31 121 C30.2 104 43 96.5 59.6 97.2 C76 96.3 89.6 103.4 89.2 121"/>
  <path class="sp-collar" d="M51 99.5 Q60 107.5 69.4 99"/>
  <g class="sp-head">
    <path class="sp-ear" d="M30.5 63 Q25.6 62.2 26.2 67.8 Q26.8 72.6 31.4 71.6"/>
    <path class="sp-ear" d="M89.5 63 Q94.6 62.4 93.9 68 Q93.2 72.8 88.7 71.5"/>
    <path class="sp-face" d="M60.8 33.6 C78 33 91.2 46 90.4 63.2 C89.6 80.8 77.4 92.6 60.2 92.2 C43.6 92.8 30.4 80.2 29.9 63.8 C29.4 46.8 43 34.4 60.8 33.6 Z"/>
    <g class="sp-gele">
      <path class="sp-wrap" d="M30.6 55.4 C27 35.8 42.4 21.6 60.4 22.4 C78.8 21.2 93.8 34.6 89.6 55 C82.4 45.2 71 41.8 60.3 42.2 C49 41.6 38 45.6 30.6 55.4 Z"/>
      <path class="sp-wrapline" d="M38.4 42.6 C48 36.2 72.6 35.8 82 42.2"/>
      <path class="sp-knot" d="M80.5 27.8 C84.6 19.4 94.8 18.6 97.2 24.2 C92.6 23.6 87.8 26.4 86 31.4"/>
    </g>
    <g class="sp-fila">
      <path class="sp-cap" d="M32.8 52 C32.2 32.4 87.6 31 87.8 50 C73.8 43.2 46.6 43.6 32.8 52 Z"/>
      <path class="sp-capline" d="M40.5 42.8 C52 38.4 69 38.2 80 42.4"/>
    </g>
    <g class="sp-eyes">${eye('l', 50, 65.2)}${eye('r', 70.4, 65)}
    </g>
    <path class="sp-happy sp-happy-l" d="M44.6 66.4 Q50 59.4 55.4 66.2"/>
    <path class="sp-happy sp-happy-r" d="M65 66.2 Q70.4 59.2 75.8 66.4"/>
    <path class="sp-brow sp-brow-l" d="M43.8 54.6 Q49.6 51.2 55.4 54"/>
    <path class="sp-brow sp-brow-r" d="M65 54 Q70.8 51 76.6 54.4"/>
    <circle class="sp-cheek" cx="42.4" cy="76" r="3.4"/>
    <circle class="sp-cheek" cx="78" cy="75.8" r="3.4"/>
    <path class="sp-sweat" d="M84.2 55.4 Q88 61.4 84.4 63.4 Q80.8 61.6 84.2 55.4 Z"/>
    <path class="sp-mouth sp-smile" d="M52.4 79.4 Q60.2 86.6 68 79.2"/>
    <path class="sp-mouth sp-flat" d="M55.4 81.4 Q60.4 80 65 81.8"/>
    <path class="sp-mouth sp-wob" d="M53.6 82.4 Q56.8 79.2 60.2 82 Q63.6 84.8 66.8 81.4"/>
    <ellipse class="sp-mouth sp-oh" cx="60.2" cy="82.4" rx="3.5" ry="4.3"/>
    <path class="sp-mouth sp-grin" d="M51.4 78.4 Q60.2 80.6 69 78.2 Q67.2 88.6 60.2 88.6 Q53.2 88.6 51.4 78.4 Z"/>
    <g class="sp-mouth sp-talk"><path d="M53.4 78.6 Q60.2 77.6 67 78.8 Q65.8 88.6 60 88.4 Q54.4 88.4 53.4 78.6 Z"/></g>
  </g>
  <g class="sp-listen"><path d="M18.6 60 Q14.8 67 18.9 74"/><path d="M12 55.5 Q6.2 67 12.3 78.5"/></g>
  <g class="sp-think"><circle cx="99.4" cy="40.6" r="2.2"/><circle cx="105.6" cy="31.4" r="3.1"/><circle cx="112" cy="20.4" r="4.2"/></g>
  <g class="sp-pen">
    <circle class="sp-hand" cx="94.4" cy="103.2" r="6.4"/>
    <path class="sp-pencil" d="M91 111.4 L111.6 88.4"/>
    <path class="sp-nib" d="M89.2 114 L91.5 108.4 L94.4 111 Z"/>
  </g>
  <g class="sp-point">
    <path class="sp-stick" d="M23 98 L-13 51"/>
    <circle class="sp-tip-halo" cx="-14" cy="50" r="7"/>
    <circle class="sp-tip" cx="-14" cy="50" r="3.6"/>
    <circle class="sp-hand" cx="25" cy="101" r="6.4"/>
  </g>
  <g class="sp-offer">
    <path class="sp-hand" d="M86 106 C88.4 98.6 101.6 95.8 110.8 99.4 C113 101.2 111 104 107.4 103.8 L100 103.8 C103.8 105.8 103.4 109.6 98 110.6 C92.4 111.6 87.2 109.8 86 106 Z"/>
  </g>
  <g class="sp-spark"><path d="M15 29 l1.8 4.6 4.6 1.8 -4.6 1.8 -1.8 4.6 -1.8 -4.6 -4.6 -1.8 4.6 -1.8 Z"/><path d="M103.6 64 l1.3 3.3 3.3 1.3 -3.3 1.3 -1.3 3.3 -1.3 -3.3 -3.3 -1.3 3.3 -1.3 Z"/></g>
</g>`;

export const PERSONA_SVG = `<svg class="sp-svg" viewBox="0 0 120 120" aria-hidden="true" focusable="false">${PERSONA_INNER}</svg>`;

/**
 * Make every Sabi on the page look toward the pointer. Sets --sp-lx / --sp-ly (-1..1) on each
 * .sabi-persona; the CSS moves only the irises, so it layers with any state. Returns a cleanup fn.
 */
export function attachGaze(root = document) {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  let raf = 0, x = 0, y = 0;
  // Read every rect first, then write every style, so one pointer move costs one layout at most.
  const tick = () => {
    raf = 0;
    const els = root.querySelectorAll('.sabi-persona'), out = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < -200 || r.top > innerHeight + 200) { out.push(null); continue; }
      const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height * 0.54);
      const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 140);
      out.push([((dx / d) * k).toFixed(2), ((dy / d) * k).toFixed(2)]);
    }
    els.forEach((el, i) => { const v = out[i]; if (!v) return; el.style.setProperty('--sp-lx', v[0]); el.style.setProperty('--sp-ly', v[1]); });
  };
  const on = (e) => { x = e.clientX; y = e.clientY; raf ||= requestAnimationFrame(tick); };
  addEventListener('pointermove', on, { passive: true });
  return () => { removeEventListener('pointermove', on); if (raf) cancelAnimationFrame(raf); };
}
