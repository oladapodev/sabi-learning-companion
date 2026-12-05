/** The live tutoring session: lesson state machine + streamed beats (caption → voice → drawing),
 *  barge-in, learner board actions, AI questions, and recording for replay. */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { BoardObject, Rect } from '../board/types';
import { layoutOps, type Op } from '../board/layout';
import type { CursorState } from '../board/Board';
import { LESSON, initialLesson, lessonReducer, type LessonState, type Step } from '../lib/lesson';
import { emptyRow, type Row, type ColumnKey } from '../lib/ledger';
import type { Stroke } from '../lib/board';
import { askTutor } from '../lib/ai';
import { MARKET, TOMATO_SCENE, toScene, cellRect } from '../board/world';
import { initialObjects, STEP_DRAWING, quizOps, hintOps, targetRect, stepNumber } from './script';
import { Voice, type VoiceConfig } from './voice';
import { Recorder, saveSession, type Session, type RecEvent } from './recorder';
import { setMetricsStore } from './metricsStore';

export type Status = 'ready' | 'listening' | 'thinking' | 'speaking' | 'yourTurn' | 'offline';
export interface Beat { say: string; ops: Op[]; fixed?: BoardObject[]; transient?: boolean; focus?: string; replay?: boolean }
export interface Toast { id: number; text: string; tone?: 'info' | 'error' | 'success' }
export interface Metrics { captionMs?: number; firstAudioMs?: number; provider?: string; voice?: string; fallback?: string; aiProvider?: string; aiFirstMs?: number }

const STORE = 'sabi.session.v3';
const sentences = (t: string) => (t.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [t]).map((s) => s.trim()).filter(Boolean);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const freshRows = (): Row[] => [emptyRow('r0'), emptyRow('r1')];

interface Saved { lesson: LessonState; rows: Row[]; objects: BoardObject[]; sessionId: string; createdAt: number; events?: RecEvent[] }
function loadSaved(): Saved | null {
  try { const s = localStorage.getItem(STORE); return s ? JSON.parse(s) : null; } catch { return null; }
}
export const hasSavedLesson = () => { const s = loadSaved(); return !!s && s.lesson.log.length > 1 ? { step: s.lesson.index, finished: s.lesson.finished } : null; };
export const clearSavedLesson = () => localStorage.removeItem(STORE);

export interface SessionOpts { voice: VoiceConfig; aiAvailable: boolean; online: boolean; resume: boolean }

export function useSession(opts: SessionOpts) {
  const saved = useMemo(() => (opts.resume ? loadSaved() : null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [lesson, dispatch] = useReducer(lessonReducer, saved?.lesson ?? initialLesson);
  const [rows, setRows] = useState<Row[]>(saved?.rows ?? freshRows());
  const [objects, setObjects] = useState<BoardObject[]>(() => (saved?.objects ?? initialObjects()).map((o) => ({ ...o, drawMs: 0 })));
  const objRef = useRef(objects); objRef.current = objects;
  const [caption, setCaption] = useState('');
  const [beatActive, setBeatActive] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [cursor, setCursor] = useState<CursorState>({ x: 300, y: 80, visible: false });
  const [focus, setFocus] = useState<{ rect: Rect; nonce: number } | null>(null);
  const [metrics, setMetrics] = useState<Metrics>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [started, setStarted] = useState(false);
  const [refs, setRefs] = useState<Record<number, Array<{ id: string; label: string }>>>({});
  const viewRef = useRef<Rect | null>(null);
  const voice = useRef(new Voice(opts.voice));
  const queue = useRef<Beat[]>([]);
  const token = useRef(0);
  const running = useRef(false);
  const spokenUpTo = useRef(saved?.lesson.log.length ?? 0);
  const prevIndex = useRef(saved?.lesson.index ?? 0);
  const aiAbort = useRef<AbortController | null>(null);
  const askAt = useRef(0);
  const sessionId = useRef(saved?.sessionId ?? `s${Date.now().toString(36)}`);
  const createdAt = useRef(saved?.createdAt ?? Date.now());
  const rec = useRef<Recorder | null>(null);
  if (!rec.current) { rec.current = new Recorder(performance.now() - (saved?.events?.at(-1)?.t ?? 0)); rec.current.events = saved?.events ?? []; }

  useEffect(() => () => { token.current++; running.current = false; queue.current = []; aiAbort.current?.abort(); voice.current.stop(); voice.current.flush(); }, []);

  useEffect(() => { setMetricsStore(metrics); }, [metrics]);
  const step: Step = LESSON[lesson.index];
  const tRect = useMemo(() => targetRect(step, objects), [step, objects]);

  useEffect(() => { voice.current.cfg = opts.voice; voice.current.flush(); }, [opts.voice.provider, opts.voice.gender, opts.voice.rate]); // eslint-disable-line react-hooks/exhaustive-deps

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6500 : 4200);
  }, []);

  /* ---------- recording ---------- */
  const record = rec.current;
  useEffect(() => {
    if (record.events.some(e => e.kind === 'obj.add')) return;
    // Initial board snapshot so a replay starts from the same picture.
    for (const o of objRef.current) record.push('obj.add', { ...o, drawMs: 0 }, 0);
    record.push('step', { index: lesson.index, label: stepNumber(lesson.index) + ' · ' + LESSON[lesson.index].id }, 0);
    record.events.sort((a, b) => a.t - b.t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const persist = useCallback(() => {
    const ev = record.events;
    if (ev.length < 3) return;
    const s: Session = { id: sessionId.current, title: 'Record your sales', lessonId: 'sales-book', createdAt: createdAt.current, duration: record.duration(), events: ev, version: 1 };
    const saving = saveSession(s).catch(() => toast('Your replay could not be saved. Check storage space.', 'error'));
    try { const current = JSON.parse(localStorage.getItem(STORE) ?? '{}'); if (current.sessionId === sessionId.current) localStorage.setItem(STORE, JSON.stringify({ ...current, events: ev })); } catch { /* storage may be full */ }
    return saving;
  }, [record]);
  useEffect(() => {
    const iv = setInterval(persist, 4000);
    const hide = () => persist();
    addEventListener('pagehide', hide);
    return () => { clearInterval(iv); removeEventListener('pagehide', hide); persist(); };
  }, [persist]);
  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify({ lesson, rows, objects: objects.map((o) => ({ ...o, drawMs: 0 })), sessionId: sessionId.current, createdAt: createdAt.current, events: record.events }));
  }, [lesson, rows, objects]);

  /* ---------- board mutations (always recorded) ---------- */
  const addObjects = useCallback((add: BoardObject[]) => {
    if (!add.length) return;
    setObjects((os) => [...os.filter((o) => !add.some((a) => a.id === o.id)), ...add]);
    for (const o of add) record.push('obj.add', o);
  }, [record]);
  const removeObjects = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setObjects((os) => os.filter((o) => !ids.includes(o.id)));
    record.push('obj.remove', { ids });
  }, [record]);
  const patchObject = useCallback((id: string, patch: Partial<BoardObject>, rec = true) => {
    setObjects((os) => os.map((o) => (o.id === id ? { ...o, ...patch } : o)));
    if (rec) record.push('obj.patch', { id, patch });
  }, [record]);

  /* ---------- beats ---------- */
  const glide = useCallback((x: number, y: number, ms = 380, drawing = false) => {
    const c = { x, y, visible: true, drawing, glideMs: ms };
    setCursor(c);
    record.push('cursor', { x: Math.round(x), y: Math.round(y), visible: true });
  }, [record]);

  const restCursor = useCallback(() => {
    const r = targetRect(LESSON[lessonRef.current.index], objRef.current);
    if (r) glide(r.x + r.w + 10, r.y + r.h / 2, 500);
  }, [glide]);
  const lessonRef = useRef(lesson); lessonRef.current = lesson;

  const runBeat = useCallback(async (b: Beat, my: number) => {
    const alive = () => token.current === my;
    // Clear the previous explanation before new scenery starts, not after it has drawn underneath it.
    for (const op of b.ops.filter(op => op.op === 'clear')) {
      const res = layoutOps([op], { objects: objRef.current });
      if (res.remove.length) removeObjects(res.remove);
    }
    if (b.say) {
      setCaption(b.say);
      record.push('caption', { text: b.say });
      if (askAt.current) { const ms = Math.round(performance.now() - askAt.current); setMetrics((m) => ({ ...m, captionMs: ms })); askAt.current = 0; (window as any).__sabiCaptionMs = ms; }
    }
    const next = queue.current[0];
    if (next?.say) voice.current.prefetch(next.say);
    const clip = b.say ? voice.current.speak(b.say, {
      onStart: (ms) => { if (clip?.rid) record.push('audio', { rid: clip.rid, text: b.say }); setMetrics((m) => ({ ...m, firstAudioMs: Math.round(ms) })); (window as any).__sabiFirstAudioMs = Math.round(ms); },
      onInfo: (i) => { setMetrics((m) => ({ ...m, provider: i.provider, voice: i.voice, fallback: i.fallbackReason })); if (i.fallbackReason) toast(`${i.fallbackReason.replace(/ElevenLabs/g, 'The main voice').replace(/\s*\(\d+\)$/, '')}. Using the backup Nigerian English voice.`); },
      onError: (m) => toast(m, 'error'),
    }) : null;
    if (clip?.rid) clip.done.then(() => record.push('audio.end', { rid: clip.rid }));

    // Drawing runs alongside the voice.
    const now = () => Date.now();
    if (b.fixed?.length) {
      const base = now();
      const fx = b.fixed.map((o) => ({ ...o, createdAt: base + (o.createdAt ?? 0) }));
      const first = fx[0];
      glide(first.x, first.y + first.h / 2, 320);
      await sleep(300); if (!alive()) return;
      addObjects(fx);
      // the cursor follows the scenery as it appears
      const lastEnd = Math.max(...fx.map((o) => o.createdAt - base + (o.drawMs ?? 0)));
      const last = fx[fx.length - 1];
      glide(last.x + last.w, last.y + last.h / 2, Math.max(300, lastEnd - 200), true);
      await sleep(lastEnd); if (!alive()) return;
      setCursor((c) => ({ ...c, drawing: false }));
    }
    if (b.focus) {
      const r = b.focus === 'current' ? targetRect(LESSON[lessonRef.current.index], objRef.current) : (() => { const g = objRef.current.filter((o) => o.group === b.focus || o.id === b.focus); return g.length ? { x: Math.min(...g.map((o) => o.x)), y: Math.min(...g.map((o) => o.y)), w: Math.max(...g.map((o) => o.x + o.w)) - Math.min(...g.map((o) => o.x)), h: Math.max(...g.map((o) => o.y + o.h)) - Math.min(...g.map((o) => o.y)) } : null; })();
      if (r) { setFocus({ rect: r, nonce: Date.now() }); record.push('focus', { rect: r }); }
    }
    for (const op of b.ops) {
      if (op.op === 'clear') continue;
      if (!alive()) return;
      const res = layoutOps([op], { objects: objRef.current, current: targetRect(LESSON[lessonRef.current.index], objRef.current), view: viewRef.current, transient: b.transient && !['badge', 'quiz', 'check'].includes(op.op), now: now() });
      if (res.remove.length) removeObjects(res.remove);
      if (res.focus) { setFocus({ rect: res.focus, nonce: Date.now() }); record.push('focus', { rect: res.focus }); }
      for (const o of res.add) {
        const start: [number, number] = o.kind === 'arrow' && o.points ? o.points[0] : [o.x, o.y + o.h / 2];
        glide(start[0], start[1], 300);
        await sleep(290); if (!alive()) return;
        const placed = { ...o, createdAt: now() };
        addObjects([placed]);
        const end: [number, number] = o.kind === 'arrow' && o.points ? o.points[1] : [o.x + o.w, o.y + o.h / 2];
        glide(end[0], end[1], o.drawMs ?? 500, true);
        await sleep(o.drawMs ?? 500); if (!alive()) return;
        setCursor((c) => ({ ...c, drawing: false }));
      }
    }
    if (clip) await clip.done;
  }, [addObjects, removeObjects, glide, record, toast]);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const my = token.current;
    setBeatActive(true);
    while (queue.current.length && token.current === my) {
      const b = queue.current.shift()!;
      await runBeat(b, my);
    }
    if (token.current === my) {
      running.current = false;
      setBeatActive(false);
      setCaption('');
      record.push('caption', { text: '' });
      restCursor();
    }
  }, [runBeat, record, restCursor]);

  const enqueue = useCallback((beats: Beat[]) => {
    queue.current.push(...beats);
    if (queue.current[0]?.say) voice.current.prefetch(queue.current[0].say);
    void pump();
  }, [pump]);

  /** Barge-in: silence now, finish strokes, drop pending beats. */
  const bargeIn = useCallback((why = 'interrupt') => {
    const t0 = performance.now();
    token.current++;
    if (aiAbort.current && !aiAbort.current.signal.aborted) dispatch({ type: 'AI_END', via: 'Live answer (interrupted)' });
    aiAbort.current?.abort();
    setAiBusy(false);
    queue.current = [];
    voice.current.stop();
    voice.current.flush();
    running.current = false;
    const now = Date.now();
    setObjects((os) => os.map((o) => (o.drawMs && o.createdAt + o.drawMs > now ? { ...o, drawMs: 0 } : o)));
    for (const o of objRef.current) if (o.drawMs && o.createdAt + o.drawMs > now) record.push('obj.patch', { id: o.id, patch: { drawMs: 0 } });
    setCursor((c) => ({ ...c, drawing: false, glideMs: 120 }));
    setBeatActive(false);
    setCaption('');
    record.push('caption', { text: '' });
    (window as any).__sabiBargeIn = { why, ms: performance.now() - t0, at: t0 };
  }, [record]);

  /* ---------- scripted tutor turns → beats ---------- */
  useEffect(() => {
    if (!started) return;
    const fresh = lesson.log.slice(spokenUpTo.current);
    const firstIdx = spokenUpTo.current;
    spokenUpTo.current = lesson.log.length;
    const beats: Beat[] = [];
    const prevStep = LESSON[prevIndex.current];
    const stepChanged = prevIndex.current !== lesson.index;
    fresh.forEach((m, k) => {
      if (m.kind !== 'ai') record.push('chat', { id: `m${firstIdx + k}`, from: m.from, text: m.text, kind: m.kind });
      if (m.from !== 'tutor' || m.kind === 'ai') return;
      const ss = sentences(m.text);
      let ops: Op[] = []; let fixed: BoardObject[] | undefined; let focusKey: string | undefined; let transient = false;
      if (m.kind === 'hint') { ops = hintOps(step, lesson.feedback ?? { ok: false, say: m.text }); transient = true; focusKey = 'current'; }
      else if (m.kind === 'ok') {
        const t = prevStep.kind === 'input' ? `book.r${prevStep.row}.${prevStep.col}` : null;
        ops = [{ op: 'clear', what: 'hints' }, ...(t ? [{ op: 'check', target: t } as Op] : [])];
      } else if (m.kind !== 'answer' && m.text === step.say) {
        const d = STEP_DRAWING[step.id] ?? {};
        ops = [{ op: 'clear', what: 'hints' }, ...(d.ops ?? []), ...quizOps(step)];
        fixed = d.fixed?.(0).filter((o) => !objRef.current.some((x) => x.id === o.id));
        focusKey = d.focus;
        transient = true;
        record.push('step', { index: lesson.index, label: `${stepNumber(lesson.index)}` });
      }
      // Badges, quizzes and checks stay; explanatory marks are cleared when the step moves on.
      const n = ss.length;
      ss.forEach((say, i) => {
        const mine = ops.filter((_, j) => Math.min(n - 1, Math.floor((j * n) / Math.max(1, ops.length))) === i);
        beats.push({ say, ops: mine, fixed: i === 0 ? fixed : undefined, focus: i === 0 ? focusKey : undefined, transient });
      });
    });
    if (stepChanged) prevIndex.current = lesson.index;
    if (beats.length) enqueue(beats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.turn, lesson.log.length, started]);

  // Record sales-book edits on the table object (debounced) so replays show the numbers.
  useEffect(() => {
    const id = setTimeout(() => { const plain = rows.map((r) => ({ ...r })); patchObject('book', { rows: plain }, true); }, 250);
    return () => clearTimeout(id);
  }, [rows, patchObject]);

  /* ---------- learner actions ---------- */
  const start = useCallback(() => {
    setStarted(true);
    if (saved && lesson.log.length > 1) {
      // Resume: say the current instruction again (no redraw).
      enqueue(sentences(step.say).map((say, i) => ({ say, ops: [], focus: i === 0 ? (STEP_DRAWING[step.id]?.focus ?? 'current') : undefined })));
    }
  }, [saved, lesson.log.length, step, enqueue]);

  const choose = useCallback((id: string, label: string) => { bargeIn('choice'); dispatch({ type: 'CHOOSE', id, label }); }, [bargeIn]);

  const submitCell = useCallback((row: number, col: ColumnKey, raw: string) => {
    if (step.kind === 'input' && step.row === row && step.col === col) { bargeIn('answer'); dispatch({ type: 'SUBMIT', raw }); }
  }, [step, bargeIn]);

  const pickQuiz = useCallback((quizId: string, option: string) => {
    if (step.kind !== 'quiz' || quizId !== `quiz-${step.id}`) return;
    bargeIn('quiz');
    const correct = option === step.answer;
    patchObject(quizId, correct ? { picked: option, correct: step.answer } : { picked: option, correct: step.answer });
    record.push('quiz', { quizId, option, correct: step.answer });
    if (!correct) setTimeout(() => patchObject(quizId, { picked: undefined, correct: undefined }), 1800);
    dispatch({ type: 'QUIZ', option, label: step.options.find((o) => o.id === option)?.label });
  }, [step, bargeIn, patchObject, record]);

  const learnerAdd = useCallback((o: BoardObject) => {
    addObjects([o]);
    if (o.kind === 'freehand' && o.points && step.kind === 'board') {
      const sc = step.id === 'p-tag' ? TOMATO_SCENE : MARKET;
      const stroke: Stroke = { id: o.id, tool: 'pen', color: '#000', width: 3, by: 'learner', points: o.points.map((p) => toScene(sc, p)) };
      bargeIn('draw');
      dispatch({ type: 'DRAW', stroke });
    }
  }, [addObjects, step, bargeIn]);

  const ask = useCallback((text: string, board?: BoardObject | null) => {
    const q = text.trim(); if (!q) return;
    bargeIn('question');
    if (!opts.aiAvailable) { dispatch({ type: 'ASK', text: q }); return; }
    aiAbort.current?.abort();
    const ac = new AbortController(); aiAbort.current = ac;
    const boardCtx = board ? `${board.kind}${board.text ? `: "${board.text}"` : ''}${board.id.startsWith('yam') ? ' (a yam)' : ''}` : step.kind === 'input' ? `the ${step.col} box in row ${step.row + 1} of the sales book` : '';
    askAt.current = performance.now();
    setAiBusy(true);
    dispatch({ type: 'AI_START', text: board ? `${q} (about: ${board.text ?? board.kind})` : q });
    const t0 = performance.now();
    let gotBeat = false, reply = '';
    void askTutor({ question: q, stepId: step.id, stepSay: step.say, log: lessonRef.current.log.slice(-6).map((m) => ({ from: m.from, text: m.text })), board: boardCtx }, {
      onProvider: (name) => setMetrics((m) => ({ ...m, aiProvider: name })),
      onFirst: () => setMetrics((m) => ({ ...m, aiFirstMs: Math.round(performance.now() - t0) })),
      onBeat: (b) => {
        if (ac.signal.aborted) return;
        if (b.say) { reply += (reply ? ' ' : '') + b.say; dispatch({ type: 'AI_SENTENCE', text: b.say }); }
        gotBeat = true;
        enqueue([{ say: b.say, ops: b.ops, transient: true }]);
      },
      onFallback: () => {},
      onDone: (i) => { if (ac.signal.aborted) return; dispatch({ type: 'AI_END', via: `Live answer · ${i.provider}` }); setAiBusy(false); record.push('chat', { id: `ai-${Date.now()}`, from: 'tutor', text: reply, kind: 'ai' }); },
      onError: (m) => { if (ac.signal.aborted) return; setAiBusy(false); if (!gotBeat) toast(`${m} Here is a quick answer instead.`); dispatch({ type: 'AI_FAIL', text: q, reason: m }); },
    }, ac.signal);
  }, [opts.aiAvailable, bargeIn, step, enqueue, toast, record]);

  const stopAll = useCallback(() => { aiAbort.current?.abort(); if (aiBusy) { dispatch({ type: 'AI_END', via: 'Live answer (stopped)' }); setAiBusy(false); } bargeIn('stop'); }, [aiBusy, bargeIn]);

  const repeat = useCallback(() => {
    bargeIn('repeat');
    const last = [...lessonRef.current.log].reverse().find((m) => m.from === 'tutor' && m.text);
    if (last) enqueue(sentences(last.text).map((say, i) => ({ say, ops: [], focus: i === 0 ? 'current' : undefined, replay: true })));
  }, [bargeIn, enqueue]);

  const restart = useCallback(() => {
    bargeIn('restart');
    dispatch({ type: 'RESTART' });
    spokenUpTo.current = 0; prevIndex.current = 0;
    const init = initialObjects();
    setObjects(init); setRows(freshRows()); setRefs({});
    record.push('obj.remove', { ids: objRef.current.map((o) => o.id) });
    for (const o of init) record.push('obj.add', o);
    setStarted(true);
  }, [bargeIn, record]);

  // Chat reference chips: link each step message to the board object it talks about.
  useEffect(() => {
    const i = lesson.log.length - 1;
    const m = lesson.log[i];
    if (!m || m.from !== 'tutor' || refs[i]) return;
    const chips: Array<{ id: string; label: string }> = [];
    if (step.kind === 'input' && m.text === step.say) chips.push({ id: `cell:${step.row}:${step.col}`, label: `Sales book · ${step.col === 'unitCost' ? 'Unit cost' : step.col === 'unitPrice' ? 'Selling price' : step.col === 'totalCost' ? 'Total cost' : step.col === 'profit' ? 'Gross profit' : step.col[0].toUpperCase() + step.col.slice(1)}` });
    if (step.kind === 'board' && m.text === step.say) chips.push({ id: step.id === 'p-tag' ? 'tomatoes' : 'market', label: step.id === 'p-tag' ? "Emeka's tomatoes" : "Mama Ngozi's yams" });
    if (step.kind === 'quiz' && m.text === step.say) chips.push({ id: `quiz-${step.id}`, label: 'Quiz on the board' });
    if (chips.length) setRefs((r) => ({ ...r, [i]: chips }));
  }, [lesson.log, step, refs]);

  const focusRef = useCallback((id: string) => {
    let r: Rect | null = null;
    if (id.startsWith('cell:')) { const [, row, col] = id.split(':'); r = cellRect(Number(row), col as ColumnKey); }
    else { const g = objRef.current.filter((o) => o.id === id || o.group === id); if (g.length) r = { x: Math.min(...g.map((o) => o.x)), y: Math.min(...g.map((o) => o.y)), w: Math.max(...g.map((o) => o.x + o.w)) - Math.min(...g.map((o) => o.x)), h: Math.max(...g.map((o) => o.y + o.h)) - Math.min(...g.map((o) => o.y)) }; }
    if (r) setFocus({ rect: { ...r, w: Math.max(r.w, 600), h: Math.max(r.h, 300) }, nonce: Date.now() });
  }, []);

  const awaiting = !lesson.finished;
  const status: Status = listening ? 'listening' : aiBusy && !beatActive ? 'thinking' : beatActive ? 'speaking' : awaiting && started ? 'yourTurn' : !opts.online ? 'offline' : 'ready';
  useEffect(() => { record.push('status', { status }); }, [status, record]);

  return {
    lesson, step, rows, setRows, objects, setObjects, caption, status, cursor, focus, metrics, toasts, started, refs, targetRect: tRect,
    start, choose, submitCell, pickQuiz, learnerAdd, ask, stopAll, repeat, restart, bargeIn, focusRef, toast,
    setListening, listening, aiBusy,
    patchObject, removeObjects,
    onStrokeProgress: (id: string, pts: Array<[number, number]>) => record.stroke(id, pts),
    setView: (v: Rect, camera?: import('../board/types').Camera) => { viewRef.current = v; if (camera) record.push('camera', camera); },
    recorder: record, persist, sessionId: sessionId.current,
    stepLabel: stepNumber(lesson.index), progress: (lesson.index + (lesson.finished ? 1 : 0)) / LESSON.length,
  };
}
export type SessionApi = ReturnType<typeof useSession>;
