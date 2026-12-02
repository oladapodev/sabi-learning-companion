import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Sparkles, Pause, Play, Square, Hand, PenLine, MousePointer2, Send, PlayCircle } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Board, type Tool } from '../board/Board';
import { useExplore } from '../engine/useExplore';

export const TOPIC_EXAMPLES = ['How to use Excel', 'What is photosynthesis?', 'How to send an email'];
export function TopicComposer({ onSubmit, compact = false }: { onSubmit: (topic: string) => void; compact?: boolean }) {
  const [value, setValue] = useState('');
  return <section className={`topic-composer ${compact ? 'compact' : ''}`} aria-label="Learn any topic">
    <div className="topic-heading"><Sparkles size={20} aria-hidden /><span>YOUR CURIOSITY, YOUR CLASSROOM</span></div>
    <h2>What would you like to learn?</h2>
    <p>Pick any topic. Sabi explains it out loud and draws as it teaches, without stopping after every step.</p>
    <form onSubmit={e => { e.preventDefault(); if (value.trim()) onSubmit(value.trim()); }}>
      <label className="sr-only" htmlFor="explore-topic">What would you like to learn?</label>
      <input id="explore-topic" value={value} onChange={e => setValue(e.target.value)} maxLength={240} placeholder="Type any topic, from email to ecosystems…" required />
      <button className="btn primary" type="submit" disabled={!value.trim()}><Sparkles size={16} aria-hidden /> Teach me</button>
    </form>
    <div className="topic-examples"><span>Try a topic</span>{TOPIC_EXAMPLES.map(example => <button key={example} onClick={() => { setValue(example); onSubmit(example); }}>{example}</button>)}</div>
    {!compact && <p className="fine">Live AI teaching, not a prewritten lesson. For hands-on desktop practice, you stay in control of every click.</p>}
  </section>;
}

export function Explore({ initialTopic, prefs, server, onExit, onOpenReplay }: { initialTopic: string; prefs: Prefs; server: ServerStatus | null; onExit: () => void; onOpenReplay: (id: string) => void }) {
  const [showTranscript, setShowTranscript] = useState(false);
  const [captionsOnly, setCaptionsOnly] = useState(false);
  const config = useMemo(() => ({ provider: (captionsOnly || (!server?.primary && !server?.azure) ? 'captions' : 'primary') as 'primary' | 'captions', gender: prefs.gender, rate: prefs.rate }), [captionsOnly, server, prefs.gender, prefs.rate]);
  const s = useExplore(config);
  const [tool, setTool] = useState<Tool>('pan');
  const [selected, setSelected] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [newTopic, setNewTopic] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => { if (initialTopic) void s.request(initialTopic); }, []);
  useEffect(() => { transcript.current?.scrollTo({ top: transcript.current.scrollHeight, behavior: 'smooth' }); }, [s.messages.length]);
  const start = (topic: string) => { setNewTopic(false); setQuestion(''); void s.request(topic); };
  return <div className={`explore ${showTranscript ? '' : 'cinema-mode'} ${s.paused ? 'lesson-paused' : ''}`}>
    <header className="explore-head">
      <button className="btn" onClick={async () => { s.stop(); await s.persist(); onExit(); }} aria-label="Back to home"><ArrowLeft size={17} /></button>
      <div className="explore-title"><p className="eyebrow">Explore with Sabi · live AI</p><h1>{s.topic || 'Learn anything, one clear idea at a time'}</h1></div>
      <button className="btn" onClick={() => setShowTranscript(v=>!v)} aria-pressed={showTranscript}>{showTranscript?'Focus on lesson':'Show conversation'}</button>
      <button className="btn" onClick={() => setNewTopic(v => !v)} aria-expanded={newTopic}>New topic</button>
      <span className="class-save-state" role="status">{s.savedAt ? 'Saved to Your classes · this device' : 'Classes save automatically on this device'}</span>
    </header>
    {(!s.topic || newTopic) && <div className="explore-composer"><TopicComposer onSubmit={start} compact /></div>}
    <div className="explore-workspace">
      <section className="board-wrap" aria-label="Live teaching canvas">
        <Board objects={s.objects} tool={tool} cursor={s.cursor} focus={s.focus} selected={selected} onSelect={setSelected}
          onLearnerAdd={s.add} onLearnerRemove={s.remove} onLearnerUpdate={s.update} onView={s.onView}
          onQuizPick={(id, option) => { const quiz = s.objects.find(o => o.id === id); s.update(id, { picked: option }); void s.request(s.topic, `For the question “${quiz?.text ?? ''}”, I chose ${option}. Please explain.`); }}
          onAskAbout={o => { void s.request(s.topic, `Please explain this part: ${o.text || o.kind}`); }}>
          {!s.objects.length && <div className="explore-board-empty no-board"><Sparkles size={32} aria-hidden /><h2>A little curiosity goes a long way.</h2><p>{s.busy ? 'Your live AI tutor is preparing the board…' : 'Choose a topic and watch the explanation take shape here.'}</p></div>}
          {s.chapter && <div className="scene-chapter no-board"><span>SCENE {s.chapterIndex}</span><strong>{s.chapter}</strong></div>}
          {s.caption && <div className="caption-pill no-board" aria-live="polite" data-testid="explore-caption">{s.caption}</div>}
          <div className="toolbar no-board" role="toolbar" aria-label="Explore board tools">
            {([{ id: 'pan', name: 'Pan', icon: <Hand size={17} /> }, { id: 'select', name: 'Select', icon: <MousePointer2 size={17} /> }, { id: 'pen', name: 'Pen', icon: <PenLine size={17} /> }] as const).map(t => <button key={t.id} className={`tb-btn ${tool === t.id ? 'on' : ''}`} aria-label={t.name} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>{t.icon}</button>)}
            <span className="tb-sep" /><span className="explore-tool-note">Explore the board without interrupting Sabi</span>
          </div>
        </Board>
      </section>
      <aside className="explore-panel" aria-label="Teaching conversation">
        <div className="explore-controls">
          <div className="explore-status" role="status" aria-label="Live teaching status"><span className={s.busy && !s.paused ? 'live-dot active' : 'live-dot'} />{s.status}</div>
          {s.provider && <p className="fine explore-provider">{s.provider}</p>}
          <div className="explore-control-row">
            <button className="btn" disabled={!s.busy} onClick={s.paused ? s.resume : s.pause}>{s.paused ? <Play size={16} /> : <Pause size={16} />}{s.paused ? 'Resume' : 'Pause'}</button>
            <button className="btn" disabled={!s.busy} onClick={s.stop}><Square size={14} />Stop</button>
            <button className="btn" disabled={!s.messages.some(m => m.from === 'tutor')} onClick={async () => { s.stop(); if (await s.persist()) onOpenReplay(s.replayId); }} aria-label="Save and open replay"><PlayCircle size={17} />Replay</button>
          </div>
          <label className="explore-caption-toggle"><input type="checkbox" checked={captionsOnly || config.provider === 'captions'} onChange={e => setCaptionsOnly(e.target.checked)} disabled={!server?.primary && !server?.azure} /> Captions only</label>
          <p className="fine">Sabi keeps teaching automatically. Pause whenever you need a moment. AI can make mistakes, so check important details.</p>
        </div>
        {s.error && <div className="explore-error" role="alert"><p>{s.error}</p><button className="btn" onClick={() => void s.retry()}>Retry live AI</button></div>}
        <div className="explore-transcript" ref={transcript} role="log" aria-label="Live lesson transcript" aria-live="polite">
          {!s.messages.length && <p className="empty">No scripts, no fixed subject. Start with something you have always wanted to understand.</p>}
          {s.messages.map((message, i) => <article key={i} className={`explore-message ${message.from}`}><span>{message.from === 'tutor' ? 'Sabi' : 'You'}</span><p>{message.text}</p></article>)}
        </div>
        <form className="explore-followup" onSubmit={e => { e.preventDefault(); if (!question.trim() || !s.topic) return; void s.request(s.topic, question.trim()); setQuestion(''); }}>
          <label htmlFor="explore-question">Ask a follow-up or change direction</label>
          <div><input id="explore-question" value={question} onChange={e => setQuestion(e.target.value)} placeholder="Explain that more simply…" maxLength={600} disabled={!s.topic} /><button className="btn primary" type="submit" aria-label="Send follow-up" disabled={!s.topic || !question.trim()}><Send size={17} /></button></div>
          <p className="fine">Sending a question interrupts the current explanation.</p>
        </form>
      </aside>
    </div>
  </div>;
}
