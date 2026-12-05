// The product, shown under the hero in a plain window frame: first a short film of a real class (Sabi talks,
// draws a chart and works a sum while it explains), then real screens. On a still screen, a ring (the same ring
// Sabi draws on a computer screen) moves over the picture and names the parts.
// The film and the pictures are made from the real app by scripts/landing-video.mjs and scripts/landing-shots.mjs.
import { memo, useEffect, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import { Pause, Play } from 'lucide-react';
import { reducedMotion, watch } from './fx';

interface Spot { label: string; x: number; y: number; w: number; h: number }
interface View { id: string; tab: string; src: string; video?: string; w: number; h: number; alt: string; line: string; spots?: Spot[] }

const VIEWS: View[] = [
  {
    id: 'class', tab: 'Watch a class', src: '/landing/class-poster.webp', video: '/landing/class.mp4', w: 1600, h: 1000,
    alt: 'A film of a class in Sabi about where the money in a shop goes. Sabi introduces a market seller called Amaka, draws a bar chart of her week, works out the sum of what she spent, and shows what is left as a pie chart. The words Sabi says are at the bottom and in the chat on the right.',
    line: 'A real class, shown a little faster. You ask a question. Sabi talks, draws and writes while it explains.',
  },
  {
    id: 'teach', tab: 'Teach me', src: '/landing/lesson.webp', w: 2560, h: 1600,
    alt: 'The Sabi desktop app during a lesson on LibreOffice Calc. On the left is the list of parts of the app. On the right Sabi explains the formula bar, with buttons for Next, Show me again and What is this.',
    line: 'On your computer, Sabi shows you each part of an app, then you try.',
    spots: [
      { label: 'The parts of the app, one by one', x: 15.2, y: 33.2, w: 19.8, h: 37 },
      { label: 'What Sabi says about this part', x: 36.8, y: 33.6, w: 48.4, h: 19.4 },
      { label: 'Click anything and ask what it is', x: 61.4, y: 54.6, w: 13, h: 7 },
      { label: 'Ask in your own words', x: 36.8, y: 63.2, w: 48.4, h: 8 },
    ],
  },
  {
    id: 'learn', tab: 'Learn', src: '/landing/learn.webp', w: 2560, h: 1600,
    alt: 'The Learn page of Sabi: a big box that asks what you want to learn, and the fields of study as colour tiles.',
    line: 'Start from a question, or pick a field.',
  },
];

export const Shots = memo(function Shots() {
  const box = useRef<HTMLElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const [view, setView] = useState(0);
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(false);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const [inView, setInView] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [wanted, setWanted] = useState(() => !reducedMotion());
  const v = VIEWS[view], spots = v.spots ?? [];
  useEffect(() => watch(box.current!, (vis) => { setInView(vis); if (vis) setSeen(true); }, 0.2), []);
  // The film plays only while it is on screen and the person has not paused it.
  useEffect(() => {
    const el = film.current; if (!el) return;
    if (inView && wanted) void el.play().catch(() => {}); else el.pause();
  }, [inView, wanted, view]);
  // On a still screen the ring walks from one part to the next, until the person picks one.
  useEffect(() => {
    if (!auto || !inView || spots.length < 2) return;
    const t = setInterval(() => setAt((i) => (i + 1) % spots.length), 3000);
    return () => clearInterval(t);
  }, [auto, inView, spots.length]);
  // How long the film was watched: one report when the page is left.
  const watched = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const t0 = performance.now();
    return () => { watched.current += (performance.now() - t0) / 1000; };
  }, [playing]);
  useEffect(() => {
    const send = () => { if (watched.current >= 1) { track('film_played', { seconds: Math.round(watched.current) }); watched.current = 0; } };
    addEventListener('pagehide', send);
    return () => { removeEventListener('pagehide', send); send(); };
  }, []);
  const s = spots[at % Math.max(1, spots.length)];
  return (
    <figure className={`sh ${seen ? 'seen' : ''}`} ref={box}>
      <div className="sh-tabs" role="tablist" aria-label="Screens of Sabi">
        {VIEWS.map((x, i) => <button key={x.id} type="button" role="tab" aria-selected={i === view} onClick={() => { track('landing_tab', { tab: x.id }); setView(i); setAt(0); setAuto(!reducedMotion()); }}>{x.tab}</button>)}
      </div>
      <div className="sh-frame">
        <div className="sh-bar" aria-hidden><i /><i /><i /><span>Sabi</span></div>
        <div className="sh-pic" style={{ aspectRatio: `${v.w} / ${v.h}` }}>
          {v.video
            ? <video key={v.id} ref={film} src={v.video} poster={v.src} width={v.w} height={v.h} muted loop playsInline preload="metadata" aria-label={v.alt} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
            : <img key={v.id} src={v.src} width={v.w} height={v.h} alt={v.alt} decoding="async" />}
          {v.video && (
            <button type="button" className="sh-play" aria-label={playing ? 'Pause the film' : 'Play the film'} onClick={() => setWanted(!playing)}>
              {playing ? <Pause size={18} fill="currentColor" aria-hidden /> : <Play size={18} fill="currentColor" aria-hidden />}
            </button>
          )}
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
