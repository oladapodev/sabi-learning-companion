import { useEffect, useRef, useState } from 'react';
import { validateDiagram, type Diagram } from '../../shared/diagram.mjs';
import { directScene, drawingWait, type DrawingCue } from './sceneDirector';
import { diagramObjects } from '../board/diagram';
import { validateOps } from '../../shared/ops.mjs';
import { layoutOps, type Op } from '../board/layout';
import { union, type BoardObject, type Rect } from '../board/types';
import { parseNDJSON } from '../lib/ai';
import { Voice, type VoiceConfig } from './voice';
import { Recorder, saveSession, type SavedBeat } from './recorder';

type Message = { from: 'tutor' | 'learner'; text: string };
type Pending = { say: string; ops: Op[]; diagram?: Diagram; chapter?: string; drawn?: boolean; cues?: DrawingCue[]; cueIndex?: number; sentenceIndex?: number; announced?: boolean };
export function useExplore(config: VoiceConfig) {
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chapter, setChapter] = useState('');
  const [chapterIndex, setChapterIndex] = useState(0);
  const [caption, setCaption] = useState('');
  const [topic, setTopic] = useState('');
  const [status, setStatus] = useState('Choose anything you want to learn');
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const generated = useRef<SavedBeat[]>([]);
  const [focus, setFocus] = useState<{ rect: Rect; nonce: number } | null>(null);
  const latestConfig = useRef(config); latestConfig.current = config;
  const voice = useRef(new Voice(config));
  const state = useRef({ objects: [] as BoardObject[], log: [] as Message[], topic: '', queue: [] as Pending[], paused: false, running: false, receiving: false, generation: 0, abort: null as AbortController | null, lastQuestion: undefined as string | undefined, failed: false, playbackEpoch: 0 });
  const camera = useRef<unknown>(null);
  const view = useRef<Rect | null>(null);
  const activeAudio = useRef<{ rec: Recorder; rid: string } | null>(null);
  const endAudio = () => { const active = activeAudio.current; if (active) { active.rec.push('audio.end', { rid: active.rid }); activeAudio.current = null; } };
  const recording = useRef({ rec: new Recorder(), id: `explore-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() });
  const persist = async () => {
    const r = recording.current;
    if (!state.current.topic || !r.rec.events.length) return false;
    try { await saveSession({ id: r.id, title: state.current.topic, lessonId: 'explore', createdAt: r.createdAt, updatedAt: Date.now(), duration: r.rec.now(), events: [...r.rec.events], generatedBeats: [...generated.current], version: 1 }); setSavedAt(Date.now()); return true; }
    catch { setError('Your lesson played, but its replay could not be saved in this browser.'); return false; }
  };
  const mutate = (next: BoardObject[]) => { state.current.objects = next; setObjects(next); };
  const cancel = () => {
    const s = state.current;
    s.generation++; s.abort?.abort(); s.abort = null; s.queue = []; s.running = false; s.receiving = false; s.paused = false;
    endAudio(); voice.current.stop(); voice.current.flush(); voice.current.cfg = latestConfig.current; setPaused(false); setBusy(false); setDrawingId(null);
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
      const rec = recording.current.rec;
      if (!beat.announced) {
        beat.announced = true;
        const message: Message = { from: 'tutor', text: beat.say };
        s.log.push(message); setMessages([...s.log]);
        rec.push('chat', { ...message, id: `spoken-${Date.now()}` });
      }
      if (!beat.drawn) {
        beat.drawn = true;
        if (beat.diagram) {
          const next = diagramObjects(beat.diagram, s.objects, performance.now());
          const removed = s.objects.filter(o=>o.author==='sabi'&&!next.some(n=>n.id===o.id)).map(o=>o.id);
          if(removed.length)rec.push('obj.remove',{ids:removed});
          mutate(s.objects.filter(o => o.author === 'learner' || next.some(n => n.id === o.id)));
          beat.cues = directScene(next, s.objects); beat.cueIndex = 0;
          // Frame the intended composition once, not a zoom jump for every new pen stroke.
          const rect=union(next);
          setFocus({rect,nonce:performance.now()});rec.push('focus',{rect});
          setChapter(beat.chapter||beat.diagram.title);setChapterIndex(i=>i+1);
          rec.push('step',{index:rec.events.filter(e=>e.kind==='step').length,label:beat.chapter||beat.diagram.title});
        } else {
        const laid = layoutOps(beat.ops, { objects: s.objects, current: s.objects.filter(o => o.author === 'sabi').at(-1), view: view.current, now: performance.now(), idPrefix: 'explore' });
        mutate([...s.objects.filter(o => !laid.remove.includes(o.id)), ...laid.add]);
        if (laid.remove.length) rec.push('obj.remove', { ids: laid.remove });
        laid.add.forEach(o => rec.push('obj.add', o));
        const teachingObjects = s.objects.filter(o => o.author === 'sabi');
        const rect = laid.focus ?? (teachingObjects.length ? union(teachingObjects) : null);
        if (rect) { setFocus({ rect, nonce: performance.now() }); rec.push('focus', { rect }); }
        }
      }
      const sentences = beat.say.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [''];
      for (let i = beat.sentenceIndex ?? 0; i < sentences.length; i++) {
        if (interrupted()) break;
        setCaption(sentences[i].trim()); rec.push('caption', { text: sentences[i].trim() });
        const endCue = Math.ceil(((i + 1) / sentences.length) * (beat.cues?.length ?? 0));
        const draw = async () => {
          while (!interrupted() && (beat.cueIndex ?? 0) < endCue) {
            const cue = beat.cues![beat.cueIndex ?? 0];
            const object = { ...cue.object, createdAt: performance.now() };
            const exists = s.objects.some(o => o.id === object.id);
            mutate([...s.objects.filter(o => o.id !== object.id), object]);
            rec.push(exists ? 'obj.patch' : 'obj.add', exists ? { id: object.id, patch: object } : object);
            setDrawingId(object.id);
            rec.push('cursor', { x: object.x + object.w / 2, y: object.y + object.h / 2, visible: true });
            beat.cueIndex = (beat.cueIndex ?? 0) + 1;
            if (!await drawingWait(cue.holdMs, interrupted)) return;
          }
          setDrawingId(null);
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
        if (!interrupted()) beat.sentenceIndex = i + 1;
      }
      if (interrupted()) break;
      if (!await drawingWait(650, interrupted)) break;
      s.queue.shift();
    }
    if (generation !== s.generation) return;
    s.running = false;
    if (playbackEpoch !== s.playbackEpoch) { if (!s.paused) void pump(); return; }
    if (!s.paused && !s.queue.length) {
      setStatus(s.receiving ? 'AI is preparing the next explanation…' : s.failed ? 'Lesson interrupted' : 'Explanation complete · ask anything next');
      if (!s.receiving) { setBusy(false); void persist(); }
    }
  };
  const request = async (nextTopic: string, question?: string, retry = false) => {
    const s = state.current;
    const clean = nextTopic.trim(); if (!clean) return;
    const fresh = clean !== s.topic || (!question && !retry);
    cancel(); void persist();
    if (fresh) {
      generated.current = []; setSavedAt(null);
      mutate([]); s.log = []; setMessages([]); setCaption(''); setFocus(null);setChapter('');setChapterIndex(0);
      recording.current = { rec: new Recorder(), id: `explore-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() };
      if (camera.current) recording.current.rec.push('camera', camera.current, 0);
    }
    s.topic = clean; setTopic(clean); s.lastQuestion = question; s.failed = false;
    setProvider(''); setError(''); setBusy(true); setStatus('Connecting to live AI…');
    const controller = new AbortController(); s.abort = controller; s.receiving = true;
    const generation = s.generation;
    const history = [...s.log];
    const userMessage: Message = { from: 'learner', text: question || clean };
    if (!retry) { s.log.push(userMessage); setMessages([...s.log]); recording.current.rec.push('chat', { ...userMessage, id: `m${Date.now()}` }); }
    let done = false; let count = 0;
    const event = (d: Record<string, any>) => {
      if (generation !== s.generation) return;
      if (d.type === 'provider') { setProvider([d.name ?? d.provider, d.model].filter(Boolean).join(' · ')); setStatus('Live AI is planning your lesson…'); }
      if (d.type === 'beat' && count < 8) {
        const say = typeof d.say === 'string' ? d.say.slice(0, 600) : '';
        const { ops } = validateOps(d.ops, { max: 2 });
        if (!say && !ops.length) return;
        count++;
        const diagram = validateDiagram(d.diagram) ?? undefined;
        const chapter = typeof d.chapter === 'string' ? d.chapter : undefined;
        if (diagram) { generated.current.push({say,diagram,chapter}); void persist(); }
        s.queue.push({ say, ops: ops as Op[], diagram, chapter }); void pump();
      }
      if (d.type === 'error') throw new Error(d.message || 'The AI could not finish this explanation.');
      if (d.type === 'done') done = true;
    };
    try {
      const res = await fetch('/api/explore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: clean, question, log: history.slice(-24), level: 'beginner' }), signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(res.status === 503 ? 'Live AI teaching is unavailable. Check AI setup and retry.' : `Could not start live teaching (HTTP ${res.status}).`);
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      for (;;) {
        const chunk = await reader.read();
        if (generation !== s.generation) { await reader.cancel(); return; }
        if (chunk.done) break;
        const parsed = parseNDJSON(buffer + decoder.decode(chunk.value, { stream: true })); buffer = parsed.rest;
        parsed.items.forEach(event);
      }
      const tail = parseNDJSON(buffer + decoder.decode() + '\n'); tail.items.forEach(event);
      if (!done) throw new Error('The AI connection ended early. Retry to reconnect.');
      if (!count) throw new Error('The AI returned no explanation. Please retry or try another topic.');
    } catch (e) {
      if (generation !== s.generation || controller.signal.aborted) return;
      s.failed = true; controller.abort(); setError(e instanceof Error ? e.message : 'Could not reach live AI. Please retry.');
    } finally {
      if (generation === s.generation) { s.receiving = false; if (!s.running && !s.paused) void pump(); }
    }
  };
  const pause = () => { const s = state.current; s.playbackEpoch++; s.paused = true; setPaused(true); endAudio(); voice.current.stop(); setStatus('Paused · your place is saved'); };
  const resume = () => { state.current.paused = false; setPaused(false); void pump(); };
  const stop = () => { cancel(); setStatus('Stopped · ask a question or choose a new topic'); void persist(); };
  useEffect(() => {
    const changed = voice.current.cfg.provider !== config.provider || voice.current.cfg.gender !== config.gender || voice.current.cfg.rate !== config.rate;
    voice.current.cfg = config; voice.current.flush();
    if (changed && state.current.running) { state.current.playbackEpoch++; endAudio(); voice.current.stop(); }
  }, [config.provider, config.gender, config.rate]);
  useEffect(() => () => { cancel(); void persist(); }, []);
  useEffect(() => {
    const save = () => { void persist(); };
    const timer = setInterval(save, 4000);
    addEventListener('pagehide',save);
    document.addEventListener('visibilitychange',save);
    return () => { clearInterval(timer); removeEventListener('pagehide',save); document.removeEventListener('visibilitychange',save); };
  }, []);
  const latest = objects.find(o => o.id === drawingId);
  const cursor = { x: latest ? latest.x + latest.w : 0, y: latest ? latest.y + latest.h / 2 : 0, visible: !!latest && busy && !paused, drawing: !!latest && busy && !paused };
  return { objects, messages, caption, chapter, chapterIndex, topic, status, provider, error, paused, busy, savedAt, focus, cursor, request, pause, resume, stop,
    retry: () => request(state.current.topic, state.current.lastQuestion, true), persist,
    onView: (rect: Rect, nextCamera: unknown) => { view.current = rect; camera.current = nextCamera; recording.current.rec.push('camera', nextCamera); },
    add: (o: BoardObject) => { mutate([...state.current.objects, o]); recording.current.rec.push('obj.add', o); },
    remove: (id: string) => { mutate(state.current.objects.filter(o => o.id !== id)); recording.current.rec.push('obj.remove', { id }); },
    update: (id: string, patch: Partial<BoardObject>) => { mutate(state.current.objects.map(o => o.id === id ? { ...o, ...patch } : o)); recording.current.rec.push('obj.patch', { id, patch }); },
    replayId: recording.current.id,
  };
}
