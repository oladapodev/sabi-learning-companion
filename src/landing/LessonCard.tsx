// The live lesson card. One example class plays: the panel outlines draw and fill, the picture is
// drawn, then a small Sabi glides its pointing stick from badge to badge. When the tip arrives,
// that panel switches on, its number counts, its note is written and the caption shows what Sabi says.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { fieldOf, type FieldId } from '../../shared/fields.mjs';
import { Sabi } from '../app/Sabi';
import { Board, LESSONS, W, H, badgeAt } from './lessons';
import { FieldIcon } from './icons';
import { countUp, drawIn, reducedMotion } from './fx';

const STEP_GAP = 3.6, BUILD = 1.6;

/** Switch on step `cur` (0-based): it is on, earlier ones are done, later ones wait. */
export function lightSteps(root: Element, cur: number) {
  root.querySelectorAll<SVGElement>('[data-step]').forEach((el) => {
    const s = Number(el.getAttribute('data-step'));
    el.classList.toggle('on', s === cur + 1); el.classList.toggle('done', s < cur + 1);
  });
}

/** Move a pointer layer so the tip of Sabi's stick lands on (x, y) in board units. Sabi stands to the left of it. */
export function aim(layer: HTMLElement, x: number, y: number, w = W, h = H, duration = 0.9) {
  const vars = { xPercent: (x / w) * 100, yPercent: (y / h) * 100 };
  if (!duration) { gsap.set(layer, vars); return; }
  gsap.to(layer, { ...vars, duration, ease: 'power3.inOut', overwrite: 'auto' });
}

export function LessonCard({ fieldId, auto, onNext }: { fieldId: FieldId; auto: boolean; onNext: () => void }) {
  const lesson = LESSONS[fieldId], field = fieldOf(fieldId);
  const [step, setStep] = useState(-1);
  const card = useRef<HTMLDivElement>(null), board = useRef<HTMLDivElement>(null), ptr = useRef<HTMLDivElement>(null);
  const autoRef = useRef(auto), nextRef = useRef(onNext);
  autoRef.current = auto; nextRef.current = onNext;

  useEffect(() => { if (board.current) lightSteps(board.current, step); }, [step]);

  useLayoutEffect(() => {
    const b = board.current!, layer = ptr.current!, persona = layer.querySelector('.sabi-persona')!;
    if (reducedMotion()) { setStep(2); const [x, y] = badgeAt(2); aim(layer, x, y, W, H, 0); return; }
    setStep(-1);
    const lines = b.querySelectorAll('.lv-line'), washes = b.querySelectorAll('.lv-wash'), words = b.querySelectorAll('.lv-panel text');
    const pic = drawIn(b.querySelector('.lv-pic')!, 0.9);
    const tl = gsap.timeline({ paused: true, onComplete: () => { if (autoRef.current) nextRef.current(); } });
    tl.fromTo(layer, { xPercent: -14, yPercent: 105 }, { xPercent: -14, yPercent: 105, duration: 0.01 }, 0)
      .fromTo(lines, { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.6, stagger: 0.12, ease: 'power1.inOut' }, 0)
      .fromTo(washes, { scaleX: 0 }, { scaleX: 1, duration: 0.5, stagger: 0.12, ease: 'power2.out' }, 0.45)
      .fromTo(words, { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.05 }, 0.7)
      .add(pic.paused(false), 0.2);
    let t = BUILD;
    lesson.parts.forEach((_, i) => {
      const [x, y] = badgeAt(i);
      tl.call(() => { persona.removeAttribute('data-talking'); aim(layer, x, y); }, [], t)
        .call(() => { setStep(i); persona.setAttribute('data-talking', ''); const v = b.querySelector(`[data-step="${i + 1}"] .lv-v`); if (v) countUp(v, 0.8); }, [], t + 0.9)
        .call(() => persona.removeAttribute('data-talking'), [], t + STEP_GAP - 0.4);
      t += STEP_GAP;
    });
    tl.to({}, { duration: 1.6 }, t);
    tl.fromTo(card.current!.querySelector('.lc-chap i'), { scaleX: 0 }, { scaleX: 1, duration: tl.duration(), ease: 'none' }, 0);

    let seen = false, hidden = document.hidden;
    const sync = () => (seen && !hidden ? tl.play() : tl.pause());
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync(); }, { threshold: 0.25 });
    io.observe(card.current!);
    const vis = () => { hidden = document.hidden; sync(); };
    document.addEventListener('visibilitychange', vis);
    return () => { tl.kill(); pic.kill(); io.disconnect(); document.removeEventListener('visibilitychange', vis); gsap.killTweensOf(layer); };
  }, [lesson]);

  const say = step >= 0 ? lesson.parts[step].say : `Sabi is drawing the board for “${lesson.ask}”`;
  return (
    <div className="lc" ref={card}>
      <div className="lc-top">
        <span className="lc-dot"><FieldIcon id={fieldId} size={18} /></span>
        <div className="lc-title"><b>{lesson.ask}</b><span>{field.name} · Chapter 1 of 3: {lesson.chapter}</span></div>
      </div>
      <div className="lc-chap" aria-hidden><span><i /></span><span /><span /></div>
      <div className="lc-body">
        <div className="lc-board" ref={board}>
          <Board lesson={lesson} />
          <div className="lc-ptr" ref={ptr} aria-hidden><div className="lc-ptr-in"><Sabi state="pointing" /></div></div>
        </div>
        <ol className="lc-notes" aria-label="Notes Sabi writes">
          {lesson.parts.map((s, i) => (
            <li key={`${fieldId}-${i}`} className={i === step ? 'on' : i < step ? 'done' : ''}><i>{i + 1}</i><span>{s.note}</span></li>
          ))}
        </ol>
      </div>
      <div className="lc-say">
        <span className="lc-face ui-sabi-chip"><Sabi state={step >= 0 ? 'speaking' : 'drawing'} /></span>
        <p key={`${fieldId}-${step}`}><b>Sabi</b>{say}</p>
      </div>
    </div>
  );
}
