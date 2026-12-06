import { useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Mic, Play, RotateCcw } from 'lucide-react';
import type { Prefs } from '../App';
import { FIELDS, fieldOf, type FieldId } from '../../shared/fields.mjs';
import { hasSavedLesson } from '../engine/useSession';
import { LESSON } from '../lib/lesson';
import { AskBox } from './AskBox';
import { Sabi, type PersonaState } from './Sabi';
import { CreditMeter } from './kit';
import { useAccount } from './useAccount';
import { classesWord, resetText } from './credits';
import { lookOf } from './VoiceSettings';
import { FieldArt } from './FieldArt';
import { ClassCard, useLibrary } from './pages/ClassList';
import type { Nav } from './Shell';

/** Learn: the app's home. One big ask, the fields as colour tiles, then your last classes and the guided lesson. */
export function Home({ prefs, onStart, onExplore, onOpenReplay, onNav, live = false }: { prefs: Prefs; /** talking with Sabi (the live voice experiment) is on */ live?: boolean; onExplore: (topic: string) => void; onStart: (fresh: boolean) => void; onOpenReplay: (id: string) => void; onNav: Nav }) {
  const { user, credits } = useAccount();
  const saved = hasSavedLesson();
  const going = !!saved && !saved.finished;
  const { items } = useLibrary();
  const [text, setText] = useState('');
  const [field, setField] = useState<FieldId | null>(null);
  const askRef = useRef<HTMLDivElement>(null);
  const fill = (q: string) => { setText(q); askRef.current?.querySelector('input')?.focus(); };
  const face: PersonaState = text ? 'listening' : field ? 'curious' : 'idle';
  const recent = (items ?? []).slice(0, 3);
  const out = !!credits && credits.balance <= 0;
  const f = field ? fieldOf(field) : null;
  const who = prefs.profile.name.trim() || user?.name.split(' ')[0] || '';
  // The fields the learner picked in the first-time questions come first.
  const mine = prefs.profile.fields;
  const fields = [...FIELDS].sort((a, b) => Number(mine.includes(b.id)) - Number(mine.includes(a.id)));
  const link = (hash: string) => (e: React.MouseEvent) => { e.preventDefault(); onNav(hash); };

  return (
    <div className="home ax-learn" data-field={field ?? undefined}>
      <section className="ax-hero" aria-labelledby="learn-h">
        <div className="ax-hero-sabi"><span className="ax-hero-disc" aria-hidden /><Sabi state={face} look={lookOf(prefs)} size={220} /></div>
        <div className="ax-hero-main">
          {who && <p className="ax-hi">Hi {who}.</p>}
          <h1 id="learn-h" className="ax-hero-h">What do you want to <span className="ax-key">learn</span>?</h1>
          <div ref={askRef} className="ax-hero-ask"><AskBox id="learn-ask" onAsk={onExplore} value={text} onChange={setText} placeholder={f ? `For example: ${f.examples[0]}` : 'Type a topic or a question'} /></div>
          {live && <a className="ax-talk" href="#/live" onClick={link('#/live')}><Mic size={17} aria-hidden /> Talk with Sabi <span>Experiment</span></a>}
        </div>
      </section>

      <section className="ax-fields" aria-label="Pick a field">
        <div className="ax-tiles" role="group" aria-label="Fields">
          {fields.map((x) => (
            <button key={x.id} type="button" className="ax-tile" data-field={x.id} aria-pressed={field === x.id} onClick={() => setField(field === x.id ? null : x.id)}>
              <FieldArt field={x.id} size={40} /><span>{x.name}</span>
            </button>
          ))}
        </div>
        {f && (
          <div className="ax-examples" role="group" aria-label={`${f.name} questions`}>
            {f.examples.map((q) => <button key={q} type="button" className="ax-qchip" onClick={() => fill(q)}>{q}<ArrowUpRight size={15} aria-hidden /></button>)}
          </div>
        )}
      </section>

      {credits && (out ? (
        <section className="ax-out" aria-label="Classes left today">
          <div>
            <h2>No classes left today.</h2>
            <p>More come back {resetText(credits.resetsAt)}.{credits.guest ? ' A free account gets 20 a day.' : ''}</p>
          </div>
          {credits.guest
            ? <button type="button" className="ui-btn lg ax-out-btn" onClick={() => onNav('#/signup')}>Create a free account</button>
            : <a className="ui-btn lg ax-out-btn" href="#/account/credits" onClick={link('#/account/credits')}>See credits</a>}
        </section>
      ) : (
        <a className="ax-left" href="#/account/credits" onClick={link('#/account/credits')} aria-label={`${credits.balance} new ${classesWord(credits.balance)} left today. See credits`}>
          <span className="ax-left-num"><b>{credits.balance}</b> {classesWord(credits.balance)} left today</span>
          <CreditMeter credits={credits} />
        </a>
      ))}

      {going ? (
        <section className="ax-block" aria-label="Continue">
          <div className="ax-continue ax-solid" data-field="business">
            <div className="ax-solid-text">
              <p className="ax-solid-kicker">Continue where you stopped · step {saved!.step + 1} of {LESSON.length}</p>
              <h2>Record your <span>sales</span></h2>
              <span className="ax-steps" aria-hidden>{LESSON.map((_, i) => <i key={i} className={i <= saved!.step ? 'on' : ''} />)}</span>
              <div className="ax-actions">
                <button type="button" className="ui-btn lg ax-dark" onClick={() => onStart(false)}>Continue <ArrowRight size={17} aria-hidden /></button>
                <button type="button" className="ui-btn lg ax-ghost" onClick={() => onStart(true)}><RotateCcw size={15} aria-hidden /> Start over</button>
              </div>
            </div>
            <FieldArt kind="book" size={150} />
          </div>
        </section>
      ) : null}

      {recent.length > 0 && (
        <section className="ax-block" aria-labelledby="recent-h">
          <div className="ax-block-head">
            <h2 id="recent-h" className="ax-h2">Recent classes</h2>
            <a className="ax-link" href="#/classes" onClick={link('#/classes')}>All {items!.length} <ArrowRight size={16} aria-hidden /></a>
          </div>
          <div className="ax-cards">{recent.map((c) => <ClassCard key={c.id} item={c} onOpen={onOpenReplay} />)}</div>
        </section>
      )}

      {!going && (
        <section className="ax-block" aria-label="Guided lesson">
          <div className="ax-solid" data-field="business">
            <div className="ax-solid-text">
              <p className="ax-solid-kicker">Guided lesson · {LESSON.length} steps · about 10 minutes</p>
              <h2>Record your <span>sales</span></h2>
              <p>Write one sale in a sales book. Then work out revenue, total cost and gross profit.</p>
              <div className="ax-actions"><button type="button" className="ui-btn lg ax-dark" onClick={() => onStart(true)}><Play size={16} aria-hidden /> Start lesson</button></div>
            </div>
            <FieldArt kind="book" size={150} />
          </div>
        </section>
      )}
    </div>
  );
}
