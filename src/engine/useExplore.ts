import { useEffect, useRef, useState } from 'react';
import { validateDiagram, type Diagram } from '../../shared/diagram.mjs';
import { diagramObjects } from '../board/diagram';
import { validateOps } from '../../shared/ops.mjs';
import { layoutOps, type Op } from '../board/layout';
import { union, type BoardObject, type Rect } from '../board/types';
import { parseNDJSON } from '../lib/ai';
import { Voice, type VoiceConfig } from './voice';
import { Recorder, saveSession } from './recorder';

type Message = { from: 'tutor' | 'learner'; text: string };
type Pending = { say: string; ops: Op[]; diagram?: Diagram; chapter?: string; drawn?: boolean };
export function useExplore(config: VoiceConfig) {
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
    try { await saveSession({ id: r.id, title: state.current.topic, lessonId: 'explore', createdAt: r.createdAt, duration: r.rec.now(), events: [...r.rec.events], version: 1 }); return true; }
    catch { setError('Your lesson played, but its replay could not be saved in this browser.'); return false; }
  };
  const mutate = (next: BoardObject[]) => { state.current.objects = next; setObjects(next); };
  const cancel = () => {
    const s = state.current;
    s.generation++; s.abort?.abort(); s.abort = null; s.queue = []; s.running = false; s.receiving = false; s.paused = false;
    endAudio(); voice.current.stop(); voice.current.flush(); voice.current.cfg = latestConfig.current; setPaused(false); setBusy(false);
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
      setCaption(beat.say); setStatus(voice.current.cfg.provider === 'captions' ? 'Teaching · captions' : 'Teaching');
      const rec = recording.current.rec;
      rec.push('caption', { text: beat.say });
      if (!beat.drawn) {
        beat.drawn = true;
        if (beat.diagram) {
          const next = diagramObjects(beat.diagram, s.objects, performance.now());
          const retained = s.objects.filter(o=>o.author==='learner');
          const removed = s.objects.filter(o=>o.author==='sabi'&&!next.some(n=>n.id===o.id)).map(o=>o.id);
          if(removed.length)rec.push('obj.remove',{ids:removed});
          next.forEach(o=>{const old=s.objects.find(p=>p.id===o.id);if(!old)rec.push('obj.add',o);else if(old!==o)rec.push('obj.patch',{id:o.id,patch:o});});
          mutate([...retained,...next]);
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
      for (let i = 0; i < sentences.length; i++) {
        if (interrupted()) break;
        if (sentences[i + 1]) voice.current.prefetch(sentences[i + 1]);
        let audioStarted = false;
        const clip = voice.current.speak(sentences[i], {
          onStart: () => { if (interrupted()) return; audioStarted = true; activeAudio.current = { rec, rid: clip.rid }; rec.push('audio', { rid: clip.rid, text: sentences[i] }); },
          onError: message => { if (generation === s.generation) setError(`${message} You can continue with captions only.`); },
        });
        const completed = await clip.done;
        if (audioStarted && activeAudio.current?.rid === clip.rid) endAudio();
        if (!completed && !interrupted()) {
          // Keep teaching honestly when sound fails, with enough time to read.
          const previous = voice.current.cfg;
          voice.current.cfg = { ...previous, provider: 'captions' };
          await voice.current.speak(sentences[i]).done;
          if (generation === s.generation) voice.current.cfg = latestConfig.current;
        }
      }
      if (interrupted()) break;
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
        const say = typeof d.say === 'string' ? d.say.slice(0, 300) : '';
        const { ops } = validateOps(d.ops, { max: 2 });
        if (!say && !ops.length) return;
        count++;
        if (say) { const message: Message = { from: 'tutor', text: say }; s.log.push(message); setMessages([...s.log]); recording.current.rec.push('chat', { ...message, id: `beat-${Date.now()}-${count}` }); }
        s.queue.push({ say, ops: ops as Op[], diagram:validateDiagram(d.diagram)??undefined, chapter:typeof d.chapter==='string'?d.chapter:undefined }); void pump();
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
  const pause = () => { const s = state.current; s.playbackEpoch++; s.paused = true; setPaused(true); endAudio(); voice.current.stop(); setStatus('Paused · resume restarts this explanation'); };
  const resume = () => { state.current.paused = false; setPaused(false); void pump(); };
  const stop = () => { cancel(); setStatus('Stopped · ask a question or choose a new topic'); void persist(); };
  useEffect(() => {
    const changed = voice.current.cfg.provider !== config.provider || voice.current.cfg.gender !== config.gender || voice.current.cfg.rate !== config.rate;
    voice.current.cfg = config; voice.current.flush();
    if (changed && state.current.running) { state.current.playbackEpoch++; endAudio(); voice.current.stop(); }
  }, [config.provider, config.gender, config.rate]);
  useEffect(() => () => { cancel(); void persist(); }, []);
  const latest = objects.filter(o => o.author === 'sabi').at(-1);
  const cursor = { x: latest ? latest.x + latest.w : 0, y: latest ? latest.y + latest.h / 2 : 0, visible: !!latest && busy && !paused, drawing: busy && !paused };
  return { objects, messages, caption, chapter, chapterIndex, topic, status, provider, error, paused, busy, focus, cursor, request, pause, resume, stop,
    retry: () => request(state.current.topic, state.current.lastQuestion, true), persist,
    onView: (rect: Rect, nextCamera: unknown) => { view.current = rect; camera.current = nextCamera; recording.current.rec.push('camera', nextCamera); },
    add: (o: BoardObject) => { mutate([...state.current.objects, o]); recording.current.rec.push('obj.add', o); },
    remove: (id: string) => { mutate(state.current.objects.filter(o => o.id !== id)); recording.current.rec.push('obj.remove', { id }); },
    update: (id: string, patch: Partial<BoardObject>) => { mutate(state.current.objects.map(o => o.id === id ? { ...o, ...patch } : o)); recording.current.rec.push('obj.patch', { id, patch }); },
    replayId: recording.current.id,
  };
}
