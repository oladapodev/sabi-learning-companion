// The Sabi landing page, flat ink. Black and white, lots of space, a few large parts. The colour of
// the chosen field of study is the one accent. Sabi lives in the logo and inside the lesson card.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Menu, X } from 'lucide-react';
import { FIELDS, type FieldId } from '../../shared/fields.mjs';
import { Sabi } from '../app/Sabi';
import { LessonCard } from './LessonCard';
import { How } from './How';
import { Bento } from './Bento';
import { Closing } from './More';
import { Ask, fromEl } from './Ask';
import { FieldIcon } from './icons';
import { reducedMotion } from './fx';
import { setupPage } from './motion';
import { TraceHeading } from './Heading';
import { Shots } from './Shots';
import { Desk, GetApp } from './Desk';
import './landing.css';

type Props = { onOpenApp: () => void; onAsk: (topic: string) => void; onSignIn?: () => void };
const LINKS: Array<[string, string]> = [['lp-how', 'How it works'], ['lp-desk', 'On your computer'], ['lp-get', 'Download']];

export default function Landing({ onOpenApp, onAsk, onSignIn }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [fi, setFi] = useState(0);
  const [auto, setAuto] = useState(() => !reducedMotion());
  const [menu, setMenu] = useState(false);
  const field = FIELDS[fi];
  const signIn = onSignIn ?? onOpenApp;

  useEffect(() => setupPage(root.current!), []);
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    addEventListener('keydown', esc); return () => removeEventListener('keydown', esc);
  }, [menu]);

  const smooth = () => (reducedMotion() ? 'auto' : 'smooth') as ScrollBehavior;
  const jump = (id: string) => { setMenu(false); root.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: smooth(), block: 'start' }); };
  // the lesson card plays each field once, then stops on the last one
  const next = useCallback(() => setFi((i) => { if (i + 1 >= FIELDS.length) { setAuto(false); return i; } return i + 1; }), []);
  const open = (el: Element) => { fromEl(el); onOpenApp(); };

  const live = useRef({ signIn, onAsk });
  live.current = { signIn, onAsk };
  const onPick = useCallback((id: FieldId) => { setAuto(false); setFi(FIELDS.findIndex((f) => f.id === id)); root.current?.querySelector('.lc')?.scrollIntoView({ behavior: smooth(), block: 'center' }); }, []);
  const onAskStable = useCallback((q: string) => live.current.onAsk(q), []);
  const onAccount = useCallback(() => live.current.signIn(), []);

  return (
    <div className="lp" ref={root} data-field={field.id}>
      <nav className="nv" aria-label="Page">
        <div className="nv-in">
          <button className="nv-logo" onClick={() => jump('lp-top')} aria-label="Sabi, back to the top">
            <span className="ui-sabi-chip nv-chip"><Sabi state="idle" /></span>
            <b>Sabi</b>
          </button>
          <div className="nv-links">
            {LINKS.map(([id, label]) => <button key={id} onClick={() => jump(id)}>{label}</button>)}
          </div>
          <div className="nv-end">
            <button className="nv-text" onClick={signIn}>Sign in</button>
            <button className="ui-btn primary sm nv-open" onClick={(e) => open(e.currentTarget)}>Open Sabi</button>
            <button className="nv-menu" aria-label={menu ? 'Close menu' : 'Menu'} aria-expanded={menu} aria-controls="nv-sheet" onClick={() => setMenu((m) => !m)}>
              {menu ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
            </button>
          </div>
        </div>
        <div id="nv-sheet" className="nv-sheet" hidden={!menu}>
          {LINKS.map(([id, label]) => <button key={id} onClick={() => jump(id)}>{label}<ArrowRight size={18} aria-hidden /></button>)}
          <div className="nv-sheet-end">
            <button className="ui-btn" onClick={() => { setMenu(false); signIn(); }}>Sign in</button>
            <button className="ui-btn primary" onClick={(e) => open(e.currentTarget)}>Open Sabi</button>
          </div>
        </div>
      </nav>

      <main>
        <header id="lp-top" className="hx">
          <div className="lp-wrap">
            {/* one line on a wide screen so the picture of the app shows without scrolling; two lines on a narrow one */}
            <TraceHeading as="h1" fill now className="hx-h1 wide" lines={[[['Learn '], ['anything', true], [' you want.']]]} size={0} />
            <TraceHeading as="h1" fill now className="hx-h1 tall" lines={[[['Learn '], ['anything', true]], [['you want.']]]} size={0} />
            <div className="g12 hx-row">
              <div className="hx-sub">
                <p>Sabi is a teacher. Ask it anything. It teaches a class out loud, draws it on a board and writes the key points.</p>
                <p>On your computer, it shows you how to use your apps.</p>
                <button type="button" className="hx-get" onClick={() => jump('lp-get')}>Get the app for your computer <ArrowDown size={16} aria-hidden /></button>
              </div>
              <div className="hx-act">
                <Ask id="lp-ask-1" onAsk={onAsk} onFocus={() => setAuto(false)} placeholder={field.examples[0]} />
                <div className="hx-fields" role="group" aria-label="Fields of study">
                  {FIELDS.map((f, i) => (
                    <button key={f.id} className="ui-field-chip" data-field={f.id} aria-pressed={i === fi} onClick={() => onPick(f.id)}>
                      <i><FieldIcon id={f.id} size={15} /></i>{f.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="lp-wrap hx-card">
            <Shots />
          </div>
        </header>

        <How />
        <div className="lp-wrap hx-live">
          <p className="hx-live-h">Watch a short class. Pick a field above to change it.</p>
          <LessonCard fieldId={field.id} auto={auto} onNext={next} />
        </div>
        <Desk onGet={() => jump('lp-get')} />
        <Bento onPick={onPick} />
        <GetApp onOpenApp={onOpenApp} />
        <Closing onAsk={onAskStable} onAccount={onAccount} />
      </main>

      <footer className="ft">
        <div className="lp-wrap ft-in">
          <span className="nv-logo"><span className="ui-sabi-chip nv-chip"><Sabi state="idle" /></span><b>Sabi</b></span>
          <span className="ft-links">{LINKS.map(([id, label]) => <button key={id} type="button" onClick={() => jump(id)}>{label}</button>)}</span>
          <span className="ft-note">AI can make mistakes. Check important facts.</span>
        </div>
      </footer>
    </div>
  );
}
