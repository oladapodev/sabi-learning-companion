// How it works: three steps, each a big number, one lazy-drawn picture and one line.
import { memo, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { drawIn, playOnce, reducedMotion } from './fx';
import { TraceHeading } from './Heading';

const STEPS: Array<[string, string, React.ReactNode]> = [
  ['You ask', 'Type a question in your own words, or say it.', (<>
    <path className="ink f-paper" d="M30 26 H170 Q182 26 182 38 V86 Q182 98 170 98 H78 L54 120 L58 98 H30 Q18 98 18 86 V38 Q18 26 30 26 Z" />
    <path className="ink" d="M40 56 H124 M40 74 H98" />
    <circle className="ink f-field" cx="154" cy="62" r="15" />
    <path className="ink" d="M154 70 V55 M147 61 L154 54 L161 61" />
  </>)],
  ['Sabi draws and writes', 'Sabi explains out loud, draws it and writes the key points.', (<>
    <rect className="ink f-paper" x="18" y="16" width="164" height="108" rx="12" />
    <rect className="ink f-tint" x="34" y="34" width="72" height="46" rx="9" />
    <circle className="ink f-field" cx="34" cy="34" r="10" />
    <path className="ink" d="M124 42 H164 M124 60 H156 M124 78 H162" />
    <path className="ink" d="M190 132 L112 92" />
    <circle className="ink f-field" cx="110" cy="91" r="5" />
  </>)],
  ['You try it', 'Sabi asks you a question, waits and checks your answer.', (<>
    <rect className="ink f-paper" x="18" y="44" width="124" height="52" rx="12" />
    <path className="ink" d="M36 70 H104" />
    <circle className="ink f-green" cx="160" cy="70" r="22" />
    <path className="ink" d="M150 70 L157 77 L171 62" />
  </>)],
];

export const How = memo(function How() {
  const box = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    const pics = Array.from(box.current!.querySelectorAll('.hw-pic'));
    const tl = gsap.timeline({ paused: true });
    pics.forEach((p, i) => tl.add(drawIn(p).paused(false), i * 0.45));
    return playOnce(box.current!, tl, 0.3);
  }, []);
  return (
    <section id="lp-how" className="lp-sec">
      <div className="lp-wrap">
        <TraceHeading className="sec-h center" size={72} lines={[[['How a class '], ['works', true]]]} />
        <ol className="hw" ref={box}>
          {STEPS.map(([t, d, art], i) => (
            <li key={t}>
              <span className="hw-n">{i + 1}</span>
              <svg className="hw-pic" viewBox="0 0 200 140" aria-hidden>{art}</svg>
              <h3>{t}</h3>
              <p>{d}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
});
