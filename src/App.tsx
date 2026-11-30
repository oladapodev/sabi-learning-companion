import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { COLUMNS, ColumnKey, Row, emptyRow, expectedForRow, totals } from './lib/ledger';
import { LESSON, LessonState, initialLesson, lessonReducer, TOMATO, Mark } from './lib/lesson';
import { formatNaira, parseAmount, sameAmount } from './lib/money';
import { toCSV } from './lib/csv';
import type { Stroke } from './lib/board';
import { Speaker, SpeakHandle, VoiceMode, azureSpeaker, elevenSpeaker, elevenNgSpeaker, primarySpeaker, TtsInfo, yarnSpeaker, browserSpeaker, captionsSpeaker, interpretTranscript, recognitionAvailable, startRecognition } from './lib/speech';
import { Scene } from './Scenes';
import { Board } from './Board';
import { askTutor, AiAction } from './lib/ai';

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
  const [server, setServer] = useState<{ primary?: { provider: string; model: string; female: { name: string; accent: string }; male: { name: string; accent: string } } | null; azure: boolean; voice: string; ai?: Array<{ name: string; model: string }>; eleven?: Array<{ key: 'female' | 'male'; name: string; accent: string }> } | null>(null);
  const [useAi, setUseAi] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiInfo, setAiInfo] = useState<string | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const aiQueue = useRef<string[]>([]);
  const aiSpeaking = useRef(false);
  const [mode, setMode] = useState<VoiceMode>('browser');
  type LangRow = { code: string; label: string; native: string; text: string; textNote: string | null; genders: Record<'female' | 'male' | 'unstated', { available: boolean; reason: string | null; voices: Array<{ provider: string; id: string; name: string; description?: string }> }> };
  const [preparing, setPreparing] = useState(false);
  const [ttsInfo, setTtsInfo] = useState<TtsInfo | null>(null);
  const aiMuted = useRef(false); // barge-in: text keeps streaming, voice stays quiet until the next question
  const [langs, setLangs] = useState<LangRow[] | null>(null);
  const [cands, setCands] = useState<{ female: string; male: string } | null>(null);
  const [lang, setLang] = useState('en-NG');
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
  const keepNotice = useRef(false);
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
    fetch('/api/status').then((r) => r.json()).then((s) => { setServer(s); if (s.primary) setMode('primary-female'); else if (s.azure) setMode('azure'); })
      .catch(() => setServer({ azure: false, voice: '' }));
    fetch('/api/warm').catch(() => {});
    fetch('/api/languages').then((r) => r.json()).then((j) => { setLangs(j.languages); if (j.yarn === 'configured' && j.candidates) setCands(j.candidates); setMode((m) => (m.startsWith('primary-') ? m : j.realtime?.length ? `eleven-${j.realtime[0]}` : j.yarn === 'configured' && j.candidates ? `yarn:${j.candidates.female}` : m)); }).catch(() => setLangs(null));
    if (typeof speechSynthesis === 'undefined') setMode('captions');
  }, []);
  useEffect(() => { logEnd.current?.scrollIntoView?.({ block: 'nearest' }); }, [lesson.log.length]);

  const speaker: Speaker = useMemo(() => {
    if (mode.startsWith('primary-') && server?.primary) { const g = mode === 'primary-male' ? 'male' : 'female'; const v = server.primary[g]; return primarySpeaker(g, `ElevenLabs ${v.name} (${v.accent})`, (i) => { setTtsInfo(i); if (i.fallbackReason) { keepNotice.current = true; setNotice(`${i.fallbackReason}. Using the Azure Nigerian English voice for this line.`); } }); }
    if (mode === 'azure' && server?.azure) return azureSpeaker(server.voice);
    if (mode.startsWith('azure:') && server?.azure) { const id = mode.slice(6); return azureSpeaker(id, { mode, endpoint: `/api/tts-stream?voice=${encodeURIComponent(id)}&` }); }
    if (mode.startsWith('yarn:')) { const id = mode.slice(5); const row = langs?.find((l) => l.code === lang); const v = row && [...row.genders.female.voices, ...row.genders.male.voices, ...row.genders.unstated.voices].find((x) => x.id === id); if (row && v) return yarnSpeaker(id, v.name, lang, row.label); }
    if (mode.startsWith('eleven-ng-')) { const v = langs?.find((l) => l.code === 'en-NG') && [...(langs!.find((l) => l.code === 'en-NG')!.genders.female.voices), ...(langs!.find((l) => l.code === 'en-NG')!.genders.male.voices)].find((x) => x.provider === 'elevenlabs' && `eleven-${x.id}` === mode); if (v && lang === 'en-NG') return elevenNgSpeaker(v.id, v.name); }
    const ev = server?.eleven?.find((v) => mode === `eleven-${v.key}`);
    if (ev) return elevenSpeaker(ev.key, ev.name, ev.accent);
    if (mode === 'browser') return browserSpeaker() ?? captionsSpeaker();
    return captionsSpeaker();
  }, [mode, server, langs, lang]);

  // Azure speaks Nigerian English only, so it is a fallback only when the chosen language is English.
  const fallbackFor = (m: string): VoiceMode => (m.startsWith('primary-') ? 'captions' : (m.startsWith('eleven') || m.startsWith('yarn:')) && server?.azure && lang === 'en-NG' ? 'azure' : 'captions');
  const cancelSpeech = useCallback(() => { handle.current?.cancel(); handle.current = null; setSpeaking(false); }, []);

  // Speak whatever the tutor said since the last narration. The lesson never advances on its own:
  // after speaking, Sabi waits for the learner to choose, type, draw or ask.
  useEffect(() => {
    if (!started) return;
    const fresh = lesson.log.slice(spokenUpTo.current).filter((m) => m.from === 'tutor' && m.kind !== 'ai').map((m) => m.text);
    spokenUpTo.current = lesson.log.length;
    const text = fresh.length ? fresh.join(' ') : lastTutor.text;
    cancelSpeech();
    setHalted(false); setProgress(0);
    if (keepNotice.current) keepNotice.current = false; else setNotice(null);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Short delay so changing language and voice together starts one paid request, not two.
    let h: SpeakHandle = { cancel: () => clearTimeout(timer), done: Promise.resolve(false) } as SpeakHandle;
    const timer = setTimeout(() => { h = speakNow(); handle.current = h; h.done.then(() => { if (handle.current === h) { setPreparing(false); setSpeaking(false); setProgress(1); } }); }, speaker.mode.startsWith('yarn:') ? 350 : 0);
    setPreparing(speaker.mode !== 'captions');
    const speakNow = () => speaker.speak(text, {
      rate,
      onStart: (ms) => { setPreparing(false); setSpeaking(true); if (speaker.mode !== 'captions') setLatency(Math.round(ms)); },
      onProgress: (p) => setProgress(reduce ? 1 : p),
      onError: (m) => { setPreparing(false); setProgress(1); const next = fallbackFor(speaker.mode); keepNotice.current = true; setNotice(`${m} Switched to ${next === 'azure' ? 'the Azure voice (Nigerian English)' : lang === 'en-NG' ? 'captions' : 'captions, so nothing is read out in a different language'}.`); if (speaker.mode !== 'captions') setMode(next); },
    });
    handle.current = h;
    return () => { clearTimeout(timer); h.cancel(); };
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

  const animRaf = useRef(0);
  const [sceneReplay, setSceneReplay] = useState(0);
  /** Replay the picture without speaking (used by AI actions so the AI voice is not interrupted). */
  const animateScene = () => {
    cancelAnimationFrame(animRaf.current);
    setSceneReplay((n) => n + 1); setHalted(false);
    const t0 = performance.now();
    const tick = () => { const p = Math.min(1, (performance.now() - t0) / 3000); setProgress(p); if (p < 1) animRaf.current = requestAnimationFrame(tick); };
    animRaf.current = requestAnimationFrame(tick);
  };
  const stopAi = () => { aiAbort.current?.abort(); aiAbort.current = null; aiQueue.current = []; aiSpeaking.current = false; if (aiBusy) { dispatch({ type: 'AI_END', via: 'AI (stopped)' }); setAiBusy(false); } };
  const stop = () => { stopAi(); cancelSpeech(); setPreparing(false); setHalted(true); };

  // Speak AI sentences one after another as they stream in.
  const pumpVoice = () => {
    if (aiSpeaking.current) return;
    const next = aiQueue.current.shift();
    if (!next) return;
    aiSpeaking.current = true;
    // Live replies: YarnGPT is too slow for English dialogue, so Azure en-NG streams it (matching gender).
    const male = speaker.mode === `yarn:${cands?.male}`;
    const rt = langs?.find((l) => l.code === 'en-NG')?.genders[male ? 'male' : 'female'].voices.find((x) => x.provider === 'elevenlabs');
    const live = speaker.mode.startsWith('yarn:') && lang === 'en-NG' && rt ? elevenNgSpeaker(rt.id, rt.name)
      : speaker.mode.startsWith('yarn:') && lang === 'en-NG' && server?.azure
      ? azureSpeaker(speaker.mode === `yarn:${cands?.male}` ? 'en-NG-AbeoNeural' : 'en-NG-EzinneNeural', { mode: 'azure', endpoint: `/api/tts-stream?voice=${speaker.mode === `yarn:${cands?.male}` ? 'en-NG-AbeoNeural' : 'en-NG-EzinneNeural'}&` })
      : speaker;
    if (live.mode !== 'captions') setPreparing(true);
    const h = live.speak(next, {
      rate,
      onStart: (ms) => { setPreparing(false); setSpeaking(true); if (live.mode !== 'captions') setLatency(Math.round(ms)); },
      onError: (m) => { setPreparing(false); const next = fallbackFor(speaker.mode); if (next === 'azure') { keepNotice.current = true; setNotice(`${m} Switched to the Azure voice (Nigerian English).`); setMode('azure'); } else setNotice(m); },
    });
    handle.current = h;
    h.done.then(() => { aiSpeaking.current = false; if (handle.current === h) setSpeaking(false); pumpVoice(); });
  };
  const runAiAction = (a: AiAction) => {
    if (a === 'show_me' || a === 'repeat_step') animateScene();
    if (a === 'highlight_target') focusTarget();
  };
  const aiAvailable = !!server?.ai?.length;
  const askAi = (text: string) => {
    stopAi(); cancelSpeech();
    const ctrl = new AbortController(); aiAbort.current = ctrl;
    dispatch({ type: 'AI_START', text }); setAiBusy(true); setNotice(null);
    let provider = '';
    let pendingAction: AiAction = 'none';
    askTutor({ question: text, stepId: step.id, stepSay: step.say, log: lesson.log.slice(-6).map((m) => ({ from: m.from, text: m.text })) }, {
      onProvider: (n, m) => { provider = `${n} ${m}`; setAiInfo(`AI: ${n} · ${m}`); },
      onFirst: (ms) => setAiInfo((i) => `${i ?? 'AI'} · first text ${ms} ms`),
      onSentence: (t) => { if (ctrl.signal.aborted) return; dispatch({ type: 'AI_SENTENCE', text: t }); if (!aiMuted.current) { aiQueue.current.push(t); pumpVoice(); } },
      onFallback: (from, reason) => setNotice(`${from} failed (${reason}). Trying the backup AI.`),
      onDone: (d) => { if (ctrl.signal.aborted) return; dispatch({ type: 'AI_END', via: `AI · ${d.provider}` }); setAiBusy(false); pendingAction = d.action; runAiAction(pendingAction); void provider; },
      onError: (m) => { if (ctrl.signal.aborted) return; setNotice(`${m} Showing a scripted answer instead.`); dispatch({ type: 'AI_FAIL', text, reason: m }); setAiBusy(false); },
    }, ctrl.signal);
  };
  const repeat = () => { spokenUpTo.current = lesson.log.length; setReplay((n) => n + 1); };
  const slower = () => { setRate(0.75); repeat(); };
  const showMe = () => repeat();
  const submit = () => { if (step.kind === 'input') dispatch({ type: 'SUBMIT', raw: rows[step.row][step.col] }); };
  const ask = (text: string) => { if (!text.trim()) return; aiMuted.current = false; setQuestion(''); if (useAi && aiAvailable) askAi(text); else dispatch({ type: 'ASK', text }); };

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
    aiMuted.current = true; aiQueue.current = []; aiSpeaking.current = false; cancelSpeech(); setPreparing(false); setHeard(''); setListening(true); setNotice(null);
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

  const sample = useRef<HTMLAudioElement | null>(null);
  const hearVoice = () => {
    stopAi(); cancelSpeech();
    if (server?.azure) {
      const h = azureSpeaker(server.voice).speak('Hello! My name is Sabi. I will help you keep your sales book, step by step.', { rate: 1, onError: (m) => setNotice(m), onStart: (ms) => setLatency(Math.round(ms)) });
      handle.current = h; setSpeaking(true); h.done.then(() => setSpeaking(false));
    } else {
      sample.current ??= new Audio('/voice-sample.mp3');
      sample.current.currentTime = 0;
      sample.current.play().catch(() => setNotice('Could not play the recorded voice sample.'));
      setNotice('Playing a recorded Azure en-NG sample (not live).');
    }
  };
  const tot = totals(rows);
  const target = step.kind === 'input' && !lesson.finished ? `${step.row}-${step.col}` : null;

  return (
    <div className="app" onPointerDownCapture={(e) => { const t = e.target as HTMLElement; if ((speaking || preparing) && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) { aiMuted.current = true; aiQueue.current = []; aiSpeaking.current = false; cancelSpeech(); setPreparing(false); } }} onKeyDownCapture={(e) => { if (speaking || preparing) { const t = e.target as HTMLElement; if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') { aiMuted.current = true; aiQueue.current = []; aiSpeaking.current = false; cancelSpeech(); setPreparing(false); } } }}>
      <header className="top">
        <div className="brand"><span className="logo" aria-hidden>●</span> Sabi <small>everyday skills</small></div>
        <div className="status" role="status">
          <span className="pill demo" title="Lesson steps, checks and hints come from a fixed script.">Lesson steps: scripted</span>
          <span className={`pill ${useAi && aiAvailable ? 'ai' : ''}`} title="Answers to your own questions">{useAi && aiAvailable ? `Your questions: live AI (${server!.ai![0].name}${server!.ai![1] ? `, backup ${server!.ai![1].name}` : ''})` : 'Your questions: scripted answers (AI off)'}</span>
          <button className="listen" onClick={hearVoice} title={server?.azure ? 'Plays a live sentence from the Azure en-NG voice' : 'Plays a recorded Azure en-NG sample'}>🔊 Hear Sabi's Nigerian voice</button>
          {server?.primary && <span className="gender-toggle" role="group" aria-label="Voice gender">
            {(['female', 'male'] as const).map((g) => <button key={g} aria-pressed={mode === `primary-${g}`} className={mode === `primary-${g}` ? 'on' : ''} onClick={() => { cancelSpeech(); setTtsInfo(null); setMode(`primary-${g}`); }}>{g === 'female' ? '♀ Female' : '♂ Male'}</button>)}
          </span>}
          <span className={`pill ${speaker.mode}`}>{speaker.mode.startsWith('primary-') && ttsInfo?.provider === 'azure' ? `Azure ${ttsInfo.voice} (fallback)` : speaker.label}</span>
          {preparing && !speaking && <span className="pill preparing" aria-live="polite">🔊 Voice coming soon… you can keep going</span>}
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
            <Scene key={`${scene}-${lesson.turn}-${replay}-${sceneReplay}`} id={scene} progress={started ? progress : 0.02} halted={halted} title={lastTutor.text} />
            <Marks marks={marks} />
          </Board>

          {!started ? (
            <div className="start">
              <p className="caption">Teach me how to record my sales.</p>
              <button className="big primary" onClick={() => { fetch('/api/warm?tts=1').catch(() => {}); setStarted(true); setReplay((n) => n + 1); }}>▶ Start lesson</button>
            </div>
          ) : (<>
            <p className={`caption ${showingHint ? 'wrong' : ''} ${fb?.ok ? 'right' : ''}`} aria-live="polite" data-testid="tutor-says">{lastTutor.text}</p>
            <div className="controls" role="toolbar" aria-label="Voice controls">
              <button onClick={repeat} title="Say it again">↻ Repeat</button>
              <button onClick={slower} aria-pressed={rate < 1}>🐢 Slower</button>
              <button onClick={showMe}>👁 Show me</button>
              {(speaking || aiBusy) && <button onClick={stop} className="danger">■ Stop</button>}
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
            {aiBusy && <p className="thinking" role="status">Sabi is thinking{aiInfo ? ` (${aiInfo})` : ''}…</p>}
            <form className="ask" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
              <input aria-label="Ask Sabi a question" placeholder={useAi && aiAvailable ? 'Ask Sabi anything about this lesson' : 'Ask a question, e.g. what is profit?'} value={question} onChange={(e) => setQuestion(e.target.value)} />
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
              {lesson.log.map((m, i) => <p key={i} className={`msg ${m.from} ${m.kind ?? ''}`}><b>{m.from === 'tutor' ? 'Sabi' : 'You'}:</b> {m.text || (m.pending ? '…' : '')}{m.kind === 'ai' && <small className="via">{m.pending ? 'AI is answering' : m.via}</small>}{m.kind === 'answer' && <small className="via">scripted answer</small>}</p>)}
              <div ref={logEnd} />
            </div>
          </section>
          <details className="settings">
            <summary>Voice settings</summary>
            <label>Language:{' '}
              <select value={lang} onChange={(e) => { cancelSpeech(); const l = e.target.value; setLang(l); if (l !== 'en-NG' && !mode.startsWith('yarn:')) setMode(cands ? `yarn:${cands.female}` : 'captions'); }} aria-label="Lesson language">
                {(langs ?? []).length === 0 && <option value="en-NG">English (Nigerian accent)</option>}
                {(langs ?? []).map((l) => {
                  const usable = l.text !== 'not-written' && (l.genders.female.available || l.genders.male.available || l.genders.unstated.available);
                  return <option key={l.code} value={l.code} disabled={!usable}>{l.label}{l.code !== 'en-NG' ? ` (${l.native})` : ''}{!usable ? ' (coming soon)' : l.text === 'machine' ? ' (experimental translation)' : ''}</option>;
                })}
              </select>
            </label>
            <label>Voice:{' '}
              <select value={mode} onChange={(e) => { cancelSpeech(); setMode(e.target.value as VoiceMode); }} aria-label="Voice">
                {(() => {
                  const row = langs?.find((l) => l.code === lang);
                  const out: React.ReactElement[] = [];
                  if (server?.primary && lang === 'en-NG') for (const g of ['female', 'male'] as const) out.push(<option key={`p${g}`} value={`primary-${g}`}>ElevenLabs {server.primary[g].name}, {g}, {server.primary[g].accent} (fast, main voice)</option>);
                  if (row && cands) {
                    const all = [...row.genders.female.voices, ...row.genders.male.voices, ...row.genders.unstated.voices].filter((v) => v.provider === 'yarngpt');
                    for (const [g, id] of [['female', cands.female], ['male', cands.male]] as const) {
                      const v = all.find((x) => x.id === id);
                      out.push(v ? <option key={g} value={`yarn:${v.id}`}>YarnGPT {v.name}, {g} (picked by listening; provider gives no gender){v.description ? `, ${v.description}` : ''}</option>
                        : <option key={g} disabled value={`none-${g}`}>{g} voice: unavailable</option>);
                    }
                    for (const v of all.filter((x) => x.id !== cands.female && x.id !== cands.male)) out.push(<option key={v.id} value={`yarn:${v.id}`}>YarnGPT {v.name}, gender not stated{v.description ? `, ${v.description}` : ''}</option>);
                  }
                  if (lang === 'en-NG' && row) for (const g of ['female', 'male'] as const) for (const v of row.genders[g].voices.filter((x) => x.provider === 'elevenlabs')) out.unshift(<option key={v.id} value={`eleven-${v.id}`}>ElevenLabs {v.name}, {g}, Nigerian English (realtime)</option>);
                  if (lang === 'en-NG') {
                    out.push(<option key="az" value="azure" disabled={!server?.azure}>Azure Ezinne, female, Nigerian English only {server?.azure ? '' : '(needs server key)'}</option>);
                    if (server?.azure) out.push(<option key="azm" value="azure:en-NG-AbeoNeural">Azure Abeo, male, Nigerian English only</option>);
                    for (const v of server?.eleven ?? []) out.push(<option key={v.key} value={`eleven-${v.key}`}>Audition only: ElevenLabs {v.name} ({v.accent}, not Nigerian)</option>);
                    out.push(<option key="br" value="browser">Browser voice (generic, not Nigerian)</option>);
                  }
                  out.push(<option key="cap" value="captions">Captions only</option>);
                  return out;
                })()}
              </select>
            </label>
            {(() => { const row = langs?.find((l) => l.code === lang); return row?.textNote ? <p className="muted-note warn-note" role="note">{row.textNote}</p> : null; })()}
            <p className="muted-note">Main voice: ElevenLabs English (fast). If it fails or is slow, Sabi uses the Azure Nigerian English voice for that line. Pidgin, Yoruba, Igbo and Hausa are coming soon: they need tested voices and reviewed lesson text. Speech recognition is English only.</p>
            <label>Speed: <input type="range" min={0.6} max={1.2} step={0.05} value={rate} onChange={(e) => setRate(Number(e.target.value))} /> {rate.toFixed(2)}×</label>
            <label><input type="checkbox" checked={useAi} disabled={!aiAvailable} onChange={(e) => setUseAi(e.target.checked)} /> Answer my questions with AI {aiAvailable ? `(${server!.ai!.map((a) => a.name).join(' → ')})` : '(no AI key on server)'}</label>
            <p className="muted-note">AI only answers your questions. It cannot change your book, mark answers, or control your computer. Numbers are always checked by Sabi's own arithmetic, and AI replies that give away an answer are blocked.</p>
            <button onClick={restart}>Restart lesson</button>
          </details>
        </section>
      </main>
    </div>
  );
}
