import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { COLUMNS, ColumnKey, Row, emptyRow, expectedForRow, totals } from './lib/ledger';
import { LESSON, LessonState, initialLesson, lessonReducer, TOMATO } from './lib/lesson';
import { formatNaira, parseAmount, sameAmount } from './lib/money';
import { toCSV } from './lib/csv';
import { Speaker, SpeakHandle, VoiceMode, azureSpeaker, browserSpeaker, captionsSpeaker, interpretTranscript, recognitionAvailable, startRecognition } from './lib/speech';
import { Scene } from './Scenes';

const STORE = 'sabi.v1';
interface Saved { rows: Row[]; lesson: LessonState }
function load(): Saved | null {
  try { const s = localStorage.getItem(STORE); return s ? JSON.parse(s) : null; } catch { return null; }
}
const freshRows = () => [emptyRow('r0'), emptyRow('r1')];

export default function App() {
  const saved = useMemo(load, []);
  const [rows, setRows] = useState<Row[]>(saved?.rows ?? freshRows());
  const [lesson, dispatch] = useReducer(lessonReducer, saved?.lesson ?? initialLesson);
  const [started, setStarted] = useState(Boolean(saved && saved.lesson.index > 0));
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
  const [replay, setReplay] = useState(0);
  const handle = useRef<SpeakHandle | null>(null);
  const stopRec = useRef<(() => void) | null>(null);

  const step = LESSON[lesson.index];
  const fb = lesson.feedback;
  const showingHint = fb && !fb.ok;
  const scene = showingHint && fb.scene ? fb.scene : step.scene;
  const say = showingHint ? fb.say : (fb?.ok ? `${fb.say} ` : '') + step.say;

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ rows, lesson })); }, [rows, lesson]);
  useEffect(() => {
    fetch('/api/status').then((r) => r.json()).then((s) => { setServer(s); if (s.azure) setMode('azure'); })
      .catch(() => setServer({ azure: false, voice: '' }));
    if (typeof speechSynthesis === 'undefined') setMode('captions');
    else speechSynthesis.onvoiceschanged = () => setReplay((n) => n);
  }, []);

  const speaker: Speaker = useMemo(() => {
    if (mode === 'azure' && server?.azure) return azureSpeaker(server.voice);
    if (mode === 'browser') return browserSpeaker() ?? captionsSpeaker();
    return captionsSpeaker();
  }, [mode, server]);

  const cancelSpeech = useCallback(() => { handle.current?.cancel(); handle.current = null; setSpeaking(false); }, []);

  // Narrate whenever the lesson moves, a hint appears, or the learner asks to repeat.
  const attemptKey = `${lesson.index}:${step.kind === 'input' ? lesson.attempts[step.id] ?? 0 : 0}:${replay}`;
  useEffect(() => {
    if (!started) return;
    cancelSpeech();
    setHalted(false); setProgress(0); setNotice(null);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const h = speaker.speak(say, {
      rate,
      onStart: (ms) => { setSpeaking(true); if (speaker.mode !== 'captions') setLatency(Math.round(ms)); },
      onProgress: (p) => setProgress(reduce ? 1 : p),
      onError: (m) => { setNotice(m); setProgress(1); if (speaker.mode !== 'captions') setMode('captions'); },
    });
    handle.current = h;
    h.done.then(() => { if (handle.current === h) { setSpeaking(false); setProgress((p) => (h ? Math.max(p, 1) : p)); } });
    return () => h.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptKey, started, speaker]);

  // Prefill practice row (given facts, never answers).
  useEffect(() => {
    if (step.id === 'practice-intro' || (step.kind === 'input' && step.practice)) {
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
  const repeat = () => { setRate((r) => r); setReplay((n) => n + 1); };
  const slower = () => { setRate(0.75); setReplay((n) => n + 1); };
  const showMe = () => { setReplay((n) => n + 1); };
  const letMeTry = () => { cancelSpeech(); setProgress(1); focusTarget(); };
  const next = () => { dispatch({ type: 'NEXT' }); };
  const submit = () => {
    if (step.kind !== 'input') return;
    dispatch({ type: 'SUBMIT', raw: rows[step.row][step.col] });
  };

  const runCommand = (text: string) => {
    const c = interpretTranscript(text);
    if (!c) return;
    if (c === 'repeat') repeat(); else if (c === 'slower') slower(); else if (c === 'show') showMe();
    else if (c === 'stop') stop(); else if (c === 'try') letMeTry(); else if (c === 'next') { if (step.kind === 'explain') next(); else submit(); }
    else if (step.kind === 'input') {
      const v = c.answer;
      setRows((rs) => rs.map((r, i) => i === step.row ? { ...r, [step.col]: v } : r));
      dispatch({ type: 'SUBMIT', raw: v });
    }
  };

  const pushToTalk = () => {
    if (listening) { stopRec.current?.(); return; }
    cancelSpeech(); setHeard(''); setListening(true); setNotice(null);
    stopRec.current = startRecognition(
      (t, final) => { setHeard(t); if (final) runCommand(t); },
      (m) => setNotice(m),
      () => setListening(false),
    );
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
  const restart = () => { cancelSpeech(); dispatch({ type: 'RESTART' }); setRows(freshRows()); setRate(1); setStarted(true); setReplay((n) => n + 1); };

  const tot = totals(rows);
  const target = step.kind === 'input' && !lesson.finished ? `${step.row}-${step.col}` : null;
  const stepNo = lesson.index + 1;

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><span className="logo" aria-hidden>●</span> Sabi <small>everyday skills</small></div>
        <div className="status" role="status">
          <span className="pill demo" title="The lesson is a curated, scripted flow. No AI model is generating these words.">Scripted lesson · no AI model</span>
          <span className={`pill ${speaker.mode}`}>{speaker.label}</span>
          {latency != null && <span className="pill muted" title="Time from request to first audio, measured in this browser">first audio {latency} ms</span>}
        </div>
      </header>

      <main className="panes">
        <section className="teach" aria-label="Lesson">
          <div className="lesson-head">
            <h1>Record your sales</h1>
            <span className="stepno">Step {stepNo} of {LESSON.length}{step.kind === 'input' && step.practice ? ' · Practice' : ''}</span>
          </div>
          <div className={`stage ${showingHint ? 'hint' : ''}`}>
            {showingHint && <div className="hint-badge">Let's look again</div>}
            <Scene key={`${scene}-${attemptKey}`} id={scene} progress={started ? progress : 0.02} halted={halted} title={say} />
          </div>
          {!started ? (
            <div className="start">
              <p className="caption">Teach me how to record my sales.</p>
              <button className="big primary" onClick={() => { setStarted(true); setReplay((n) => n + 1); }}>▶ Start lesson</button>
            </div>
          ) : (<>
            <p className={`caption ${showingHint ? 'wrong' : ''} ${fb?.ok ? 'right' : ''}`} aria-live="polite">{say}</p>
            <div className="controls" role="toolbar" aria-label="Lesson controls">
              <button onClick={repeat} title="Say it again">↻ Repeat</button>
              <button onClick={slower} aria-pressed={rate < 1}>🐢 Slower</button>
              <button onClick={showMe}>👁 Show me</button>
              {speaking ? <button onClick={stop} className="danger">■ Stop</button> : <button onClick={letMeTry}>✎ Let me try</button>}
              {recognitionAvailable() && <button onClick={pushToTalk} className={listening ? 'listening' : ''} aria-pressed={listening} title="Push to talk. Uses your browser's speech recognition, which may send audio to the browser vendor.">🎤 {listening ? 'Listening… tap to end' : 'Talk'}</button>}
            </div>
            {heard && <p className="heard">You said: “{heard}”</p>}
            <div className="nav">
              <button onClick={() => dispatch({ type: 'BACK' })} disabled={lesson.index === 0}>← Back</button>
              {lesson.finished ? <button className="big primary" onClick={restart}>Start again</button>
                : step.kind === 'explain' ? <button className="big primary" onClick={next}>{step.id === 'done' ? 'Finish' : 'Next →'}</button>
                : <button className="big primary" onClick={submit}>Check my answer</button>}
            </div>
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
                            <input
                              data-cell={`${ri}-${c.key}`}
                              aria-label={`${c.label}, row ${ri + 1}`}
                              inputMode={c.kind === 'text' ? 'text' : 'decimal'}
                              value={r[c.key]}
                              placeholder={derived && reveal && exp ? formatNaira(exp[c.key as 'revenue']) : ''}
                              onChange={(e) => setCell(ri, c.key, e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter' && isT) submit(); }}
                            />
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
          <p className="footnote">Totals are worked out by the app from Quantity, Unit cost and Unit selling price. Gross profit does not include transport, rent or other expenses.</p>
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
