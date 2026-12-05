// The product pictures under the hero: real screens of Sabi, one at a time, in a plain window frame.
// On the class, a ring (the same ring Sabi draws on a computer screen) moves over the picture and names what is
// happening. Everything here is a real screenshot made by scripts/landing-shots.mjs.
import { memo, useEffect, useRef, useState } from 'react';
import { reducedMotion, watch } from './fx';

interface Spot { label: string; x: number; y: number; w: number; h: number }
interface View { id: string; tab: string; src: string; w: number; h: number; alt: string; line: string; spots?: Spot[] }

const VIEWS: View[] = [
  {
    id: 'class', tab: 'A class', src: '/landing/class.webp', w: 2880, h: 1800,
    alt: 'A class in Sabi about where the money in a shop goes. The board shows a diagram: sell, buy stock, pay costs, keep profit. Under it is a pie chart. Sabi points at the diagram, and the words Sabi says are at the bottom.',
    line: 'You ask a question. Sabi teaches it as a class.',
    spots: [
      { label: 'Sabi says it out loud', x: 17.2, y: 90.4, w: 37.6, h: 7.6 },
      { label: 'Sabi draws it', x: 3.9, y: 13.2, w: 58.2, h: 16.2 },
      { label: 'Sabi shows the numbers', x: 3.9, y: 34.6, w: 24.6, h: 26 },
      { label: 'You can ask anything', x: 73.0, y: 91.8, w: 26.2, h: 7.0 },
    ],
  },
  {
    id: 'teach', tab: 'Teach me', src: '/landing/lesson.webp', w: 2560, h: 1600,
    alt: 'The Sabi desktop app during a lesson on LibreOffice Calc. On the left is the list of parts of the app. On the right Sabi explains the formula bar, with buttons for Next, Show me again and What is this.',
    line: 'On your computer, Sabi shows you each part of an app and what it is for.',
  },
  {
    id: 'learn', tab: 'Learn', src: '/landing/learn.webp', w: 2560, h: 1600,
    alt: 'The Learn page of Sabi: a big box that asks what you want to learn, and the fields of study as colour tiles.',
    line: 'Start from a question, or pick a field.',
  },
];

export const Shots = memo(function Shots() {
  const box = useRef<HTMLElement>(null);
  const [view, setView] = useState(0);
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(false);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const [inView, setInView] = useState(false);
  const v = VIEWS[view], spots = v.spots ?? [];
  useEffect(() => watch(box.current!, (vis) => { setInView(vis); if (vis) setSeen(true); }, 0.2), []);
  // The ring walks from one thing to the next while the picture is in view, until the person picks something.
  useEffect(() => {
    if (!auto || !inView || spots.length < 2) return;
    const t = setInterval(() => setAt((i) => (i + 1) % spots.length), 3000);
    return () => clearInterval(t);
  }, [auto, inView, spots.length]);
  const s = spots[at % Math.max(1, spots.length)];
  return (
    <figure className={`sh ${seen ? 'seen' : ''}`} ref={box}>
      <div className="sh-tabs" role="tablist" aria-label="Screens of Sabi">
        {VIEWS.map((x, i) => <button key={x.id} type="button" role="tab" aria-selected={i === view} onClick={() => { setView(i); setAt(0); setAuto(false); }}>{x.tab}</button>)}
      </div>
      <div className="sh-frame">
        <div className="sh-bar" aria-hidden><i /><i /><i /><span>Sabi</span></div>
        <div className="sh-pic" style={{ aspectRatio: `${v.w} / ${v.h}` }}>
          <img key={v.id} src={v.src} width={v.w} height={v.h} alt={v.alt} decoding="async" />
          {s && (
            <span className="sh-ring" style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${s.w}%`, height: `${s.h}%` }} aria-hidden>
              <b key={`${view}-${at}`} className={s.y < 12 ? 'under' : ''}>{s.label}</b>
            </span>
          )}
        </div>
      </div>
      <figcaption className="sh-cap">
        <p>{v.line}</p>
        {spots.length > 0 && (
          <div className="sh-list">
            {spots.map((p, i) => <button key={p.label} type="button" aria-pressed={i === at} onClick={() => { setAuto(false); setAt(i); }}><i aria-hidden>{i + 1}</i>{p.label}</button>)}
          </div>
        )}
      </figcaption>
    </figure>
  );
});
