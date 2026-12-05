// One heading treatment for the whole page: big display type, one key word in the field colour,
// traced letter by letter (outline drawn, then filled) the first time it is seen.
import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { reducedMotion, watch } from './fx';

type Line = Array<[string, boolean?]>; // pieces of a line; true = key word in the field colour
const FONT = 100, LEAD = 1.06;

export function TraceHeading({ lines, as: Tag = 'h2', size, fill = false, className = '', now = false }: {
  /** `className` with `center`: every line is centred on the same middle (not only the block). */
  lines: Line[]; as?: 'h1' | 'h2'; size: number; fill?: boolean; className?: string; now?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const label = lines.map((l) => l.map(([t]) => t).join('')).join(' ');
  const centred = /\bcenter\b/.test(className);
  useLayoutEffect(() => {
    const s = svg.current!, g = s.querySelector('g')!, chars = Array.from(s.querySelectorAll('tspan'));
    const fit = () => {
      const bb = g.getBBox();
      if (!bb.width) return;
      s.setAttribute('viewBox', `${(bb.x - 3).toFixed(1)} ${(bb.y - 2).toFixed(1)} ${(bb.width + 6).toFixed(1)} ${(bb.height + 4).toFixed(1)}`);
      // fixed type size (size px per 100 units) unless the heading should fill its row
      if (!fill) s.style.width = `${((bb.width + 6) * size * (innerWidth < 760 ? 0.62 : 1)) / FONT}px`;
    };
    if (reducedMotion()) { document.fonts.ready.then(fit); s.classList.add('ready'); return; }
    gsap.set(chars, { strokeDasharray: 700, strokeDashoffset: 700, fillOpacity: 0 });
    const tl = gsap.timeline({ paused: true })
      .to(chars, { strokeDashoffset: 0, duration: 1, ease: 'power2.out', stagger: 0.035 }, 0.05)
      .to(chars, { fillOpacity: 1, duration: 0.45, stagger: 0.035 }, 0.4)
      .to(chars, { strokeOpacity: 0, duration: 0.5 }, '>-0.2');
    let ready = false, seen = now, started = false;
    const go = () => { if (started || !ready || !seen) return; started = true; tl.play(); };
    document.fonts.ready.then(() => { fit(); s.classList.add('ready'); ready = true; go(); });
    const late = gsap.delayedCall(1, () => { if (!ready) { fit(); s.classList.add('ready'); ready = true; go(); } });
    const stop = now ? () => {} : watch(s, (v) => { if (v) { seen = true; go(); } }, 0.5);
    return () => { stop(); tl.kill(); late.kill(); };
  }, [fill, now, size]);
  return (
    <Tag className={`th ${fill ? 'th-fill' : ''} ${className}`} aria-label={label}>
      <svg ref={svg} viewBox="0 0 1000 300" aria-hidden style={fill ? undefined : { maxWidth: '100%' }}>
        <g>
          {lines.map((l, i) => (
            <text key={i} x={centred ? 500 : 0} textAnchor={centred ? 'middle' : undefined} y={(i + 1) * FONT * LEAD}>
              {l.map(([t, key], j) => [...t].map((c, k) => <tspan key={`${j}-${k}`} className={key ? 'acc' : undefined}>{c}</tspan>))}
            </text>
          ))}
        </g>
      </svg>
    </Tag>
  );
}
