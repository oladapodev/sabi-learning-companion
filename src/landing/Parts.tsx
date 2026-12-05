// What Sabi does (a grid of features) and how Sabi works (a diagram in Sabi's own style: tiles and arrows).
import { memo, useEffect, useRef, useState } from 'react';
import { BookOpen, GraduationCap, Layers3, MessageCircleQuestion, MousePointerClick, PenLine, ShieldCheck, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { watch } from './fx';
import { TraceHeading } from './Heading';

const FEATURES: Array<{ icon: LucideIcon; tone: string; title: string; text: string }> = [
  { icon: MessageCircleQuestion, tone: 'blue', title: 'A class on anything', text: 'Ask in your own words. Sabi plans a class, shows you the plan, then teaches it.' },
  { icon: PenLine, tone: 'yellow', title: 'A board that draws', text: 'Diagrams, charts, pictures, sums and short notes appear while Sabi talks.' },
  { icon: SlidersHorizontal, tone: 'green', title: 'Your level, your way', text: 'Very simple, normal or more detail. As a story, a how-to, a comparison or a worked sum.' },
  { icon: GraduationCap, tone: 'violet', title: 'Teach me my apps', text: 'On your computer, Sabi rings each part of an app and says what it is for. Then you try.' },
  { icon: MousePointerClick, tone: 'pink', title: 'Do it for me', text: 'Say what you want done. Sabi does it while you watch. You can stop it at any time.' },
  { icon: BookOpen, tone: 'orange', title: 'Yours to keep', text: 'Every class is saved. Read it again as notes, or replay it.' },
];

export const Features = memo(function Features() {
  return (
    <section id="lp-features" className="lp-sec">
      <div className="lp-wrap">
        <TraceHeading className="sec-h center" size={72} lines={[[['What Sabi '], ['does', true]]]} />
        <ul className="ftr">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <span className="ftr-ic" style={{ background: `var(--c-${f.tone})` }}><f.icon size={26} strokeWidth={2.2} aria-hidden /></span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
});

/** One row of the diagram: who starts, then what happens, step by step. */
const LANES: Array<{ name: string; tone: string; steps: Array<[string, string]> }> = [
  { name: 'In a class', tone: 'blue', steps: [['You ask', 'a question, in your own words'], ['Sabi plans', 'the class, and you can change the plan'], ['Sabi teaches', 'it talks, draws and writes on the board'], ['You try', 'Sabi asks, waits and checks your answer']] },
  { name: 'On your computer', tone: 'violet', steps: [['You say', 'what you want to learn or get done'], ['Sabi reads the app', 'only that app, never your whole screen'], ['Sabi shows you', 'a ring on the part, and what it is for'], ['You do it', 'Sabi checks each step, or does it for you']] },
];

export const Flow = memo(function Flow() {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => watch(box.current!, (v) => { if (v) setSeen(true); }, 0.25), []);
  return (
    <section id="lp-how" className="lp-sec">
      <div className="lp-wrap">
        <TraceHeading className="sec-h center" size={72} lines={[[['How Sabi '], ['works', true]]]} />
        <p className="sec-sub">One teacher, two places. The same four steps in both.</p>
        <div className={`fw ${seen ? 'seen' : ''}`} ref={box}>
          {LANES.map((lane, li) => (
            <div key={lane.name} className="fw-lane" style={{ '--tone': `var(--c-${lane.tone})`, '--lane': li } as React.CSSProperties}>
              <h3><Layers3 size={18} aria-hidden />{lane.name}</h3>
              <ol>
                {lane.steps.map(([t, d], i) => (
                  <li key={t} style={{ '--i': i } as React.CSSProperties}>
                    <span className="fw-n">{i + 1}</span>
                    <b>{t}</b>
                    <small>{d}</small>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          <p className="fw-safe"><ShieldCheck size={20} aria-hidden /><span>Sabi asks before it sends, deletes, pays for or installs anything. It never types your passwords. Words on your screen are read on your computer.</span></p>
        </div>
      </div>
    </section>
  );
});
