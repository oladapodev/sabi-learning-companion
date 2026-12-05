/** "Your turn": the open question with big flat answer buttons. After an answer, right is a solid green
 * block, a wrong pick is outlined in red, and the explanation shows under it. */
import { Check, X } from 'lucide-react';
import type { ExploreCheck } from '../../engine/useExplore';

export function YourTurn({ check, onAnswer, onSkip, onClose, brief = false }: { check: ExploreCheck; onAnswer: (i: number) => void; onSkip: () => void; onClose: () => void; /** after answering, show only the result (phones) */ brief?: boolean }) {
  const open = check.state === 'waiting';
  const right = check.state === 'answered' && check.picked === check.answer;
  const verdict = check.state === 'skipped' ? `The answer is ${String.fromCharCode(65 + check.answer)}.` : right ? 'That is right.' : `Not quite. The answer is ${String.fromCharCode(65 + check.answer)}.`;
  return <section className={`cs-turn explore-check-bar ${open ? 'open' : right ? 'right' : check.state === 'answered' ? 'wrong' : 'skipped'}`} aria-label="Your turn">
    <header><span className="cs-turn-tag">Your turn</span>{!open && <button type="button" className="ui-btn quiet sm" onClick={onClose}>Close</button>}</header>
    {!(brief && !open) && <h2>{check.question}</h2>}
    {!(brief && !open) && <div className="cs-turn-opts" role="group" aria-label="Answers">
      {check.options.map((o, i) => {
        const isRight = !open && i === check.answer, isWrong = !open && check.picked === i && i !== check.answer;
        return <button key={i} type="button" className={`cs-opt ${isRight ? 'right' : ''} ${isWrong ? 'wrong' : ''}`} disabled={!open} onClick={() => onAnswer(i)}
          aria-label={open ? `Answer ${String.fromCharCode(65 + i)}: ${o}` : undefined}>
          <b aria-hidden>{isRight ? <Check size={15} strokeWidth={3} /> : isWrong ? <X size={15} strokeWidth={3} /> : String.fromCharCode(65 + i)}</b><span>{o}</span>
        </button>;
      })}
    </div>}
    {open ? <footer><span>Pick one. Sabi waits for you.</span><button type="button" className="ui-btn quiet sm" onClick={onSkip}>Skip question</button></footer>
      : <div className="cs-turn-result" role="status"><strong>{verdict}</strong>{check.explain && <p>{check.explain}</p>}</div>}
  </section>;
}
