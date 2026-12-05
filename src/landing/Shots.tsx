// The hero picture: a real class in Sabi. A ring, the same ring Sabi draws on a computer screen, moves over
// the picture and names what is happening. Three plain lines under it say the same in words and move the ring.
import { memo, useEffect, useRef, useState } from 'react';
import { reducedMotion, watch } from './fx';

/** Where each thing is on the picture, in percent of its width and height. */
const SPOTS = [
  { label: 'Sabi says it out loud', x: 25.2, y: 90.6, w: 21.8, h: 7.6 },
  { label: 'Sabi draws and writes it', x: 4.2, y: 46.8, w: 63.8, h: 25.4 },
  { label: 'You ask in your own words', x: 73.0, y: 91.8, w: 26.2, h: 7.0 },
] as const;

export const Shots = memo(function Shots() {
  const box = useRef<HTMLElement>(null);
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(false);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const [inView, setInView] = useState(false);
  useEffect(() => watch(box.current!, (v) => { setInView(v); if (v) setSeen(true); }, 0.25), []);
  // The ring walks from one thing to the next while the picture is in view, until the person picks one.
  useEffect(() => {
    if (!auto || !inView) return;
    const t = setInterval(() => setAt((i) => (i + 1) % SPOTS.length), 3200);
    return () => clearInterval(t);
  }, [auto, inView]);
  const s = SPOTS[at];
  return (
    <figure className={`sh ${seen ? 'seen' : ''}`} ref={box}>
      <div className="sh-frame">
        <img src="/landing/class.png" width={1440} height={900} alt="A class in Sabi. The board shows where the money in a shop goes, Sabi points at one part, and the words Sabi says are shown at the bottom." decoding="async" />
        <span className="sh-ring" style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${s.w}%`, height: `${s.h}%` }} aria-hidden>
          <b key={at}>{s.label}</b>
        </span>
      </div>
      <figcaption className="sh-list">
        {SPOTS.map((p, i) => (
          <button key={p.label} type="button" aria-pressed={i === at} onClick={() => { setAuto(false); setAt(i); }}>
            <i aria-hidden>{i + 1}</i>{p.label}
          </button>
        ))}
      </figcaption>
    </figure>
  );
});
