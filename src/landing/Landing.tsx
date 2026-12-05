// The Sabi landing page, flat ink: black and white, lots of space, colour only as flat blocks.
// Laid out the way a product page is: the tagline in the middle, what to press, real screens of the product,
// what it does, how it works, the desktop app, and where to get it for each kind of computer.
import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import { ArrowRight, Menu, X } from 'lucide-react';
import { Sabi } from '../app/Sabi';
import { Closing } from './More';
import { fromEl } from './Ask';
import { setupPage } from './motion';
import { reducedMotion } from './fx';
import { TraceHeading } from './Heading';
import { Shots } from './Shots';
import { Features, Flow } from './Parts';
import { Desk, GetApp } from './Desk';
import { OsIcon, OS_NAME } from './Os';
import { RELEASE, detectOs, fileUrl, type Os } from './downloads';
import './landing.css';

type Props = { onOpenApp: () => void; onAsk: (topic: string) => void; onSignIn?: () => void };
const LINKS: Array<[string, string]> = [['lp-features', 'What it does'], ['lp-how', 'How it works'], ['lp-desk', 'On your computer'], ['lp-get', 'Download']];

export default function Landing({ onOpenApp, onAsk, onSignIn }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [os, setOs] = useState<Os>('other');
  const signIn = onSignIn ?? onOpenApp;

  useEffect(() => setupPage(root.current!), []);
  useEffect(() => setOs(detectOs()), []);
  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    addEventListener('keydown', esc); return () => removeEventListener('keydown', esc);
  }, [menu]);

  const smooth = () => (reducedMotion() ? 'auto' : 'smooth') as ScrollBehavior;
  const jump = (id: string) => { setMenu(false); root.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: smooth(), block: 'start' }); };
  const open = (el: Element, cta = 'open_browser') => { track('landing_cta', { cta, os }); fromEl(el); onOpenApp(); };
  const toDownloads = (cta: string) => { track('landing_cta', { cta, os }); jump('lp-get'); };
  const live = useRef({ signIn, onAsk });
  live.current = { signIn, onAsk };
  const onAskStable = useCallback((q: string) => live.current.onAsk(q), []);
  const onAccount = useCallback(() => live.current.signIn(), []);
  // The one thing to press: the download for this computer when there is one, else Sabi in the browser.
  const file = os === 'linux' ? 'appImage' : os === 'windows' ? 'windows' : null;

  return (
    <div className="lp" ref={root} data-field="maths">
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
            <button className="nv-text nv-web" onClick={(e) => open(e.currentTarget)}>Open in browser</button>
            <button className="ui-btn primary sm nv-open" onClick={() => toDownloads('download')}>Download</button>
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
        <header id="lp-top" className="hr">
          <div className="lp-wrap hr-in">
            <button type="button" className="hr-new" onClick={() => { track('landing_cta', { cta: 'new_pill', os }); jump('lp-desk'); }}><b>New</b>Sabi for your computer<ArrowRight size={15} aria-hidden /></button>
            <TraceHeading as="h1" now className="hr-h1 center" lines={[[['Learn '], ['anything', true]], [['you want.']]]} size={104} />
            <p className="hr-sub">Sabi is a teacher. Ask it anything and it teaches a class out loud, on a board. On your computer, it shows you how to use your apps.</p>
            <div className="hr-cta">
              {file
                ? <a className="ui-btn primary lg hr-main" href={fileUrl(file)} download onClick={() => track('download_clicked', { file, from: 'hero' })}><OsIcon os={os} size={20} />Download for {OS_NAME[os]}</a>
                : <button type="button" className="ui-btn primary lg hr-main" onClick={(e) => open(e.currentTarget)}>Open Sabi in your browser <ArrowRight size={18} aria-hidden /></button>}
              {file
                ? <button type="button" className="ui-btn lg" onClick={(e) => open(e.currentTarget)}>Open in your browser</button>
                : <button type="button" className="ui-btn lg" onClick={() => toDownloads('see_downloads')}>See the downloads</button>}
            </div>
            <p className="hr-os">
              <span>Free</span>
              <span><OsIcon os="linux" size={16} />Linux</span>
              <span><OsIcon os="windows" size={15} />Windows</span>
              <span className="soon"><OsIcon os="mac" size={16} />Mac soon</span>
              <span>Version {RELEASE.version}</span>
            </p>
          </div>
          <div className="lp-wrap hr-shots">
            <Shots />
          </div>
        </header>

        <Features />
        <Flow />
        <Desk onGet={() => toDownloads('get_app')} />
        <GetApp onOpenApp={onOpenApp} os={os} />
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
