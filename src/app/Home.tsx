import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Play, Square, RotateCcw, MonitorSmartphone, Receipt, TrendingUp, Clock, PlayCircle, Sparkles } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { hasSavedLesson } from '../engine/useSession';
import { listSessions } from '../engine/recorder';
import { Voice } from '../engine/voice';
import { LESSON } from '../lib/lesson';
import { TopicComposer } from './Explore';
import { fmtDuration, fmtWhen } from './format';

export function Home({ server, prefs, setPrefs, onStart, onExplore, onOpenReplay }: { server: ServerStatus | null; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void; onExplore: (topic: string) => void; onStart: (fresh: boolean) => void; onOpenReplay: (id: string) => void }) {
  const saved = hasSavedLesson();
  const [replays, setReplays] = useState<Array<{ id: string; title: string; createdAt: number; duration: number }>>([]);
  const [classes, setClasses] = useState<Awaited<ReturnType<typeof listSessions>>>([]);
  const [classSearch, setClassSearch] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [desktopInfo, setDesktopInfo] = useState(false);
  const voice = useRef<Voice | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => listSessions().then(s => { if(active) { setReplays(s.slice(0,4)); setClasses(s.filter(item=>item.lessonId==='explore')); } }).catch(() => { if(active)setLibraryError('Your saved classes could not be read. Please keep this browser open and try again.'); });
    void refresh(); const timer = setInterval(refresh,2000);
    return () => { active=false; clearInterval(timer); };
  }, []);
  useEffect(() => () => voice.current?.stop(), []);

  const sample = () => {
    if (playing) { voice.current?.stop(); setPlaying(false); return; }
    voice.current ??= new Voice({ provider: 'primary', gender: prefs.gender, rate: prefs.rate });
    voice.current.cfg = { provider: server?.primary || server?.azure ? 'primary' : 'captions', gender: prefs.gender, rate: prefs.rate };
    setPlaying(true);
    const clip = voice.current.speak('Hello! I am Sabi. Together we will keep your sales book, one step at a time.');
    clip.done.then(() => setPlaying(false));
  };
  const v = server?.primary?.[prefs.gender];

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <p className="eyebrow">Sabi · everyday skills</p>
          <h1>Learn it by doing it, with a patient tutor beside you.</h1>
          <p className="lede">Sabi explains any topic on a live canvas. Ask a question, watch ideas take shape, or practise everyday skills at your own pace.</p>
        </div>
      </header>

      <TopicComposer onSubmit={onExplore} />
      <section className="class-library" aria-label="Your classes">
        <div className="class-library-heading"><div><p className="eyebrow">YOUR LEARNING, KEPT TOGETHER</p><h2>Your classes <span>{classes.length}</span></h2><p>Generated lessons stay here, including parts you have not watched yet. Saved in this browser on this device, not synced to an account.</p></div><input aria-label="Search your classes" placeholder="Find a class…" value={classSearch} onChange={e=>setClassSearch(e.target.value)}/></div>
        {libraryError && <p role="alert">{libraryError}</p>}
        {classes.length ? <div className="class-grid">{classes.filter(c=>c.title.toLowerCase().includes(classSearch.toLowerCase())).map(c=><article className="card saved-class" key={c.id}><div className="saved-class-icon"><Sparkles size={22}/></div><h3>{c.title}</h3><p>{c.generatedBeats?.length ?? 0} saved explanations · {fmtWhen(c.createdAt)}</p><div className="lc-actions"><button className="btn primary" onClick={()=>onOpenReplay(c.id)}>Open class <ArrowRight size={16}/></button><button className="btn" onClick={()=>onExplore(c.title)}>Ask Sabi again</button></div></article>)}</div>:<div className="card empty">Your first class will appear here automatically as Sabi generates it. Leaving the canvas does not delete it.</div>}
      </section>
      <div className="home-grid">
        <section className="home-main" aria-label="Lessons">
          {saved && !saved.finished && (
            <button className="continue-card" onClick={() => onStart(false)}>
              <span className="continue-icon"><Clock size={22} aria-hidden /></span>
              <span className="continue-text">
                <span className="continue-kicker">Continue where you stopped</span>
                <span className="continue-title">Record your sales · Step {saved.step + 1} of {LESSON.length}</span>
                <span className="mini-progress" aria-hidden><span style={{ width: `${((saved.step + 1) / LESSON.length) * 100}%` }} /></span>
              </span>
              <span className="continue-go">Continue <ArrowRight size={18} aria-hidden /></span>
            </button>
          )}

          <h2 className="section-title">Guided practice</h2>
          <div className="lesson-cards">
            <article className="lesson-card featured">
              <div className="lc-art" aria-hidden><Receipt size={26} /></div>
              <h3>Record your sales</h3>
              <p>Write one sale in a sales book, then work out revenue, total cost and gross profit.</p>
              <div className="lc-meta"><span>{LESSON.length} steps</span><span>About 10 minutes</span></div>
              <div className="lc-actions">
                <button className="btn primary" onClick={() => onStart(true)}>{saved ? <><RotateCcw size={16} aria-hidden /> Start over</> : <><Play size={16} aria-hidden /> Start lesson</>}</button>
              </div>
            </article>
            <article className="lesson-card">
              <div className="lc-art amber" aria-hidden><TrendingUp size={26} /></div>
              <h3>Gross profit, step by step</h3>
              <p>Practise more sales and spot the difference between gross profit and what is left after expenses.</p>
              <div className="lc-meta"><span className="soon">Coming soon</span></div>
            </article>
            <article className="lesson-card">
              <div className="lc-art blue" aria-hidden><MonitorSmartphone size={26} /></div>
              <h3>Use a spreadsheet</h3>
              <p>Sabi guides you over a real spreadsheet on your computer. You do the clicking and typing.</p>
              <div className="lc-meta"><span className="tag-desktop">Desktop helper</span></div>
              <div className="lc-actions"><button className="btn" onClick={() => setDesktopInfo((x) => !x)} aria-expanded={desktopInfo}>How to open it</button></div>
              {desktopInfo && <p className="lc-note">On your computer, run <code>npm run desktop</code> in the Sabi folder. A small Sabi panel appears next to your spreadsheet.</p>}
            </article>
            <article className="lesson-card ghost" aria-label="More lessons coming soon">
              <Sparkles size={20} aria-hidden />
              <p>More lessons are on the way: stock, savings and pricing.</p>
            </article>
          </div>
        </section>

        <aside className="home-side">
          <section className="card voice-card" aria-label="Voice">
            <h2 className="card-title">Sabi's voice</h2>
            <div className="seg" role="radiogroup" aria-label="Voice">
              {(['female', 'male'] as const).map((g) => (
                <button key={g} role="radio" aria-checked={prefs.gender === g} className={prefs.gender === g ? 'on' : ''} onClick={() => { voice.current?.stop(); setPlaying(false); setPrefs((p) => ({ ...p, gender: g })); }}>
                  {g === 'female' ? 'Female' : 'Male'}
                </button>
              ))}
            </div>
            <p className="voice-name">{v ? `${v.name} · ${v.accent}` : server?.azure ? 'Nigerian English voice' : 'Captions only (voice is off)'}</p>
            <button className="btn wide" onClick={sample} disabled={!server?.primary && !server?.azure}>{playing ? <><Square size={15} aria-hidden /> Stop sample</> : <><Play size={15} aria-hidden /> Play a sample</>}</button>
            <p className="fine">If the main voice is busy, Sabi switches to a Nigerian English voice by itself.</p>
          </section>

          <section className="card" aria-label="Replays">
            <div className="card-head"><h2 className="card-title">Replays</h2></div>
            {replays.length === 0 ? <p className="empty">Your lessons are saved here so you can watch them again.</p> : (
              <ul className="replay-mini">
                {replays.map((r) => (
                  <li key={r.id}><button onClick={() => onOpenReplay(r.id)}>
                    <PlayCircle size={18} aria-hidden />
                    <span className="rm-text"><span className="rm-title">{r.title}</span><span className="rm-meta">{fmtWhen(r.createdAt)} · {fmtDuration(r.duration)}</span></span>
                  </button></li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
