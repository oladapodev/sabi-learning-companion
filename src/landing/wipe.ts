// Leaving the landing page. A flat disc of the current field colour grows out of the button you
// pressed, a flat disc of the page colour follows it, the route changes underneath, then the
// cover goes away. `change` is called exactly once, and the cover is always removed.

let busy = false;
let origin: { x: number; y: number } | null = null;

/** Remember where the visitor pressed, so the disc grows out of that spot. */
export function setWipeOrigin(x: number, y: number) { origin = { x, y }; }

export function eraserWipe(change: () => void) {
  if (busy) return;
  let changed = false;
  const run = () => { if (changed) return; changed = true; change(); };
  const at = origin ?? { x: innerWidth / 2, y: innerHeight * 0.62 };
  origin = null;
  const el = document.createElement('div');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof el.animate !== 'function') { run(); return; }
  busy = true;

  const lp = document.querySelector('.lp');
  const field = (lp && getComputedStyle(lp).getPropertyValue('--field').trim()) || '#4D8DFF';
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0A0A0B';
  const R = Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y)) + 8;
  const disc = (r: number) => `circle(${r}px at ${at.x}px ${at.y}px)`;

  el.className = 'sabi-wipe';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;inset:0;z-index:1000;pointer-events:auto;';
  const layer = (colour: string) => {
    const d = document.createElement('div');
    d.style.cssText = `position:absolute;inset:0;background:${colour};clip-path:${disc(0)};`;
    el.appendChild(d); return d;
  };
  const colour = layer(field), base = layer(bg);
  document.body.appendChild(el);

  let cleaned = false;
  const cleanup = () => { if (cleaned) return; cleaned = true; el.remove(); busy = false; };
  const safety = window.setTimeout(() => { try { run(); } finally { cleanup(); } }, 2600);

  const grow = { duration: 520, easing: 'cubic-bezier(.65,0,.3,1)', fill: 'forwards' as const };
  colour.animate([{ clipPath: disc(0) }, { clipPath: disc(R) }], grow);
  base.animate([{ clipPath: disc(0) }, { clipPath: disc(R) }], { ...grow, delay: 160 }).finished
    .then(() => { run(); return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); })
    .then(() => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' }).finished)
    .catch((e) => { run(); console.error(e); })
    .finally(() => { clearTimeout(safety); cleanup(); });
}
