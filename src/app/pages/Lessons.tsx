import { useState } from 'react';
import { ArrowRight, Play, RotateCcw } from 'lucide-react';
import { hasSavedLesson } from '../../engine/useSession';
import { LESSON } from '../../lib/lesson';
import { FieldArt } from '../FieldArt';

/** Guided lessons: Sabi leads, step by step. Only "Record your sales" is built. */
export function LessonsPage({ onStart }: { onStart: (fresh: boolean) => void }) {
  const saved = hasSavedLesson();
  const [help, setHelp] = useState(false);
  const going = saved && !saved.finished;
  return (
    <div className="ax-page ax-lessons">
      <h1 className="ax-big-h">Guided <span className="ax-key">lessons</span></h1>

      <article className="ax-solid ax-feature" data-field="business">
        <div className="ax-solid-text">
          <p className="ax-solid-kicker">Business · {LESSON.length} steps · about 10 minutes</p>
          <h2>Record your <span>sales</span></h2>
          <p>Write one sale in a sales book, then work out revenue, total cost and gross profit. Sabi checks every sum with a calculator.</p>
          {going && <div className="ax-progress-line"><span className="ax-steps" aria-hidden>{LESSON.map((_, i) => <i key={i} className={i <= saved.step ? 'on' : ''} />)}</span><span>Step {saved.step + 1} of {LESSON.length}</span></div>}
          {saved?.finished && <p>You finished this lesson. You can do it again.</p>}
          <div className="ax-actions">
            {going ? <>
              <button type="button" className="ui-btn lg ax-dark" onClick={() => onStart(false)}>Continue <ArrowRight size={17} aria-hidden /></button>
              <button type="button" className="ui-btn lg ax-ghost" onClick={() => onStart(true)}><RotateCcw size={15} aria-hidden /> Start over</button>
            </> : <button type="button" className="ui-btn lg ax-dark" onClick={() => onStart(true)}><Play size={16} aria-hidden /> Start lesson</button>}
          </div>
        </div>
        <FieldArt kind="book" size={170} />
      </article>

      <div className="ax-pair">
        <section className="ax-panel" aria-labelledby="soon-h">
          <h2 id="soon-h" className="ax-h2">Coming later</h2>
          <ul className="ax-soon">
            <li data-field="business"><span className="ax-mini-tile"><FieldArt field="business" size={26} /></span><div><b>Gross profit, step by step</b><span>What is left after expenses.</span></div><span className="ax-tag">Coming</span></li>
            <li data-field="life"><span className="ax-mini-tile"><FieldArt field="life" size={26} /></span><div><b>Save money each week</b><span>Plan a small weekly saving.</span></div><span className="ax-tag">Coming</span></li>
          </ul>
        </section>
        <section className="ax-panel" data-field="computer" aria-labelledby="desk-h">
          <span className="ax-mini-tile big"><FieldArt field="computer" size={34} /></span>
          <h2 id="desk-h" className="ax-h2">Use a spreadsheet with Sabi</h2>
          <p className="ax-p">The desktop helper guides you over a real spreadsheet on your computer. You do the clicking and typing.</p>
          <button type="button" className="ui-btn" aria-expanded={help} onClick={() => setHelp((h) => !h)}>How to open it</button>
          {help && <p className="ax-p ax-help-note">It runs on your computer, not in the browser. In the Sabi folder, run <code>npm run desktop</code>. A small Sabi panel opens next to your spreadsheet.</p>}
        </section>
      </div>
    </div>
  );
}
