import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Pause, Play, Trash2, SkipBack, SkipForward } from 'lucide-react';
import { Board } from '../board/Board';
import { SalesBookStatic } from '../board/SalesBook';
import { chapters, deleteSession, getSession, listSessions, stateAt, type Session } from '../engine/recorder';
import { fmtDuration, fmtWhen } from './format';
import { diagramObjects } from '../board/diagram';
import { union } from '../board/types';

function ClassNotes({session}:{session:Session}) {
  const [index,setIndex] = useState(0);
  const beat = session.generatedBeats![index];
  const objects = useMemo(()=>diagramObjects(beat.diagram,[],0),[beat]);
  const [backupError,setBackupError] = useState('');
  const backup = () => {
    try { const url=URL.createObjectURL(new Blob([JSON.stringify(session,null,2)],{type:'application/json'})); const a=document.createElement('a');a.href=url;a.download=`sabi-class-${session.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000); }
    catch {setBackupError('The backup could not be downloaded.');}
  };
  return <div className="class-notes"><div className="class-notes-board board-wrap"><Board objects={objects} tool="pan" readOnly staticT={100000} cursor={{x:0,y:0,visible:false}} focus={{rect:union(objects),nonce:index}} selected={null} onSelect={()=>{}} /></div><aside className="class-notes-content"><p className="eyebrow">COMPLETE GENERATED CLASS</p><h2>{beat.chapter || beat.diagram.title}</h2><p className="class-explanation">{beat.say}</p><p className="fine">All generated explanations are kept, even if you left before narration finished. Saved in this browser only. Download a backup before clearing browser data.</p><button className="btn" onClick={backup}><Download size={16}/>Download class backup</button>{backupError&&<p role="alert">{backupError}</p>}<nav aria-label="Saved class explanations">{session.generatedBeats!.map((b,i)=><button key={i} className={index===i?'on':''} aria-current={index===i?'step':undefined} onClick={()=>setIndex(i)}><span>{i+1}</span><div><strong>{b.chapter||b.diagram.title}</strong><p>{b.say.slice(0,110)}…</p></div></button>)}</nav></aside></div>;
}

function ExportButton({ id }: { id: string }) {
  const [progress, setProgress] = useState<number | null>(null), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const run = async () => {
    const ac = new AbortController(); controller.current = ac; setProgress(0); setError('');
    try { const session = await getSession(id); if (!session) throw new Error('Replay not found.'); const { downloadVideo, exportVideo } = await import('../engine/exportVideo'); downloadVideo(await exportVideo(session, ac.signal, setProgress), id); }
    catch (e) { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Export failed.'); }
    finally { setProgress(null); controller.current = null; }
  };
  return <div className="export-control">{progress == null ? <button className="btn" onClick={run}><Download size={16} /> Download video</button> : <div className="export-progress" role="status"><span>Exporting {Math.round(progress * 100)}%</span><progress max={1} value={progress} aria-label="Video export progress" /><button className="btn" onClick={() => controller.current?.abort()}>Cancel export</button></div>}{error && <p role="alert" className="export-error">{error}</p>}</div>;
}

export function ReplaysPage({ onOpen }: { onOpen: (id: string) => void }) {
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof listSessions>>>([]), [error, setError] = useState('');
  const refresh = () => listSessions().then(setSessions).catch(() => setError('Saved replays could not be opened on this browser.'));
  useEffect(() => { refresh(); }, []);
  return <div className="home replays-page"><p className="eyebrow">Your learning library</p><h1>Watch how far you have come.</h1><p className="lede">Every board, caption and answer, saved on this device.</p>{error && <p role="alert">{error}</p>}{sessions.length ? <div className="replay-list">{sessions.map(s => <article className="card replay-card" key={s.id}><div className="replay-art"><Play size={26} /></div><div className="replay-details"><h2>{s.title}</h2><p>{fmtWhen(s.createdAt)} · {fmtDuration(s.duration)} · {s.events} moments</p></div><button className="btn primary" onClick={() => onOpen(s.id)}><Play size={16} /> Watch replay</button><ExportButton id={s.id} /><button className="icon-btn" aria-label={`Delete replay ${s.title}`} onClick={async () => { if (confirm('Delete this replay from this device?')) { await deleteSession(s.id); refresh(); } }}><Trash2 size={18} /></button></article>)}</div> : <div className="card empty">Start a lesson and your replay will appear here automatically.</div>}</div>;
}

export function ReplayView({ id, onBack }: { id: string; onBack: () => void }) {
  const [view,setView] = useState<'notes'|'replay'>('notes');
  const [session, setSession] = useState<Session | null>(null), [error, setError] = useState('');
  const [t, setT] = useState(0), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1);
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
  if (!session) return <div className="home"><button className="btn" onClick={onBack}><ArrowLeft size={16} /> Replays</button><p>{error || 'Opening your replay…'}</p></div>;
  if (session.generatedBeats?.length && view==='notes') return <div className="replay-view"><header className="replay-head"><button className="btn" onClick={onBack}><ArrowLeft size={16}/>Library</button><div><h2>{session.title}</h2><span>{session.generatedBeats.length} saved explanations · {fmtWhen(session.createdAt)}</span></div><button className="btn" onClick={()=>setView('replay')}><Play size={16}/>Watch recorded lesson</button></header><ClassNotes session={session}/></div>;
  return <div className="replay-view"><header className="replay-head"><button className="btn" onClick={onBack}><ArrowLeft size={16} /> Replays</button><div><h2>{session.title}</h2><span>{fmtWhen(session.createdAt)} · Read-only replay</span></div><ExportButton id={id} /></header><div className="replay-body"><div className="board-wrap"><Board objects={state.objects} tool="select" readOnly staticT={t} cursor={state.cursor ?? { x: 0, y: 0, visible: false }} focus={null} selected={null} onSelect={() => {}} camera={state.camera ?? { x: 0, y: 0, zoom: 0.65 }} renderTableStatic={o => <SalesBookStatic o={o} />} >{state.caption && <div className="caption-pill replay-caption">{state.caption}</div>}</Board></div><aside className="replay-chat"><h3>Lesson moments</h3>{session.events.filter(e => e.kind === 'chat').map((e, i) => <button key={i} className={`replay-message ${e.payload.from} ${e.t <= t ? 'seen' : ''}`} onClick={() => seek(e.t)}><small>{fmtDuration(e.t)}</small><p>{e.payload.text}</p></button>)}</aside></div>{error && <p role="alert" className="replay-error">{error}</p>}<footer className="transport"><button className="icon-btn" aria-label="Back 5 seconds" onClick={() => seek(t - 5000)}><SkipBack size={19} /></button><button className="btn primary" aria-label={playing ? 'Pause replay' : 'Play replay'} onClick={() => { if (t >= session.duration) setT(0); setPlaying(!playing); }}>{playing ? <Pause size={19} /> : <Play size={19} />}</button><button className="icon-btn" aria-label="Forward 5 seconds" onClick={() => seek(t + 5000)}><SkipForward size={19} /></button><span className="num" data-testid="replay-time">{fmtDuration(t)} / {fmtDuration(session.duration)}</span><div className="scrubber"><input type="range" aria-label="Replay position" min={0} max={session.duration || 1} value={t} onChange={e => seek(Number(e.target.value))} />{markers.map((m, i) => <button key={i} className="chapter" style={{ left: `${m.t / (session.duration || 1) * 100}%` }} title={m.label} aria-label={`Seek to ${m.label}`} onClick={() => seek(m.t)} />)}</div><select aria-label="Replay speed" value={rate} onChange={e => setRate(Number(e.target.value))}>{[0.75, 1, 1.25, 1.5, 2].map(r => <option key={r} value={r}>{r}×</option>)}</select></footer></div>;
}
