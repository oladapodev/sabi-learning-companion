// The closing band: the daily allowance in plain numbers, then the final ask box.
import { memo, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { Ask } from './Ask';
import { countUp, playOnce, reducedMotion } from './fx';
import { TraceHeading } from './Heading';

export const Closing = memo(function Closing({ onAsk, onAccount }: { onAsk: (q: string) => void; onAccount: () => void }) {
  const nums = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    const els = Array.from(nums.current!.querySelectorAll('b'));
    const tl = gsap.timeline({ paused: true });
    els.forEach((b, i) => tl.call(() => { countUp(b, 1); }, [], i * 0.2));
    return playOnce(nums.current!, tl, 0.5);
  }, []);
  return (
    <section id="lp-start" className="lp-sec cl">
      <div className="lp-wrap g12 cl-day">
        <div className="cl-day-text">
          <TraceHeading className="sec-h" size={72} lines={[[['Classes each']], [['day', true]]]} />
          <p className="cl-note">A class is one new question. Questions inside it are not counted. The count starts again at midnight UTC. Buying more classes is not available yet.</p>
          <button className="ui-btn sm cl-acc" onClick={onAccount}>Create an account</button>
        </div>
        <div className="cl-nums" ref={nums}>
          <div><b>5</b><span>a day without<br />an account</span></div>
          <div><b>20</b><span>a day with a<br />free account</span></div>
        </div>
      </div>
      <div className="lp-wrap cl-ask">
        <TraceHeading className="sec-h center" size={72} lines={[[['What do you want to '], ['learn', true], ['?']]]} />
        <Ask id="lp-ask-2" onAsk={onAsk} placeholder="Type your question" />
        <ul className="cl-also">
          <li><svg viewBox="0 0 32 32" aria-hidden><rect className="ink" x="6" y="5" width="20" height="23" rx="4" /><path className="ink" d="M11 12 H21 M11 18 H18" /></svg><span>Your classes and notes are saved on this device.</span></li>
          <li><svg viewBox="0 0 32 32" aria-hidden><rect className="ink" x="4" y="6" width="24" height="16" rx="3" /><path className="ink" d="M11 27 H21 M18 12 L22 18 L19 18 L20 21" /></svg><span>On a computer, Sabi can point at your screen: <code>npm run desktop</code></span></li>
        </ul>
      </div>
    </section>
  );
});
