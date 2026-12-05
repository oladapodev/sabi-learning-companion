import { useEffect, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import type { ClassBeat } from '../../shared/diagram.mjs';
import { MAX_BEATS, plainTitle } from '../../shared/diagram.mjs';
import type { FieldId } from '../../shared/fields.mjs';
import { drawingWait, directClassBeat, graphCues, pointerTarget, type ClassCue, type DrawingCue, type PointerMode } from './sceneDirector';
import { validateOps } from '../../shared/ops.mjs';
import { layoutOps, type Op } from '../board/layout';
import { frameWindow, type LayoutMode } from '../board/classLayout';
import { travelMs, type PointerMood } from '../board/pointer';
import { union, type BoardObject, type Rect } from '../board/types';
import { parseNDJSON } from '../lib/ai';
import { Voice, type VoiceConfig } from './voice';
import { Recorder, saveSession, type SavedBeat } from './recorder';
import { acceptBeat, acceptLegacy, applyBeat, chapterObjects, chaptersOf, completeScene, newClassBoard, notesOf, type ChapterEntry, type ClassBoard, type NoteEntry } from './classModel';

type Message = { from: 'tutor' | 'learner'; text: string };
type Pending = { say: string; ops: Op[]; cls?: ClassBeat; savedIndex?: number; drawn?: boolean; cues?: Array<DrawingCue | ClassCue>; cueIndex?: number; sentenceIndex?: number; announced?: boolean; checkKey?: { chapter: number; id: string }; resultSpoken?: boolean; chapter?: number };

import type { Level } from '../lib/levels';
import type { Look, Way } from '../lib/styles';
export type ClassLevel = Level;
export type ClassLook = Look;
export type ClassWay = Way;
export type ExploreMood = PointerMood;
/** The open "your turn" question. `picked` is the option index the learner chose (null when skipped or waiting). */
export interface ExploreCheck { id: string; objectId: string; chapter: number; question: string; options: string[]; answer: number; explain: string; picked: number | null; state: 'waiting' | 'answered' | 'skipped' }
export interface ExploreSource { title: string; url: string; credit?: string }
/** Where the one board Sabi is (world units), what he holds (mode) and how he feels (mood). */
export interface ExplorePointer { x: number; y: number; visible: boolean; mode: PointerMode; mood: ExploreMood }
export type { NoteEntry as ExploreNote, ChapterEntry as ExploreChapter };

const sameObject = (a: BoardObject, b: BoardObject) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && JSON.stringify(a.block) === JSON.stringify(b.block) && a.layer === b.layer;
const safeSourceUrl = (u: unknown) => typeof u === 'string' && /^https:\/\/(en\.wikipedia\.org\/wiki\/|commons\.wikimedia\.org\/wiki\/File:|upload\.wikimedia\.org\/)[^\s<>"]+$/.test(u) ? u : null;
const APPROACHES = ['story', 'howto', 'picture', 'compare', 'cause', 'timeline', 'sum'];

/**
 * Live class engine on the open board. Streams a class from /api/explore and teaches it beat by beat:
 * Sabi travels to where the next thing goes, draws it, then points at it while he speaks.
 *
 * Contract for the class screen:
 * - useExplore(config, { level, look, way, learner }) sends `learner` too, and request(topic, question?, retry?, { outline, note })
 *   sends the agreed outline and the learner's wishes. useExplore(config, { level, look, way }) sends `level` ('easy' | 'normal' | 'deep', default 'normal'), `look`
 *   ('auto' | 'visual' | 'notes') and `way` ('auto' or a teaching way, src/lib/styles.ts) with every request.
 * - planStyle: what the server used for this class { look, way, variety } (from the plan event), or null.
 * - objects, messages, caption, chapter (plain title), chapterIndex (1-based), topic, status, provider, error, paused,
 *   busy, savedAt, focus, cursor, request, pause, resume, stop, retry, persist, onView, add, remove, update, replayId, limit.
 * - chapters: one entry per scene { index, title (plain, no *), rect }; goToChapter(i) moves the camera there.
 * - notes: DERIVED written points, one per point/person detail, stat, sum answer and recap item:
 *   { id, chapter, n, text, ref } where ref is the board object id of the block it is written on.
 * - sources: reference pages and picture credits (title, url, credit?).
 * - pointer: the one board Sabi { x, y, visible, mode: 'point'|'draw'|'write', mood }. He stays visible while a class is on the board.
 * - mood: 'thinking' | 'speaking' | 'drawing' | 'yourTurn' | 'celebrate' | 'oops' | 'idle' (same as pointer.mood).
 * - field, plan (scene titles), approach (the way the teacher chose: story, howto, picture, compare, cause, timeline, sum).
 * - check: the current "your turn" question, or null. answerCheck(optionIndex) answers it; skipCheck() reveals
 *   the answer. Neither calls the model again.
 */
/** Who is learning (from onboarding). Sent with class requests; the server validates every field. */
export interface ClassLearner { name?: string; age?: 'u10' | '10-13' | '14-17' | '18-25' | '26-40' | '40+'; school?: 'primary' | 'jss' | 'sss' | 'uni' | 'done' | 'little'; reads?: 'well' | 'little' | 'listen' }
/** An outline the learner agreed to before the class (from /api/explore/plan) and what they asked to change. */
export interface ClassExtra { outline?: string[]; note?: string }

export function useExplore(config: VoiceConfig, opts: { level?: ClassLevel; look?: ClassLook; way?: ClassWay; learner?: ClassLearner | null } = {}) {
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chapter, setChapter] = useState('');
  const [chapterIndex, setChapterIndex] = useState(0);
  const [caption, setCaption] = useState('');
  const [topic, setTopic] = useState('');
  const [status, setStatus] = useState('Type a topic to start');
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [notes, setNotes] = useState<NoteEntry[]>([]);
  const [chapters, setChapters] = useState<ChapterEntry[]>([]);
  const [sources, setSources] = useState<ExploreSource[]>([]);
  const [pointer, setPointer] = useState<{ x: number; y: number; visible: boolean; mode: PointerMode }>({ x: 0, y: 0, visible: false, mode: 'point' });
  const [mood, setMood] = useState<ExploreMood>('idle');
  const [field, setField] = useState<FieldId | null>(null);
  const [check, setCheck] = useState<ExploreCheck | null>(null);
  const [plan, setPlan] = useState<string[]>([]);
  const [approach, setApproach] = useState<string | null>(null);
  /** Set when /api/explore says there are no classes left (HTTP 402): the server's message and the balance. */
  const [limit, setLimit] = useState<{ message: string; credits: unknown } | null>(null);
  const generated = useRef<SavedBeat[]>([]);
  const [focus, setFocus] = useState<{ rect: Rect; nonce: number } | null>(null);
  const latestConfig = useRef(config); latestConfig.current = config;
  const level = useRef<ClassLevel>(opts.level ?? 'normal'); level.current = opts.level ?? 'normal';
  const style = useRef({ look: opts.look ?? 'auto', way: opts.way ?? 'auto' }); style.current = { look: opts.look ?? 'auto', way: opts.way ?? 'auto' };
  const learner = useRef(opts.learner ?? null); learner.current = opts.learner ?? null;
  const lastExtra = useRef<ClassExtra | undefined>(undefined);
  /** What the server put in the prompt for this class: the look, the way, and the visual kinds it suggested. */
  const [planStyle, setPlanStyle] = useState<{ look: string; way: string; variety: string[] } | null>(null);
  const voice = useRef(new Voice(config));
  const state = useRef({ objects: [] as BoardObject[], log: [] as Message[], topic: '', queue: [] as Pending[], paused: false, running: false, receiving: false, generation: 0, abort: null as AbortController | null, lastQuestion: undefined as string | undefined, failed: false, playbackEpoch: 0 });
  const board = useRef<ClassBoard>(newClassBoard('wide'));
  const sourcesRef = useRef<ExploreSource[]>([]);
  const camera = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const view = useRef<Rect | null>(null);
  /** Screen space the class screen covers with overlays (from Board.onView), so scene windows fill what is left. */
  const insets = useRef<{ pad: number; top: number; bottom: number; left: number; right: number } | null>(null);
  /** Where Sabi is now (or is going), so travel time can be measured. */
  const at = useRef<{ x: number; y: number; visible: boolean } | null>(null);
  const activeAudio = useRef<{ rec: Recorder; rid: string } | null>(null);
  const endAudio = () => { const active = activeAudio.current; if (active) { active.rec.push('audio.end', { rid: active.rid }); activeAudio.current = null; } };
  const recording = useRef({ rec: new Recorder(), id: `explore-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() });
  const persist = async () => {
    const r = recording.current;
    // a class that never produced an explanation (no credits, no connection) is not worth keeping
    if (!state.current.topic || !r.rec.events.length || !state.current.log.some((m) => m.from === 'tutor')) return false;
    try { await saveSession({ id: r.id, title: state.current.topic, lessonId: 'explore', createdAt: r.createdAt, updatedAt: Date.now(), duration: r.rec.now(), events: [...r.rec.events], generatedBeats: [...generated.current], version: 1, field: board.current.field, sources: [...sourcesRef.current], layout: board.current.mode }); setSavedAt(Date.now()); return true; }
    catch { setError('Your lesson played, but its replay could not be saved in this browser.'); return false; }
  };
  const mutate = (next: BoardObject[]) => { state.current.objects = next; setObjects(next); };
  /** Height/width of the usable board area, matching Board's fit() margins. */
  const aspect = () => {
    if (!view.current || !camera.current) return null;
    const sw = view.current.w * camera.current.zoom, sh = view.current.h * camera.current.zoom;
    const i = insets.current ?? { pad: sw < 640 ? 10 : 48, top: 0, bottom: sh < 560 ? 70 : 150, left: 0, right: 0 };
    return (sh - 2 * i.pad - i.top - i.bottom) / Math.max(1, sw - 2 * i.pad - i.left - i.right);
  };
  const layoutMode = (): LayoutMode => {
    // The window decides first: on mount the board may still report its default size.
    if (typeof innerWidth === 'number' && innerWidth < 700) return 'narrow';
    const b = view.current && camera.current ? view.current.w * camera.current.zoom : null;
    return b !== null && b < 560 ? 'narrow' : 'wide';
  };
  /** Re-lay out one scene and patch what moved or changed. New objects are returned, not added. */
  /** Re-lay out one scene and patch what moved or changed. New objects are returned, not added. With `holdGraphs`, a
   * diagram that gains tiles keeps showing its old tiles; the new ones come back as `grows`, to be drawn one by one. */
  const relayout = (index: number, holdGraphs = false) => {
    const s = state.current, rec = recording.current.rec;
    const lay = chapterObjects(board.current, index);
    const prev = new Map(s.objects.map(o => [o.id, o]));
    const grows: Array<{ target: BoardObject; prev: string[] }> = [];
    const keep = (o: BoardObject): BoardObject => {
      const old = prev.get(o.id);
      const og = old?.block?.type === 'node' ? old.block.graph : undefined, ng = o.block?.type === 'node' ? o.block.graph : undefined;
      if (!holdGraphs || !og || !ng) return o;
      if (ng.shown.some(id => !og.shown.includes(id))) grows.push({ target: o, prev: og.shown });
      return { ...o, block: { ...o.block!, graph: { ...ng, shown: og.shown } } as BoardObject['block'] };
    };
    const next = lay.objects.map(keep);
    const changed = next.filter(o => prev.has(o.id) && !sameObject(prev.get(o.id)!, o));
    if (changed.length) {
      const byId = new Map(changed.map(o => [o.id, o]));
      mutate(s.objects.map(o => { const c = byId.get(o.id); return c ? { ...o, x: c.x, y: c.y, w: c.w, h: c.h, block: c.block, layer: c.layer } : o; }));
      changed.forEach(c => rec.push('obj.patch', { id: c.id, patch: { x: c.x, y: c.y, w: c.w, h: c.h, block: c.block, layer: c.layer } }));
    }
    setChapters(chaptersOf(board.current));
    return { rect: lay.rect, added: lay.objects.filter(o => !prev.has(o.id)), grows };
  };
  /** Change an object on the board in place (no fresh draw-in), e.g. a diagram gaining a tile. */
  const patchObject = (o: BoardObject) => {
    const s = state.current;
    mutate(s.objects.map(x => x.id === o.id ? { ...x, block: o.block } : x));
    recording.current.rec.push('obj.patch', { id: o.id, patch: { block: o.block } });
  };
  const reveal = (object: BoardObject) => {
    const s = state.current, rec = recording.current.rec;
    const o = { ...object, createdAt: performance.now() };
    const exists = s.objects.some(x => x.id === o.id);
    mutate([...s.objects.filter(x => x.id !== o.id), o]);
    rec.push(exists ? 'obj.patch' : 'obj.add', exists ? { id: o.id, patch: o } : o);
  };
  /** Send Sabi somewhere. Returns how long he needs to get there (ms); 0 when he appears for the first time. */
  const movePointer = (p: { x: number; y: number; mode: PointerMode }) => {
    const from = at.current;
    const px = from?.visible ? Math.hypot(p.x - from.x, p.y - from.y) * (camera.current?.zoom ?? 1) : 0;
    at.current = { x: p.x, y: p.y, visible: true };
    setPointer({ ...p, visible: true });
    recording.current.rec.push('cursor', { x: p.x, y: p.y, visible: true, mode: p.mode });
    return px > 1 ? travelMs(px) : 0;
  };
  const hidePointer = () => { at.current = null; setPointer(old => ({ ...old, visible: false })); };
  /** Numbers about the class in progress, for one report when it ends (docs/reference/TELEMETRY.md). Never its words. */
  const stats = useRef<{ t0: number; beats: number; checks: number; correct: number; questions: number; done: boolean; open: boolean }>({ t0: 0, beats: 0, checks: 0, correct: 0, questions: 0, done: false, open: false });
  const endClass = (reason?: 'finished' | 'left' | 'error') => {
    const c = stats.current; if (!c.open) return; c.open = false;
    track('class_ended', { beats: c.beats, seconds: Math.round((performance.now() - c.t0) / 1000), checks: c.checks, correct: c.correct, questions: c.questions, reason: reason ?? (state.current.failed ? 'error' : c.done ? 'finished' : 'left'), field: field ?? undefined });
  };
  const cancel = () => {
    const s = state.current;
    s.generation++; s.abort?.abort(); s.abort = null; s.queue = []; s.running = false; s.receiving = false; s.paused = false;
    endAudio(); voice.current.stop(); voice.current.flush(); voice.current.cfg = latestConfig.current; setPaused(false); setBusy(false); setDrawingId(null);
    setMood('idle'); // Sabi stays where he is, resting beside the scene
    // A question left open (stop, new question) shows its answer instead of staying clickable.
    board.current.chapters.forEach(ch => ch.checks.forEach(k => { if (k.state === 'waiting' && s.objects.some(o => o.id === `c${ch.index}-check-${k.id}`)) { k.state = 'skipped'; relayout(ch.index); } }));
    setCheck(c => c && c.state === 'waiting' ? null : c);
  };
  const exportCheck = (chIndex: number, id: string): ExploreCheck | null => {
    const c = board.current.chapters[chIndex]?.checks.find(k => k.id === id);
    return c ? { id: c.id, objectId: `c${chIndex}-check-${c.id}`, chapter: chIndex, question: c.question, options: [...c.options], answer: c.answer, explain: c.explain, picked: c.picked, state: c.state } : null;
  };
  const follow = (o: BoardObject) => {
    if (o.kind !== 'block' || o.chapter === undefined) return;
    const frame = board.current.rects[o.chapter];
    const win = frame && frameWindow(frame, o, board.current.mode, aspect());
    if (win && (board.current.mode === 'narrow' || win.h < frame.h + 80)) { setFocus({ rect: win, nonce: performance.now() }); recording.current.rec.push('focus', { rect: win }); }
  };
  /** Speak text sentence by sentence. With cues: before each thing is drawn Sabi travels to it, then draws it, then points at it. */
  const speakBeat = async (beat: Pending, text: string, interrupted: () => boolean, generation: number, withCues: boolean) => {
    const s = state.current, rec = recording.current.rec;
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [''];
    const start = withCues ? beat.sentenceIndex ?? 0 : 0;
    for (let i = start; i < sentences.length; i++) {
      if (interrupted()) return false;
      setCaption(sentences[i].trim()); rec.push('caption', { text: sentences[i].trim() });
      const endCue = withCues ? Math.ceil(((i + 1) / sentences.length) * (beat.cues?.length ?? 0)) : 0;
      const draw = async () => {
        while (!interrupted() && (beat.cueIndex ?? 0) < endCue) {
          const cue = beat.cues![beat.cueIndex ?? 0];
          const o = cue.object;
          if (o.kind === 'block' && 'pointer' in cue) {
            setMood('drawing');
            const travel = movePointer(cue.pointer);
            follow(o);
            if (travel && !await drawingWait(travel, interrupted)) return;
            if ((cue as ClassCue).patch && s.objects.some(x => x.id === o.id)) patchObject(o); else reveal(o);
          } else {
            const object = { ...o, createdAt: performance.now() };
            const exists = s.objects.some(x => x.id === object.id);
            mutate([...s.objects.filter(x => x.id !== object.id), object]);
            rec.push(exists ? 'obj.patch' : 'obj.add', exists ? { id: object.id, patch: object } : object);
            movePointer({ x: o.x + o.w / 2, y: o.y + o.h / 2, mode: 'draw' });
          }
          setDrawingId(o.id);
          beat.cueIndex = (beat.cueIndex ?? 0) + 1;
          if (!await drawingWait(cue.holdMs, interrupted)) return;
          // once a block (or a diagram tile) is drawn, Sabi points at it while he talks about it
          if ('after' in cue && cue.after) { movePointer(cue.after); setMood('speaking'); }
          else if (o.block?.type === 'node') { movePointer(pointerTarget(o, 'point', board.current.mode === 'narrow')); setMood('speaking'); }
        }
        setDrawingId(null);
        if (!interrupted()) setMood('speaking');
        if (withCues && beat.cls?.focus && beat.chapter !== undefined && (beat.cueIndex ?? 0) >= (beat.cues?.length ?? 0)) {
          const target = s.objects.find(o => o.id === `c${beat.chapter}-n-${beat.cls!.focus}`);
          if (target && at.current) { const t = pointerTarget(target, 'point', board.current.mode === 'narrow'); if (Math.hypot(t.x - at.current.x, t.y - at.current.y) > 2) movePointer(t); }
        }
      };
      if (sentences[i + 1]) voice.current.prefetch(sentences[i + 1]);
      let audioStarted = false;
      let beginDrawing!: () => void;
      const narrationReady = new Promise<void>(resolve => { beginDrawing = resolve; });
      if (voice.current.cfg.provider === 'captions') beginDrawing();
      const clip = voice.current.speak(sentences[i], {
        onStart: () => { beginDrawing(); if (interrupted()) return; audioStarted = true; activeAudio.current = { rec, rid: clip.rid }; rec.push('audio', { rid: clip.rid, text: sentences[i] }); },
        onError: message => { if (generation === s.generation) setError(`${message} You can continue with captions only.`); },
      });
      const audioDone = clip.done.then(completed => {
        beginDrawing();
        if (audioStarted && activeAudio.current?.rid === clip.rid) endAudio();
        return completed;
      });
      const [completed] = await Promise.all([audioDone, narrationReady.then(draw)]);
      if (!completed && !interrupted()) {
        // Keep teaching honestly when sound fails, with enough time to read.
        const previous = voice.current.cfg;
        voice.current.cfg = { ...previous, provider: 'captions' };
        await voice.current.speak(sentences[i]).done;
        if (generation === s.generation) voice.current.cfg = latestConfig.current;
      }
      if (!interrupted() && withCues) beat.sentenceIndex = i + 1;
    }
    return !interrupted();
  };
  const pump = async () => {
    const s = state.current;
    if (s.running || s.paused) return;
    s.running = true;
    const generation = s.generation;
    const playbackEpoch = s.playbackEpoch;
    const interrupted = () => s.paused || generation !== s.generation || playbackEpoch !== s.playbackEpoch;
    while (s.queue.length && !interrupted()) {
      const beat = s.queue[0];
      setStatus(voice.current.cfg.provider === 'captions' ? 'Teaching · captions' : 'Teaching');
      setMood(m => (m === 'celebrate' || m === 'oops') && beat.drawn ? m : 'speaking');
      const rec = recording.current.rec;
      if (!beat.announced) {
        beat.announced = true;
        const message: Message = { from: 'tutor', text: beat.say };
        s.log.push(message); setMessages([...s.log]);
        rec.push('chat', { ...message, id: `spoken-${Date.now()}` });
      }
      if (!beat.drawn) {
        beat.drawn = true;
        if (beat.cls) {
          const cls = beat.cls;
          const applied = applyBeat(board.current, cls);
          const index = applied.chapter.index;
          beat.chapter = index;
          if (cls.field) setField(cls.field);
          const narrow = board.current.mode === 'narrow';
          // the scene before is finished first: the rest of its diagram is drawn
          const finish: ClassCue[] = [];
          if (applied.newChapter && index > 0 && completeScene(board.current, index - 1)) for (const g of relayout(index - 1, true).grows) finish.push(...graphCues(g.target, g.prev, narrow));
          const { rect, added, grows } = relayout(index, true);
          const checkObject = applied.check ? added.find(o => o.id === `c${index}-check-${applied.check!.id}`) : undefined;
          if (applied.check) beat.checkKey = { chapter: index, id: applied.check.id };
          const isGraph = (o: BoardObject) => o.block?.type === 'node' && !!o.block.graph;
          // diagrams first, tile by tile, then everything else in teaching order
          const heading = added.filter(o => o.block?.type === 'heading');
          beat.cues = [...finish, ...directClassBeat(heading, narrow), ...added.filter(isGraph).flatMap(o => graphCues(o, null, narrow)), ...grows.flatMap(g => graphCues(g.target, g.prev, narrow)),
            ...directClassBeat(added.filter(o => o !== checkObject && !isGraph(o) && o.block?.type !== 'heading'), narrow)];
          beat.cueIndex = 0;
          setNotes(notesOf(board.current));
          if (applied.newChapter) {
            setChapter(applied.chapter.title); setChapterIndex(index + 1);
            rec.push('step', { index, label: applied.chapter.title });
          }
          const fresh = added.filter(o => o.block?.type !== 'heading');
          const win = frameWindow(rect, fresh.length ? union(fresh) : null, board.current.mode, aspect());
          setFocus({ rect: win, nonce: performance.now() }); rec.push('focus', { rect: win });
        } else {
          const laid = layoutOps(beat.ops, { objects: s.objects, current: s.objects.filter(o => o.author === 'sabi').at(-1), view: view.current, now: performance.now(), idPrefix: 'explore' });
          mutate([...s.objects.filter(o => !laid.remove.includes(o.id)), ...laid.add]);
          if (laid.remove.length) rec.push('obj.remove', { ids: laid.remove });
          laid.add.forEach(o => rec.push('obj.add', o));
          const teachingObjects = s.objects.filter(o => o.author === 'sabi');
          const r = laid.focus ?? (teachingObjects.length ? union(teachingObjects) : null);
          if (r) { setFocus({ rect: r, nonce: performance.now() }); rec.push('focus', { rect: r }); }
        }
      }
      if (!await speakBeat(beat, beat.say, interrupted, generation, true)) break;
      // "Your turn": Sabi travels to the question, waits for the learner, then says and writes the answer.
      if (beat.checkKey) {
        const { chapter: chIndex, id } = beat.checkKey;
        const model = board.current.chapters[chIndex]?.checks.find(k => k.id === id);
        const objectId = `c${chIndex}-check-${id}`;
        if (model) {
          if (!s.objects.some(o => o.id === objectId)) {
            const lay = chapterObjects(board.current, chIndex);
            const object = lay.objects.find(o => o.id === objectId);
            if (object) {
              setMood('drawing');
              const travel = movePointer(pointerTarget(object, 'draw', board.current.mode === 'narrow'));
              follow(object);
              if (travel && !await drawingWait(travel, interrupted)) break;
              reveal(object);
              if (!await drawingWait(700, interrupted)) break;
              movePointer(pointerTarget(object, 'point', board.current.mode === 'narrow'));
            }
          }
          if (model.state === 'waiting') {
            setCheck(exportCheck(chIndex, id)); setStatus('Your turn'); setCaption(model.question); setMood('yourTurn');
            while (model.state === 'waiting') { if (!await drawingWait(120, interrupted)) break; }
            if (interrupted()) break;
          }
          if (!beat.resultSpoken) {
            const letter = String.fromCharCode(65 + model.answer);
            const verdict = model.state === 'skipped' ? `The answer is ${letter}, ${model.options[model.answer]}.` : model.picked === model.answer ? 'That is right.' : `Not quite. The answer is ${letter}, ${model.options[model.answer]}.`;
            const text = `${verdict} ${model.explain}`.trim();
            if (!s.log.some(m => m.text === text)) { s.log.push({ from: 'tutor', text }); setMessages([...s.log]); rec.push('chat', { from: 'tutor', text, id: `check-${Date.now()}` }); }
            setStatus(voice.current.cfg.provider === 'captions' ? 'Teaching · captions' : 'Teaching');
            if (!await speakBeat(beat, text, interrupted, generation, false)) break;
            beat.resultSpoken = true;
          }
        }
      }
      if (!await drawingWait(550, interrupted)) break;
      s.queue.shift();
    }
    if (generation !== s.generation) return;
    s.running = false;
    if (playbackEpoch !== s.playbackEpoch) { if (!s.paused) void pump(); return; }
    if (!s.paused && !s.queue.length) {
      // the class is over: the last scene's diagram is completed
      if (!s.receiving && board.current.chapters.length && completeScene(board.current, board.current.chapters.length - 1)) relayout(board.current.chapters.length - 1);
      setMood(m => m === 'celebrate' || m === 'oops' ? m : s.receiving ? 'thinking' : 'idle');
      setStatus(s.receiving ? 'Sabi is getting the next part ready…' : s.failed ? 'Lesson interrupted' : 'Explanation complete. You can ask a question.');
      if (!s.receiving) { setBusy(false); void persist(); }
    }
  };
  /** Answer the open check with an option index (0-based). The engine then says and writes why. */
  const answerCheck = (optionIndex: number) => resolveCheck(optionIndex);
  /** Skip the open check: Sabi reveals the answer and explains it. */
  const skipCheck = () => resolveCheck(null);
  const resolveCheck = (optionIndex: number | null) => {
    const open = check && check.state === 'waiting' ? check : null;
    if (!open) return;
    const model = board.current.chapters[open.chapter]?.checks.find(k => k.id === open.id);
    if (!model || model.state !== 'waiting') return;
    if (optionIndex !== null && !(Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < model.options.length)) return;
    model.picked = optionIndex; model.state = optionIndex === null ? 'skipped' : 'answered';
    stats.current.checks++; if (optionIndex === model.answer) stats.current.correct++;
    track('check_answered', { correct: optionIndex === model.answer, skipped: optionIndex === null });
    setMood(optionIndex === null ? 'speaking' : optionIndex === model.answer ? 'celebrate' : 'oops');
    const rec = recording.current.rec;
    const msg: Message = { from: 'learner', text: optionIndex === null ? 'I skipped the question.' : `My answer: ${String.fromCharCode(65 + optionIndex)}, ${model.options[optionIndex]}` };
    state.current.log.push(msg); setMessages([...state.current.log]); rec.push('chat', { ...msg, id: `m${Date.now()}` });
    rec.push('quiz', { quizId: open.objectId, option: optionIndex, correct: model.answer });
    const waiting = state.current.queue.find(q => q.checkKey?.chapter === open.chapter && q.checkKey.id === open.id);
    const saved = waiting?.savedIndex !== undefined ? generated.current[waiting.savedIndex] : undefined;
    if (saved) { saved.picked = optionIndex; saved.skipped = optionIndex === null; }
    relayout(open.chapter);
    setCheck(exportCheck(open.chapter, open.id));
    void persist();
  };
  /** Start a class (or ask a follow-up `question`). `extra.outline` is the plan the learner agreed to, `extra.note` their wishes. */
  const request = async (nextTopic: string, question?: string, retry = false, extra?: ClassExtra) => {
    if (retry && !extra) extra = lastExtra.current;
    lastExtra.current = extra;
    const s = state.current;
    const clean = nextTopic.trim(); if (!clean) return;
    const fresh = clean !== s.topic || (!question && !retry);
    if (fresh) endClass();
    cancel(); void persist();
    if (fresh) {
      stats.current = { t0: performance.now(), beats: 0, checks: 0, correct: 0, questions: 0, done: false, open: true };
      track('class_started', { level: level.current, look: style.current.look, way: style.current.way, planned: !!extra?.outline?.length, changedPlan: !!extra?.note });
    } else if (question && !retry) stats.current.questions++;
    const sent = performance.now(); let providerName = '';
    if (fresh) {
      generated.current = []; setSavedAt(null);
      mutate([]); s.log = []; setMessages([]); setCaption(''); setFocus(null); setChapter(''); setChapterIndex(0);
      board.current = newClassBoard(layoutMode()); sourcesRef.current = [];
      setNotes([]); setChapters([]); setSources([]); setField(null); setCheck(null); setPlan([]); setApproach(null); setPlanStyle(null); hidePointer();
      recording.current = { rec: new Recorder(), id: `explore-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() };
      if (camera.current) recording.current.rec.push('camera', camera.current, 0);
    }
    // A follow-up (or a retry of one) starts a new scene; nothing earlier is redrawn.
    if (question || !fresh) board.current.state.forceNew = board.current.chapters.length > 0;
    s.topic = clean; setTopic(clean); s.lastQuestion = question; s.failed = false;
    setProvider(''); setError(''); setLimit(null); setBusy(true); setStatus('Connecting to live AI…'); setMood('thinking');
    const controller = new AbortController(); s.abort = controller; s.receiving = true;
    const generation = s.generation;
    const history = [...s.log];
    const userMessage: Message = { from: 'learner', text: question || clean };
    if (!retry) { s.log.push(userMessage); setMessages([...s.log]); recording.current.rec.push('chat', { ...userMessage, id: `m${Date.now()}` }); }
    let done = false; let count = 0;
    const event = (d: Record<string, any>) => {
      if (generation !== s.generation) return;
      if (d.type === 'provider') { providerName = String(d.name ?? d.provider ?? ''); setProvider([d.name ?? d.provider, d.model].filter(Boolean).join(' · ')); setStatus('Sabi is planning your class…'); }
      if (d.type === 'first' && fresh) track('class_first_beat', { ms: typeof d.ms === 'number' ? d.ms : Math.round(performance.now() - sent), provider: providerName });
      if (d.type === 'plan' && Array.isArray(d.chapters)) {
        setPlan(d.chapters.filter((t: unknown) => typeof t === 'string').slice(0, 6).map((t: string) => plainTitle(t).slice(0, 60)));
        if (APPROACHES.includes(d.approach)) setApproach(d.approach);
        setPlanStyle({ look: typeof d.look === 'string' ? d.look : 'auto', way: typeof d.way === 'string' ? d.way : 'auto', variety: Array.isArray(d.variety) ? d.variety.filter((v: unknown) => typeof v === 'string').slice(0, 5) : [] });
      }
      if (d.type === 'sources' && Array.isArray(d.sources)) {
        const add = d.sources.map((x: any) => ({ title: typeof x?.title === 'string' ? x.title.slice(0, 120) : '', url: safeSourceUrl(x?.url), ...(typeof x?.credit === 'string' ? { credit: x.credit.slice(0, 120) } : {}) }))
          .filter((x: any): x is ExploreSource => x.title && x.url && !sourcesRef.current.some(o => o.url === x.url));
        if (add.length) { sourcesRef.current = [...sourcesRef.current, ...add]; setSources(sourcesRef.current); }
      }
      if (d.type === 'beat' && count < MAX_BEATS) {
        const say = typeof d.say === 'string' ? d.say.slice(0, 600) : '';
        const { ops } = validateOps(d.ops, { max: 2 });
        const cls = d.diagram ? acceptLegacy(board.current, say, d.chapter, d.diagram) : (d.notes || d.nodes || d.add || d.check || d.chapter) ? acceptBeat(board.current, d) : null;
        if (!say && !ops.length) return;
        count++; stats.current.beats++;
        let savedIndex: number | undefined;
        if (cls) { savedIndex = generated.current.push({ say, chapter: plainTitle(cls.chapter), beat: cls }) - 1; void persist(); }
        s.queue.push({ say, ops: cls ? [] : ops as Op[], cls: cls ?? undefined, savedIndex }); void pump();
      }
      if (d.type === 'error') throw new Error(d.message || 'The AI could not finish this explanation.');
      if (d.type === 'done') { done = true; stats.current.done = true; }
    };
    let httpStatus = 0;
    try {
      const res = await fetch('/api/explore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: clean, question, log: history.slice(-24), level: level.current, look: style.current.look, way: style.current.way, ...(learner.current ? { learner: learner.current } : {}), ...(extra?.outline?.length ? { outline: extra.outline.slice(0, 6) } : {}), ...(extra?.note ? { note: extra.note.slice(0, 300) } : {}), chapters: board.current.chapters.map(c => c.title) }), signal: controller.signal });
      // the server has counted (or refused) a class: let the shell refresh its credits pill
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('sabi:credits-changed'));
      httpStatus = res.status;
      if (res.status === 402) {
        track('credits_out', { guest: true });
        const raw = await res.text().catch(() => '');
        let message = '', credits: unknown = null;
        try { const j = JSON.parse(raw); message = typeof j?.error === 'string' ? j.error : ''; credits = j?.credits ?? null; } catch { message = raw; }
        message = message.slice(0, 240) || 'You have no classes left today.';
        setLimit({ message, credits });
        throw new Error(message);
      }
      if (!res.ok || !res.body) throw new Error(res.status === 503 ? 'Live AI is unavailable. Check the AI setup and try again.' : res.status === 429 ? ((await res.text().catch(() => '')).slice(0, 200) || 'Too many requests. Wait a moment and try again.') : `Could not start live teaching (HTTP ${res.status}).`);
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      for (;;) {
        const chunk = await reader.read();
        if (generation !== s.generation) { await reader.cancel(); return; }
        if (chunk.done) break;
        const parsed = parseNDJSON(buffer + decoder.decode(chunk.value, { stream: true })); buffer = parsed.rest;
        parsed.items.forEach(event);
      }
      const tail = parseNDJSON(buffer + decoder.decode() + '\n'); tail.items.forEach(event);
      if (!done) throw new Error('The AI connection ended early. Press Try again.');
      if (!count) throw new Error('The AI sent no explanation. Try again or type another topic.');
    } catch (e) {
      if (generation !== s.generation || controller.signal.aborted) return;
      s.failed = true; controller.abort(); setError(e instanceof Error ? e.message : 'Sabi could not reach the live AI. Try again.'); setMood('oops');
      if (httpStatus !== 402) track('class_error', { stage: 'stream', status: httpStatus });
    } finally {
      if (generation === s.generation) { s.receiving = false; if (!s.running && !s.paused) void pump(); }
    }
  };
  const pause = () => { const s = state.current; s.playbackEpoch++; s.paused = true; setPaused(true); endAudio(); voice.current.stop(); setStatus('Paused. Your place is saved.'); setMood('idle'); };
  const resume = () => { state.current.paused = false; setPaused(false); void pump(); };
  const stop = () => { cancel(); setStatus('Stopped. Ask a question or type a new topic.'); void persist(); };
  /** Move the camera to scene i (0-based). */
  const goToChapter = (i: number) => {
    const rect = board.current.rects[i];
    if (rect) setFocus({ rect: frameWindow(rect, { ...rect, h: 1 }, board.current.mode, aspect()), nonce: performance.now() });
  };
  useEffect(() => {
    const changed = voice.current.cfg.provider !== config.provider || voice.current.cfg.gender !== config.gender || voice.current.cfg.rate !== config.rate;
    voice.current.cfg = config; voice.current.flush();
    if (changed && state.current.running) { state.current.playbackEpoch++; endAudio(); voice.current.stop(); }
  }, [config.provider, config.gender, config.rate]);
  useEffect(() => () => { endClass(); cancel(); void persist(); }, []);
  useEffect(() => {
    const save = () => { void persist(); };
    const timer = setInterval(save, 4000);
    addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', save);
    return () => { clearInterval(timer); removeEventListener('pagehide', save); document.removeEventListener('visibilitychange', save); };
  }, []);
  const latest = objects.find(o => o.id === drawingId);
  const cursor = { x: latest ? latest.x + latest.w : 0, y: latest ? latest.y + latest.h / 2 : 0, visible: !!latest && busy && !paused, drawing: !!latest && busy && !paused };
  // one Sabi, always on the board while a class is there (resting when nothing happens)
  const shownMood: ExploreMood = paused ? 'idle' : mood;
  return { objects, messages, caption, chapter, chapterIndex, topic, status, provider, error, paused, busy, savedAt, focus, cursor, request, pause, resume, stop,
    retry: () => request(state.current.topic, state.current.lastQuestion, true), persist,
    notes, chapters, goToChapter, sources, pointer: { ...pointer, visible: pointer.visible && objects.length > 0, mood: shownMood }, mood: shownMood, approach,
    field, check, answerCheck, skipCheck, plan, limit, level: level.current, look: style.current.look, way: style.current.way, planStyle,
    onView: (rect: Rect, nextCamera: { x: number; y: number; zoom: number }, nextInsets?: { pad: number; top: number; bottom: number; left: number; right: number }) => { view.current = rect; camera.current = nextCamera; if (nextInsets) insets.current = nextInsets; recording.current.rec.push('camera', nextCamera); },
    add: (o: BoardObject) => { mutate([...state.current.objects, o]); recording.current.rec.push('obj.add', o); },
    remove: (id: string) => { mutate(state.current.objects.filter(o => o.id !== id)); recording.current.rec.push('obj.remove', { id }); },
    update: (id: string, patch: Partial<BoardObject>) => { mutate(state.current.objects.map(o => o.id === id ? { ...o, ...patch } : o)); recording.current.rec.push('obj.patch', { id, patch }); },
    replayId: recording.current.id,
  };
}
