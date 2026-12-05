// Fields of study: eight flat colour tiles, each with one lazy-drawn icon and its name.
// Clicking a tile loads that field's example class in the lesson card.
import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { FIELDS, type FieldId } from '../../shared/fields.mjs';
import { drawIn, playOnce, reducedMotion } from './fx';
import { TraceHeading } from './Heading';

const ICON: Record<FieldId, ReactNode> = {
  maths: <><circle className="ink f-white" cx="20" cy="20" r="8" /><circle className="ink f-white" cx="44" cy="44" r="8" /><path className="ink" d="M47 14 L17 50" /></>,
  science: <><path className="ink f-white" d="M25 9 H39 M28 10 V26 L14 50 Q11 57 19 57 H45 Q53 57 50 50 L36 26 V10" /><path className="ink" d="M18 44 H46" /></>,
  business: <><path className="ink" d="M14 28 V55 H50 V28" /><path className="ink f-white" d="M10 25 L16 10 H48 L54 25 Q48 31 42 25 Q37 31 32 25 Q27 31 22 25 Q16 31 10 25 Z" /><path className="ink" d="M27 55 V42 H37 V55" /></>,
  computer: <><rect className="ink f-white" x="12" y="12" width="40" height="29" rx="5" /><path className="ink" d="M6 50 H58" /></>,
  language: <><path className="ink f-white" d="M12 14 H52 Q56 14 56 18 V40 Q56 44 52 44 H28 L18 54 L20 44 H12 Q8 44 8 40 V18 Q8 14 12 14 Z" /><path className="ink" d="M18 25 H44 M18 33 H36" /></>,
  health: <><path className="ink f-white" d="M32 54 C16 42 8 32 10 22 C12 12 26 10 32 20 C38 10 52 12 54 22 C56 32 48 42 32 54 Z" /><path className="ink" d="M16 31 H25 L29 25 L35 38 L39 31 H48" /></>,
  history: <><path className="ink f-white" d="M8 22 L32 9 L56 22 Z" /><path className="ink" d="M16 27 V48 M32 27 V48 M48 27 V48 M9 54 H55" /></>,
  life: <><path className="ink f-white" d="M32 8 C20 8 13 18 16 28 C18 35 24 38 24 45 H40 C40 38 46 35 48 28 C51 18 44 8 32 8 Z" /><path className="ink" d="M26 51 H38 M28 57 H36" /></>,
};

export const Bento = memo(function Bento({ onPick }: { onPick: (id: FieldId) => void }) {
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    const tl = gsap.timeline({ paused: true });
    grid.current!.querySelectorAll('.fl-ic').forEach((ic, i) => tl.add(drawIn(ic, 0.8).paused(false), i * 0.08));
    return playOnce(grid.current!, tl, 0.25);
  }, []);
  return (
    <section id="lp-fields" className="lp-sec">
      <div className="lp-wrap g12 fl-wrap">
        <TraceHeading className="sec-h fl-h" size={72} lines={[[['Pick any']], [['subject', true]]]} />
        <div className="fl" ref={grid}>
          {FIELDS.map((f) => (
            <button key={f.id} className="fl-tile" data-field={f.id} onClick={() => onPick(f.id)} aria-label={`See the ${f.name} example class`}>
              <svg className="fl-ic" viewBox="0 0 64 64" aria-hidden>{ICON[f.id]}</svg>
              <span>{f.name}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
});
