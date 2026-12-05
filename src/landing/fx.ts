// Motion helpers for the landing page (flat ink). Every animation has an end and stops:
// a line draws, then its flat fill comes in; a number counts to its real value.
import gsap from 'gsap';

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Draw a lazy-drawn picture: each `.ink` line is drawn, then the flat fills come in. Returns the timeline (paused). */
export function drawIn(root: Element, speed = 1) {
  const ink = Array.from(root.querySelectorAll<SVGGeometryElement>('.ink'));
  const fills = Array.from(root.querySelectorAll<SVGElement>('[class*="f-"]'));
  ink.forEach((el) => el.setAttribute('pathLength', '1'));
  const tl = gsap.timeline({ paused: true });
  tl.fromTo(ink, { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.5 * speed, stagger: 0.09 * speed, ease: 'power1.inOut' }, 0)
    .fromTo(fills, { fillOpacity: 0 }, { fillOpacity: 1, duration: 0.3 * speed, stagger: 0.06 * speed }, 0.35 * speed);
  return tl;
}

/** Call `on(true)` when the element comes into view and `on(false)` when it leaves. Returns a cleanup. */
export function watch(el: Element, on: (visible: boolean) => void, threshold = 0.2) {
  let hidden = document.hidden, seen = false;
  const sync = () => on(seen && !hidden);
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync(); }, { threshold });
  io.observe(el);
  const vis = () => { hidden = document.hidden; sync(); };
  document.addEventListener('visibilitychange', vis);
  return () => { io.disconnect(); document.removeEventListener('visibilitychange', vis); };
}

/** Play a timeline once, the first time `el` is seen. */
export function playOnce(el: Element, tl: gsap.core.Timeline, threshold = 0.35) {
  let done = false;
  const stop = watch(el, (v) => { if (v && !done) { done = true; tl.play(); } }, threshold);
  return () => { stop(); tl.kill(); };
}

/** Count the number inside a text ("₦15,100", "20") up from zero to its real value. */
export function countUp(el: Element, duration = 0.9) {
  const text = el.textContent ?? '', m = text.match(/^(\D*)([\d,]+)(\D*)$/);
  if (!m) return null;
  const to = Number(m[2].replace(/,/g, '')), o = { v: 0 }; let shown = -1;
  return gsap.to(o, { v: to, duration, ease: 'power2.out', onUpdate: () => { const v = Math.round(o.v); if (v !== shown) { shown = v; el.textContent = m[1] + v.toLocaleString('en-US') + m[3]; } }, onComplete: () => { el.textContent = text; } });
}
