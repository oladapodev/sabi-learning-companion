import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Pause, Play, Trash2, SkipBack, SkipForward, MoreHorizontal, BookOpen } from 'lucide-react';
import type { Prefs } from '../App';
import { Board } from '../board/Board';
import { SalesBookStatic } from '../board/SalesBook';
import { chapters, deleteSession, getSession, listSessions, stateAt, type Session } from '../engine/recorder';
import { fmtDuration, fmtWhen } from './format';
import { buildClassBoard } from '../engine/classModel';
import { plainTitle } from '../../shared/diagram.mjs';
import { union } from '../board/types';
import { fieldOf } from '../../shared/fields.mjs';
import { DEFAULT_BOARD_BG, type BoardBg } from '../lib/boards';
import { FieldIcon } from './FieldIcon';
import { Sabi } from './Sabi';
import { BgPicker, ChapterStrip, Popover, SourcesList, usePhone } from './class/parts';

/** Saved class: the whole study sheet (every chapter frame) rebuilt from the saved beats. Works for
 * classes saved before chapters existed too (their complete diagrams become frames). */
function ClassNotes({ session, bg, index, setIndex }: { session: Session; bg: BoardBg; index: number; setIndex: (i: number) => void }) {
  const mode = session.layout ?? (typeof innerWidth === 'number' && innerWidth < 700 ? 'narrow' : 'wide');
  const { board, objects } = useMemo(() => buildClassBoard(session.generatedBeats ?? [], mode), [session, mode]);
  const chapterList = board.chapters;
  const current = chapterList[Math.min(index, Math.max(0, chapterList.length - 1))];
  const said = (session.generatedBeats ?? []).filter(b => plainTitle(b.beat?.chapter ?? b.chapter ?? '') === current?.title).map(b => b.say);
  const rect = current ? board.rects[current.index] : union(objects);
  const [backupError, setBackupError] = useState('');
  const phone = usePhone();
  const backup = () => {
    try { const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `sabi-class-${session.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch { setBackupError('The backup could not be downloaded.'); }
  };
  if (!current) return <div className="class-notes rp-notes"><div className="cs-empty"><Sabi state="oops" size={80} /><b>This saved class has nothing to show.</b></div></div>;
  return <div className="class-notes rp-notes">
    <div className="rp-board"><Board objects={objects} tool="pan" readOnly staticT={100000} cursor={{ x: 0, y: 0, visible: false }} focus={{ rect, nonce: index + 1 }} selected={null} onSelect={() => {}} bg={bg} insets={{ bottom: 0, right: phone ? 0 : 60 }} /></div>
    <aside className="class-notes-content rp-side">
      <nav className="rp-chapters" aria-label="Saved class explanations">
        {chapterList.map((ch, i) => <button type="button" key={i} className={current.index === i ? 'on' : ''} aria-current={current.index === i ? 'step' : undefined} onClick={() => setIndex(i)}>
          <span>{i + 1}</span><div><strong>{ch.title}</strong>{ch.notes[0] && <p>{ch.notes[0].text.slice(0, 110)}</p>}</div>
        </button>)}
      </nav>
      <section className="rp-chapter" aria-label={`Chapter ${current.index + 1}`}>
        <p className="rp-eyebrow">Chapter {current.index + 1} of {chapterList.length}</p>
        <h2>{current.title}</h2>
        {current.notes.length > 0 && <ol className="class-notes-list rp-notelist">{current.notes.map(n => <li key={n.id}><b aria-hidden>{n.n}</b><span>{n.text}</span></li>)}</ol>}
        {said.length > 0 && <div className="rp-said"><h3>What Sabi said</h3>{said.map((t, i) => <p key={i} className="class-explanation">{t}</p>)}</div>}
      </section>
      {session.sources?.length ? <section className="rp-sources" aria-label="Sources"><h3>Sources</h3><SourcesList sources={session.sources} /></section> : null}
      <section className="rp-backup">
        <p>Classes are saved in this browser only. Download a backup before you clear your browser data.</p>
        <button type="button" className="ui-btn sm" onClick={backup}><Download size={15} aria-hidden /> Download class backup</button>
        {backupError && <p role="alert">{backupError}</p>}
      </section>
    </aside>
  </div>;
}

function ExportButton({ id, compact = false }: { id: string; compact?: boolean }) {
  const [progress, setProgress] = useState<number | null>(null), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const run = async () => {
    const ac = new AbortController(); controller.current = ac; setProgress(0); setError('');
    try { const session = await getSession(id); if (!session) throw new Error('Replay not found.'); const { downloadVideo, exportVideo } = await import('../engine/exportVideo'); downloadVideo(await exportVideo(session, ac.signal, setProgress), id); }
    catch (e) { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Export failed.'); }
    finally { setProgress(null); controller.current = null; }
  };
  return <div className="export-control rp-export">{progress == null ? <button type="button" className={`ui-btn sm ${compact ? 'icon' : ''}`} onClick={run} aria-label={compact ? 'Download video' : undefined} title="Download video"><Download size={15} aria-hidden />{!compact && ' Download video'}</button> : <div className="export-progress rp-progress" role="status"><span>Exporting {Math.round(progress * 100)}%</span><i aria-hidden><b style={{ transform: `scaleX(${progress})` }} /></i><progress className="sr-only" max={1} value={progress} aria-label="Video export progress" /><button type="button" className="ui-btn sm" onClick={() => controller.current?.abort()}>Cancel export</button></div>}{error && <p role="alert" className="export-error">{error}</p>}</div>;
}

export function ReplaysPage({ onOpen }: { onOpen: (id: string) => void }) {
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof listSessions>>>([]), [error, setError] = useState('');
  const refresh = () => listSessions().then(setSessions).catch(() => setError('Saved replays could not be opened on this browser.'));
  useEffect(() => { refresh(); }, []);
  return <div className="home replays-page"><p className="eyebrow">Replays</p><h1>Watch a class again.</h1><p className="lede">Every class is saved on this device.</p>{error && <p role="alert">{error}</p>}{sessions.length ? <div className="replay-list">{sessions.map(s => <article className="card replay-card" key={s.id}><div className="replay-art"><Play size={26} /></div><div className="replay-details"><h2>{s.title}</h2><p>{fmtWhen(s.createdAt)} · {fmtDuration(s.duration)} · {s.events} moments</p></div><button className="btn primary" onClick={() => onOpen(s.id)}><Play size={16} /> Watch replay</button><ExportButton id={s.id} /><button className="icon-btn" aria-label={`Delete replay ${s.title}`} onClick={async () => { if (confirm('Delete this replay from this device?')) { await deleteSession(s.id); refresh(); } }}><Trash2 size={18} /></button></article>)}</div> : <div className="card empty">You have no replays yet. Start a lesson to make one.</div>}</div>;
}

export function ReplayView({ id, onBack, prefs }: { id: string; onBack: () => void; prefs?: Prefs }) {
  const [view, setView] = useState<'notes' | 'replay'>('notes');
  const [session, setSession] = useState<Session | null>(null), [error, setError] = useState('');
  const [t, setT] = useState(0), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1);
  const [index, setIndex] = useState(0);
  const [menu, setMenu] = useState(false);
  const [bgLocal, setBgLocal] = useState<BoardBg | null>(null);
  const bg: BoardBg = bgLocal ?? prefs?.board ?? DEFAULT_BOARD_BG;
  const phone = usePhone();
  const sounds = useRef(new Map<string, HTMLAudioElement>());
  useEffect(() => { getSession(id).then(s => { if (s) setSession(s); else setError('This replay was not found.'); }).catch(() => setError('Could not open this replay.')); }, [id]);
  useEffect(() => {
    if (!playing || !session) return;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => { const dt = (now - last) * rate; last = now; setT(old => { const next = Math.min(session.duration, old + dt); if (next >= session.duration) setPlaying(false); return next; }); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [playing, rate, session]);
  const state = useMemo(() => stateAt(session?.events ?? [], t), [session, t]);
  const markers = useMemo(() => chapters(session?.events ?? []), [session]);
  const notesBoard = useMemo(() => session?.generatedBeats?.length ? buildClassBoard(session.generatedBeats, session.layout ?? 'wide').board : null, [session]);
  useEffect(() => {
    const wanted = new Set(playing ? state.audio.map(a => a.rid) : []);
    for (const [rid, el] of sounds.current) if (!wanted.has(rid)) { el.pause(); el.removeAttribute('src'); el.load(); sounds.current.delete(rid); }
    if (playing) for (const clip of state.audio) {
      let el = sounds.current.get(clip.rid);
      if (!el) { el = new Audio(`/api/audio/${encodeURIComponent(clip.rid)}`); sounds.current.set(clip.rid, el); el.currentTime = clip.offset / 1000; el.play().catch((e: Error) => { if (e.name !== 'AbortError' && sounds.current.get(clip.rid) === el) setError('A saved voice clip could not play. Captions are still available.'); }); }
      el.playbackRate = rate;
      if (Math.abs(el.currentTime - clip.offset / 1000) > 0.35) el.currentTime = clip.offset / 1000;
    }
  }, [state.audio, playing, rate]);
  useEffect(() => () => { for (const a of sounds.current.values()) a.pause(); sounds.current.clear(); }, []);
  const seek = (n: number) => setT(Math.max(0, Math.min(session?.duration ?? 0, n)));
  const field = session?.field ? fieldOf(session.field) : null;
  const header = (sub: string, actions: React.ReactNode, strip?: React.ReactNode) => <header className="cs-top">
    <button type="button" className="ui-btn icon sm" onClick={onBack} aria-label="Back to classes"><ArrowLeft size={18} /></button>
    {!phone && <span className="cs-fieldmark" aria-hidden><FieldIcon field={session?.field ?? 'life'} size={17} /></span>}
    <div className="cs-title"><h1>{session?.title ?? 'Saved class'}</h1><p>{field && <><span className="cs-fieldname">{field.name}</span> · </>}{sub}</p></div>
    {strip ?? <span className="rp-spacer" />}
    {actions}
    <div className="cs-menu-wrap">
      <button type="button" className="ui-btn icon sm" data-popover-toggle onClick={() => setMenu(m => !m)} aria-label="Class menu" aria-expanded={menu}><MoreHorizontal size={18} /></button>
      <Popover open={menu} onClose={() => setMenu(false)} label="Class menu" className="cs-menu">
        <div className="cs-menu-group first"><p>Board</p><BgPicker value={bg} onChange={setBgLocal} /></div>
        <p className="cs-menu-fine">This choice is for this page. Change it for every class in your account settings.</p>
      </Popover>
    </div>
  </header>;
  if (!session) return <div className="cs rp"><div className="cs-top"><button type="button" className="ui-btn icon sm" onClick={onBack} aria-label="Back to classes"><ArrowLeft size={18} /></button></div><div className="cs-center"><div className="cs-limit"><Sabi state={error ? 'oops' : 'thinking'} size={96} /><p role={error ? 'alert' : undefined}>{error || 'Opening your class…'}</p></div></div></div>;
  if (session.generatedBeats?.length && view === 'notes') {
    const chaps = notesBoard?.chapters ?? [];
    return <div className={`cs rp ${phone ? 'phone' : ''}`} data-field={session.field ?? undefined}>
      {header(`${session.generatedBeats.length} saved explanations · ${fmtWhen(session.createdAt)}`,
        <button type="button" className={`ui-btn sm primary ${phone ? 'icon' : ''}`} onClick={() => setView('replay')} aria-label="Watch recorded lesson" title="Watch recorded lesson"><Play size={15} aria-hidden />{!phone && 'Watch recorded lesson'}</button>,
        !phone && chaps.length > 1 ? <ChapterStrip items={chaps.map(c => ({ title: c.title, ready: true }))} current={Math.min(index, chaps.length - 1)} onPick={setIndex} /> : undefined)}
      <ClassNotes session={session} bg={bg} index={index} setIndex={setIndex} />
    </div>;
  }
  const chat = session.events.filter(e => e.kind === 'chat');
  const cursor = state.cursor as ({ x: number; y: number; visible: boolean; mode?: 'point' | 'draw' | 'write' } | null);
  return <div className={`cs rp ${phone ? 'phone' : ''}`} data-field={session.field ?? undefined}>
    {header(`Replay · ${fmtWhen(session.createdAt)}`, <>{session.generatedBeats?.length ? <button type="button" className={`ui-btn sm ${phone ? 'icon' : ''}`} onClick={() => setView('notes')} aria-label="Class notes" title="Class notes"><BookOpen size={15} aria-hidden />{!phone && 'Class notes'}</button> : null}<ExportButton id={id} compact={phone} /></>)}
    <div className="cs-body replay-body rp-body">
      <section className="cs-stage" aria-label="Replay board">
        <Board objects={state.objects} tool="select" readOnly staticT={t} cursor={cursor ?? { x: 0, y: 0, visible: false }} talking={playing && !!state.caption} focus={null} selected={null} onSelect={() => {}} camera={state.camera ?? { x: 0, y: 0, zoom: 0.65 }} renderTableStatic={o => <SalesBookStatic o={o} />} bg={bg} insets={{ bottom: 0, right: 0 }} hideChrome>
          {state.caption && <div className="rp-caption no-board"><Sabi state={playing ? 'speaking' : 'idle'} size={phone ? 44 : 56} /><p className="replay-caption">{state.caption}</p></div>}
        </Board>
      </section>
      {!phone && <aside className="rp-moments" aria-label="Lesson moments">
        <h3>Lesson moments</h3>
        {chat.map((e, i) => <button type="button" key={i} className={`replay-message rp-moment ${e.payload.from} ${e.t <= t ? 'seen' : ''}`} onClick={() => seek(e.t)}><small>{fmtDuration(e.t)}</small><p>{e.payload.text}</p></button>)}
      </aside>}
    </div>
    {error && <p role="alert" className="replay-error rp-error">{error}</p>}
    <footer className="transport rp-transport">
      <button type="button" className="ui-btn icon sm" aria-label="Back 5 seconds" onClick={() => seek(t - 5000)}><SkipBack size={17} /></button>
      <button type="button" className="ui-btn icon primary rp-play" aria-label={playing ? 'Pause replay' : 'Play replay'} onClick={() => { if (t >= session.duration) setT(0); setPlaying(!playing); }}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
      <button type="button" className="ui-btn icon sm" aria-label="Forward 5 seconds" onClick={() => seek(t + 5000)}><SkipForward size={17} /></button>
      <span className="num rp-time" data-testid="replay-time">{fmtDuration(t)} / {fmtDuration(session.duration)}</span>
      <div className="scrubber rp-scrub" style={{ '--p': `${(t / (session.duration || 1)) * 100}%` } as React.CSSProperties}>
        <input type="range" aria-label="Replay position" min={0} max={session.duration || 1} value={t} onChange={e => seek(Number(e.target.value))} />
        {markers.map((m, i) => <button type="button" key={i} className="chapter rp-mark" style={{ left: `${m.t / (session.duration || 1) * 100}%` }} title={m.label} aria-label={`Seek to ${m.label}`} onClick={() => seek(m.t)} />)}
      </div>
      <select className="gl-lang rp-rate" aria-label="Replay speed" value={rate} onChange={e => setRate(Number(e.target.value))}>{[0.75, 1, 1.25, 1.5, 2].map(r => <option key={r} value={r}>{r}×</option>)}</select>
    </footer>
  </div>;
}
