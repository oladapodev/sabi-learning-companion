import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { COLUMNS, ColumnKey, Row, emptyRow, expectedForRow, totals } from './lib/ledger';
import { LESSON, LessonState, initialLesson, lessonReducer, TOMATO, Mark } from './lib/lesson';
import { formatNaira, parseAmount, sameAmount } from './lib/money';
import { toCSV } from './lib/csv';
import type { Stroke } from './lib/board';
import { Speaker, SpeakHandle, VoiceMode, azureSpeaker, browserSpeaker, captionsSpeaker, interpretTranscript, recognitionAvailable, startRecognition } from './lib/speech';
import { Scene } from './Scenes';
import { Board } from './Board';

const STORE = 'sabi.v2';
interface Saved { rows: Row[]; lesson: LessonState; pages: Record<string, Stroke[]> }
function load(): Saved | null {
  try { const s = localStorage.getItem(STORE); return s ? JSON.parse(s) : null; } catch { return null; }
}
const freshRows = () => [emptyRow('r0'), emptyRow('r1')];

function Marks({ marks }: { marks: Mark[] }) {
  return (
    <svg className="marks" viewBox="0 0 400 290" aria-hidden>
      {marks.map((m, i) => (
        <g key={i}>
          {m.shape === 'circle'
            ? <ellipse className="mark" cx={m.rect.x + m.rect.w / 2} cy={m.rect.y + m.rect.h / 2} rx={m.rect.w / 2 + 8} ry={m.rect.h / 2 + 8} />
            : <rect className="mark" x={m.rect.x - 5} y={m.rect.y - 5} width={m.rect.w + 10} height={m.rect.h + 10} rx={8} />}
          {m.label && <text x={m.rect.x + m.rect.w / 2} y={m.rect.y + m.rect.h + 24} textAnchor="middle">{m.label}</text>}
        </g>
      ))}
    </svg>
  );
}

export default function App() {
  const saved = useMemo(load, []);
  const [rows, setRows] = useState<Row[]>(saved?.rows ?? freshRows());
  const [lesson, dispatch] = useReducer(lessonReducer, saved?.lesson ?? initialLesson);
  const [pages, setPages] = useState<Record<string, Stroke[]>>(saved?.pages ?? {});
  const [started, setStarted] = useState(Boolean(saved && saved.lesson.log.length > 1));
  const [server, setServer] = useState<{ azure: boolean; voice: string } | null>(null);
  const [mode, setMode] = useState<VoiceMode>('browser');
  const [rate, setRate] = useState(1);
  const [progress, setProgress] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [halted, setHalted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [question, setQuestion] = useState('');
  const [replay, setReplay] = useState(0);
  const handle = useRef<SpeakHandle | null>(null);
  const stopRec = useRef<(() => void) | null>(null);
  const spokenUpTo = useRef(saved?.lesson.log.length ?? 0);
  const logEnd = useRef<HTMLDivElement>(null);

  const step = LESSON[lesson.index];
  const fb = lesson.feedback;
  const showingHint = !!fb && !fb.ok;
  const scene = showingHint && fb.scene ? fb.scene : step.scene;
  const marks = (showingHint ? fb.marks : undefined) ?? step.marks ?? [];
  const lastTutor = [...lesson.log].reverse().find((m) => m.from === 'tutor')!;
  const pageKey = scene;
  const strokes = pages[pageKey] ?? [];

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ rows, lesson, pages })); }, [rows, lesson, pages]);
  useEffect(() => {
    fetch('/api/status').then((r) => r.json()).then((s) => { setServer(s); if (s.azure) setMode('azure'); })
      .catch(() => setServer({ azure: false, voice: '' }));
    if (typeof speechSynthesis === 'undefined') setMode('captions');
  }, []);
  useEffect(() => { logEnd.current?.scrollIntoView?.({ block: 'nearest' }); }, [lesson.log.length]);

  const speaker: Speaker = useMemo(() => {
    if (mode === 'azure' && server?.azure) return azureSpeaker(server.voice);
    if (mode === 'browser') return browserSpeaker() ?? captionsSpeaker();
    return captionsSpeaker();
  }, [mode, server]);

  const cancelSpeech = useCallback(() => { handle.current?.cancel(); handle.current = null; setSpeaking(false); }, []);

  // Speak whatever the tutor said since the last narration. The lesson never advances on its own:
  // after speaking, Sabi waits for the learner to choose, type, draw or ask.
  useEffect(() => {
    if (!started) return;
    const fresh = lesson.log.slice(spokenUpTo.current).filter((m) => m.from === 'tutor').map((m) => m.text);
    spokenUpTo.current = lesson.log.length;
    const text = fresh.length ? fresh.join(' ') : lastTutor.text;
    cancelSpeech();
    setHalted(false); setProgress(0); setNotice(null);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const h = speaker.speak(text, {
      rate,
      onStart: (ms) => { setSpeaking(true); if (speaker.mode !== 'captions') setLatency(Math.round(ms)); },
      onProgress: (p) => setProgress(reduce ? 1 : p),
      onError: (m) => { setNotice(m); setProgress(1); if (speaker.mode !== 'captions') setMode('captions'); },
    });
    handle.current = h;
    h.done.then(() => { if (handle.current === h) { setSpeaking(false); setProgress(1); } });
    return () => h.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.turn, replay, started, speaker]);

  // Practice row: fill in the given facts (never the answers).
  useEffect(() => {
    if (step.kind !== 'explain' && step.practice) {
      setRows((rs) => rs.map((r, i) => i === 1 && !r.item ? { ...r, item: TOMATO.item, quantity: String(TOMATO.qty), unitCost: String(TOMATO.unitCost), unitPrice: String(TOMATO.unitPrice) } : r));
    }
  }, [step]);

  const focusTarget = useCallback(() => {
    if (step.kind !== 'input') return;
    const el = document.querySelector<HTMLInputElement>(`[data-cell="${step.row}-${step.col}"]`);
    el?.focus(); el?.select();
  }, [step]);
  useEffect(() => { if (started) focusTarget(); }, [lesson.index, started, focusTarget]);

  const stop = () => { cancelSpeech(); setHalted(true); };
  const repeat = () => { spokenUpTo.current = lesson.log.length; setReplay((n) => n + 1); };
  const slower = () => { setRate(0.75); repeat(); };
  const showMe = () => repeat();
  const submit = () => { if (step.kind === 'input') dispatch({ type: 'SUBMIT', raw: rows[step.row][step.col] }); };
  const ask = (text: string) => { if (text.trim()) { dispatch({ type: 'ASK', text }); setQuestion(''); } };

  const runCommand = (text: string) => {
    const c = interpretTranscript(text);
    if (!c) return;
    if (c === 'repeat') repeat(); else if (c === 'slower') slower(); else if (c === 'show') showMe();
    else if (c === 'stop') stop(); else if (c === 'try') focusTarget();
    else if (c === 'next') { if (step.kind === 'explain') dispatch({ type: 'CHOOSE', id: 'next', label: text }); else submit(); }
    else if (step.kind === 'input' && /\d/.test(c.answer)) {
      setRows((rs) => rs.map((r, i) => i === step.row ? { ...r, [step.col]: c.answer } : r));
      dispatch({ type: 'SUBMIT', raw: c.answer });
    } else ask(text);
  };

  const pushToTalk = () => {
    if (listening) { stopRec.current?.(); return; }
    cancelSpeech(); setHeard(''); setListening(true); setNotice(null);
    stopRec.current = startRecognition((t, final) => { setHeard(t); if (final) runCommand(t); }, (m) => setNotice(m), () => setListening(false));
  };

  const setCell = (ri: number, k: ColumnKey, v: string) => setRows((rs) => rs.map((r, i) => (i === ri ? { ...r, [k]: v } : r)));
  const addRow = () => setRows((rs) => [...rs, emptyRow(`r${Date.now()}`)]);
  const removeRow = (ri: number) => setRows((rs) => rs.filter((_, i) => i !== ri));
  const exportCSV = () => {
    const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `sabi-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const restart = () => { cancelSpeech(); dispatch({ type: 'RESTART' }); spokenUpTo.current = 0; setRows(freshRows()); setPages({}); setRate(1); setStarted(true); setReplay((n) => n + 1); };

  const tot = totals(rows);
  const target = step.kind === 'input' && !lesson.finished ? `${step.row}-${step.col}` : null;

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo" aria-hidden>●</span> Sabi <small>everyday skills</small></div>
        <div className="status" role="status">
          <span className="pill demo" title="Lesson steps and answers come from a fixed script. No AI model is generating them.">Guided lesson · scripted, not AI</span>
          <span className={`pill ${speaker.mode}`}>{speaker.label}</span>
          {latency != null && <span className="pill muted" title="Time from request to first audio, measured in this browser">first audio {latency} ms</span>}
        </div>
      </header>

      <main className="panes">
        <section className="teach" aria-label="Lesson">
          <div className="lesson-head">
            <h1>Record your sales</h1>
            <span className="stepno">Step {lesson.index + 1} of {LESSON.length}{step.kind !== 'explain' && step.practice ? ' · Practice' : ''}</span>
          </div>
          <Board strokes={strokes} onChange={(s) => setPages((p) => ({ ...p, [pageKey]: s }))}
            onStrokeEnd={(s) => { if (started) dispatch({ type: 'DRAW', stroke: s }); }}>
            {showingHint && <div className="hint-badge">Let's look again</div>}
            <Scene key={`${scene}-${lesson.turn}-${replay}`} id={scene} progress={started ? progress : 0.02} halted={halted} title={lastTutor.text} />
            <Marks marks={marks} />
          </Board>

          {!started ? (
            <div className="start">
              <p className="caption">Teach me how to record my sales.</p>
              <button className="big primary" onClick={() => { setStarted(true); setReplay((n) => n + 1); }}>▶ Start lesson</button>
            </div>
          ) : (<>
            <p className={`caption ${showingHint ? 'wrong' : ''} ${fb?.ok ? 'right' : ''}`} aria-live="polite" data-testid="tutor-says">{lastTutor.text}</p>
            <div className="controls" role="toolbar" aria-label="Voice controls">
              <button onClick={repeat} title="Say it again">↻ Repeat</button>
              <button onClick={slower} aria-pressed={rate < 1}>🐢 Slower</button>
              <button onClick={showMe}>👁 Show me</button>
              {speaking && <button onClick={stop} className="danger">■ Stop</button>}
              {recognitionAvailable() && <button onClick={pushToTalk} className={listening ? 'listening' : ''} aria-pressed={listening} title="Push to talk. Uses your browser's speech recognition, which may send audio to the browser vendor.">🎤 {listening ? 'Listening… tap to end' : 'Talk'}</button>}
            </div>
            {heard && <p className="heard">You said: “{heard}”</p>}
            <div className="reply" aria-label="Your turn">
              {lesson.finished ? <button className="big primary" onClick={restart}>Start again</button>
                : step.kind === 'explain' ? step.choices.map((c) => (
                    <button key={c.id} className={c.id === 'next' ? 'big primary' : 'big'} onClick={() => dispatch({ type: 'CHOOSE', id: c.id, label: c.label })}>{c.label}</button>))
                : step.kind === 'input' ? <><span className="waiting">Your turn: type in the yellow box.</span><button className="big primary" onClick={submit}>Check my answer</button></>
                : <span className="waiting">Your turn: draw on the board with the pen.</span>}
            </div>
            <form className="ask" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
              <input aria-label="Ask Sabi a question" placeholder="Ask a question, e.g. what is profit?" value={question} onChange={(e) => setQuestion(e.target.value)} />
              <button type="submit" disabled={!question.trim()}>Ask</button>
              <button type="button" onClick={() => dispatch({ type: 'BACK' })} disabled={lesson.index === 0}>← Back</button>
            </form>
          </>)}
          {notice && <p className="notice" role="alert">{notice}</p>}
        </section>

        <section className="work" aria-label="Practice ledger">
          <div className="work-head">
            <div>
              <h2>My sales book</h2>
              <p className="disclaimer">Practice ledger inside Sabi. This is not Microsoft Excel.</p>
            </div>
            <div className="work-actions">
              <button onClick={addRow}>+ Add row</button>
              <button onClick={exportCSV} className="primary">⬇ Save as CSV</button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="ledger">
              <thead><tr>{COLUMNS.map((c) => <th key={c.key} scope="col" className={c.kind}>{c.label}</th>)}<th aria-label="Row actions" /></tr></thead>
              <tbody>
                {rows.map((r, ri) => {
                  const exp = expectedForRow(r);
                  const reveal = lesson.finished || ri > 1;
                  return (
                    <tr key={r.id}>
                      {COLUMNS.map((c) => {
                        const isT = target === `${ri}-${c.key}`;
                        const derived = c.key === 'revenue' || c.key === 'totalCost' || c.key === 'profit';
                        let mark = '';
                        if (derived && reveal && exp && r[c.key].trim()) mark = sameAmount(parseAmount(r[c.key]), exp[c.key as 'revenue']) ? 'ok' : 'bad';
                        return (
                          <td key={c.key} className={`${c.kind} ${isT ? 'target' : ''} ${mark}`}>
                            <input data-cell={`${ri}-${c.key}`} aria-label={`${c.label}, row ${ri + 1}`}
                              inputMode={c.kind === 'text' ? 'text' : 'decimal'} value={r[c.key]}
                              placeholder={derived && reveal && exp ? formatNaira(exp[c.key as 'revenue']) : ''}
                              onChange={(e) => setCell(ri, c.key, e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter' && isT) submit(); }} />
                            {mark === 'bad' && <span className="cellnote">should be {formatNaira(exp![c.key as 'revenue'])}</span>}
                          </td>
                        );
                      })}
                      <td>{ri > 1 && <button className="x" aria-label={`Remove row ${ri + 1}`} onClick={() => removeRow(ri)}>×</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>{lesson.finished
                ? <tr><th scope="row">Totals</th><td /><td /><td /><td className="money">{formatNaira(tot.revenue)}</td><td className="money">{formatNaira(tot.totalCost)}</td><td className="money">{formatNaira(tot.profit)}</td><td /></tr>
                : <tr><th scope="row">Totals</th><td colSpan={7} className="muted-cell">Shown after the lesson, so they don't give away the answers.</td></tr>}</tfoot>
            </table>
          </div>
          <section className="convo" aria-label="Conversation">
            <h3>Conversation</h3>
            <div className="log" role="log">
              {lesson.log.map((m, i) => <p key={i} className={`msg ${m.from} ${m.kind ?? ''}`}><b>{m.from === 'tutor' ? 'Sabi' : 'You'}:</b> {m.text}</p>)}
              <div ref={logEnd} />
            </div>
          </section>
          <details className="settings">
            <summary>Voice settings</summary>
            <label>Voice:{' '}
              <select value={mode} onChange={(e) => { cancelSpeech(); setMode(e.target.value as VoiceMode); }}>
                <option value="azure" disabled={!server?.azure}>Azure en-NG neural voice {server?.azure ? '(live)' : '(needs server key)'}</option>
                <option value="browser">Browser voice (generic)</option>
                <option value="captions">Captions only</option>
              </select>
            </label>
            <label>Speed: <input type="range" min={0.6} max={1.2} step={0.05} value={rate} onChange={(e) => setRate(Number(e.target.value))} /> {rate.toFixed(2)}×</label>
            <button onClick={restart}>Restart lesson</button>
          </details>
        </section>
      </main>
    </div>
  );
}
