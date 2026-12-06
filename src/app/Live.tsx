/** Talk with Sabi (an experiment): a live voice conversation on the class board.
 * The learner speaks, Sabi answers with its voice and draws while it talks, and the learner can cut in.
 * The voice goes through the Gemini Live API (src/lib/live.ts); the board is the class board (src/lib/liveBoard.ts). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Keyboard, Mic, MicOff, X } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Board } from '../board/Board';
import type { BoardObject, Rect } from '../board/types';
import { frameWindow } from '../board/classLayout';
import { newClassBoard, type ClassBoard } from '../engine/classModel';
import { pointerTarget } from '../engine/sceneDirector';
import { LiveRefused, LiveTalk, type LiveEnd, type LiveState } from '../lib/live';
import { mergeScene, placeBoardCall } from '../lib/liveBoard';
import { track } from '../lib/telemetry';
import { DEFAULT_BOARD_BG } from '../lib/boards';
import { Sabi } from './Sabi';
import { AskBox } from './AskBox';
import { lookOf } from './VoiceSettings';
import { usePhone } from './class/parts';
import './classroom.css';
import './live.css';

const MODELS = [{ id: 'gemini-4-live', name: 'Gemini 4' }, { id: 'gemini-3.8-live', name: 'Gemini 3.8' }, { id: 'gemini-3.1-flash-live-preview', name: '3.1 Flash' }] as const;
const MODEL_KEY = 'sabi.live.model';
const Marked = ({ text }: { text: string }) => <>{text.split('*').map((part, i) => (i % 2 ? <em key={i}>{part}</em> : part))}</>;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
const savedModel = () => { try { const m = localStorage.getItem(MODEL_KEY); return MODELS.some((x) => x.id === m) ? m! : MODELS[0].id; } catch { return MODELS[0].id; } };

type Phase = 'start' | 'connecting' | 'on' | 'ended';
const END_LINE: Record<LiveEnd, string> = {
  user: 'This talk has ended.',
  time: 'The time for this talk is up.',
  closed: 'This talk has ended.',
  error: 'The talk stopped because the connection was lost.',
};

export function LivePage({ server, prefs, onExit }: { server: ServerStatus | null; prefs: Prefs; onExit: () => void }) {
  const phone = usePhone();
  const look = lookOf(prefs);
  const [phase, setPhase] = useState<Phase>('start');
  const [topicText, setTopicText] = useState('');
  const [topic, setTopic] = useState('');
  const [model, setModel] = useState(savedModel);
  const [state, setState] = useState<LiveState>('connecting');
  const [sabiLine, setSabiLine] = useState('');
  const [learnerLine, setLearnerLine] = useState<{ text: string; done: boolean } | null>(null);
  const [objects, setObjects] = useState<BoardObject[]>([]);
  const [focus, setFocus] = useState<{ rect: Rect; nonce: number } | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0, visible: false });
  const [muted, setMuted] = useState(false);
  const [typing, setTyping] = useState(false);
  const [noMic, setNoMic] = useState(false);
  const [left, setLeft] = useState(0);
  const [refused, setRefused] = useState<{ message: string; limit: boolean } | null>(null);
  const [endLine, setEndLine] = useState('');
  const talk = useRef<LiveTalk | null>(null);
  const board = useRef<ClassBoard>(newClassBoard('wide'));
  const all = useRef<BoardObject[]>([]);
  const micEl = useRef<HTMLButtonElement>(null);
  const endsAt = useRef(0);
  const learner = useMemo(() => { const pr = prefs.profile; return pr && (pr.name || pr.age || pr.school || pr.reads) ? { name: pr.name || undefined, age: pr.age || undefined, school: pr.school || undefined, reads: pr.reads || undefined } : undefined; }, [prefs.profile]);

  const onBoard = useCallback((args: unknown): string[] => {
    const placed = placeBoardCall(board.current, args);
    if (!placed) return [];
    const now = performance.now();
    const before = new Set(all.current.map((o) => o.id));
    all.current = mergeScene(all.current, placed.chapter, placed.objects, now);
    setObjects(all.current);
    const target = (placed.focus && all.current.find((o) => o.id === placed.focus)) || all.current.filter((o) => o.chapter === placed.chapter && !before.has(o.id) && o.block?.type === 'node').at(-1);
    setFocus({ rect: frameWindow(placed.rect, target ?? null, board.current.mode, null), nonce: now });
    if (target) setPointer({ ...pointerTarget(target, 'point', board.current.mode === 'narrow'), visible: true });
    return placed.ids;
  }, []);

  const begin = useCallback(async (asked: string) => {
    const t = asked.trim().slice(0, 200);
    setRefused(null); setTopic(t); setPhase('connecting'); setState('connecting');
    setSabiLine(''); setLearnerLine(null); setTyping(false); setMuted(false); setEndLine('');
    board.current = newClassBoard(phone ? 'narrow' : 'wide'); all.current = []; setObjects([]); setFocus(null); setPointer({ x: 0, y: 0, visible: false });
    const session = new LiveTalk({
      onState: setState,
      onSabi: (text) => setSabiLine(text),
      onLearner: (text, done) => setLearnerLine(text ? { text, done } : null),
      onBoard,
      onMic: (level) => micEl.current?.style.setProperty('--lv', String(Math.min(1, level * 2.2).toFixed(2))),
      onEnd: (reason) => {
        if (talk.current !== session) return;
        const s = session.stats;
        if (s.startedAt) track('live_ended', { reason, model: s.model, seconds: Math.round((performance.now() - s.startedAt) / 1000), turns: s.turns, boards: s.boards, interrupted: s.interrupted, first_voice_ms: s.firstVoiceMs, mic: session.hasMic });
        setEndLine(END_LINE[reason]); setPhase((p) => (p === 'on' ? 'ended' : p));
      },
    });
    talk.current = session;
    try {
      const { maxSeconds } = await session.start({ topic: t, level: prefs.level, look, model, learner });
      if (talk.current !== session) return;
      endsAt.current = Date.now() + maxSeconds * 1000; setLeft(maxSeconds);
      setNoMic(!session.hasMic); setTyping(!session.hasMic);
      setPhase('on');
      track('live_started', { model: session.stats.model, mic: session.hasMic, topic: !!t });
    } catch (e) {
      if (talk.current !== session) return;
      talk.current = null;
      const r = e instanceof LiveRefused ? e : null;
      if (r?.message !== 'Stopped.') { setRefused({ message: r?.message ?? 'Sabi could not start the talk. Please try again.', limit: r?.status === 402 }); track('live_refused', { status: r?.status ?? 0 }); }
      setPhase('start');
    }
  }, [look, model, learner, onBoard, phone, prefs.level]);

  // leaving the page ends the talk
  useEffect(() => () => { const t = talk.current; talk.current = null; t?.stop(); }, []);
  useEffect(() => {
    if (phase !== 'on') return;
    const id = setInterval(() => setLeft(Math.max(0, Math.round((endsAt.current - Date.now()) / 1000))), 500);
    return () => clearInterval(id);
  }, [phase]);

  const end = () => talk.current?.stop();
  const exit = () => { const t = talk.current; talk.current = null; t?.stop(); onExit(); };
  const again = () => { talk.current = null; setPhase('start'); setObjects([]); all.current = []; setPointer({ x: 0, y: 0, visible: false }); };
  const toggleMic = () => { const m = !muted; setMuted(m); talk.current?.setMuted(m); };
  const pickModel = (id: string) => { setModel(id); try { localStorage.setItem(MODEL_KEY, id); } catch { /* private window */ } };

  const live = phase === 'on';
  const hasBoard = objects.length > 0;
  const hearing = live && !!learnerLine && !learnerLine.done;
  const line = hearing ? learnerLine!.text : sabiLine;
  const lineClass = hearing ? 'you' : !line ? 'wait' : '';
  const waitLine = state === 'connecting' ? 'Sabi is getting ready.' : state === 'thinking' ? 'Sabi is thinking.' : state === 'speaking' ? 'Sabi is talking.' : muted ? 'Your microphone is off.' : noMic ? 'Type what you want to say.' : 'Sabi is listening. Say something.';
  const face = state === 'speaking' ? 'speaking' : state === 'thinking' || state === 'connecting' ? 'thinking' : 'listening';
  const mood = state === 'speaking' ? 'speaking' : state === 'thinking' ? 'thinking' : 'yourTurn';
  // a centre card shows its own Sabi; the one on the board is hidden then, so there is only ever one
  const centre = phase === 'start' || phase === 'connecting' || !hasBoard;

  return <div className={`cx ${phone ? 'phone' : ''}`}>
    <section className="cx-stage" aria-label="Board">
      <Board objects={objects} tool="pan" readOnly cursor={{ ...pointer, visible: pointer.visible && !centre, mode: 'point', mood }} talking={state === 'speaking'} focus={focus} selected={null} onSelect={() => {}}
        bg={prefs.board ?? DEFAULT_BOARD_BG} insets={{ top: 64, bottom: phone ? 84 : 96, right: 0 }} hideChrome={!hasBoard}>

        <header className="cx-top no-board">
          <button type="button" className="cx-round" onClick={exit} aria-label="Back to home"><ArrowLeft size={18} /></button>
          {phase !== 'start' && <h1 className="cx-title"><i aria-hidden />{topic || 'Talk with Sabi'}</h1>}
          <span className="lv-tag">Experiment</span>
          <span className="cx-gap" />
          {live && <span className={`lv-time ${left <= 60 ? 'low' : ''}`} role="timer" aria-label="Time left">{clock(left)}</span>}
        </header>

        {phase === 'start' && <div className="cx-center no-board">
          <div className="cx-start">
            <Sabi state={refused ? 'oops' : 'curious'} look={look} size={phone ? 96 : 128} />
            <h2 className="ui-display"><Marked text={refused?.limit ? 'No classes left *today*' : 'Talk with *Sabi*'} /></h2>
            {refused ? <p role="alert">{refused.message}</p> : <p>Say what you want to learn. Sabi answers out loud and draws on the board. You can cut in at any time.</p>}
            {refused?.limit && server?.accounts !== false
              ? <div className="cx-row"><button type="button" className="ui-btn primary" onClick={() => { location.hash = '#/signup'; }}>Create a free account</button><button type="button" className="ui-btn" onClick={() => { location.hash = '#/signin'; }}>Sign in</button></div>
              : !refused?.limit && <>
                <AskBox id="live-topic" label="What do you want to learn?" placeholder="Type a topic, or start and say it" sendLabel="Start talking" autoFocus={!phone} value={topicText} onChange={setTopicText} onAsk={(t) => void begin(t)} />
                <div className="cx-row"><button type="button" className="ui-btn" onClick={() => void begin('')}>Start without a topic</button></div>
                <div className="lv-models">
                  <span id="lv-models-label">Voice model</span>
                  <div className="ui-seg" role="radiogroup" aria-labelledby="lv-models-label">
                    {MODELS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={model === m.id} onClick={() => pickModel(m.id)}>{m.name}</button>)}
                  </div>
                </div>
                <p className="lv-fine">This is an experiment. It uses your microphone and one class. Your voice goes to Google to be understood. A talk lasts up to 10 minutes.</p>
              </>}
          </div>
        </div>}

        {phase !== 'start' && !hasBoard && <div className="cx-center no-board">
          <div className="lv-now">
            <Sabi state={phase === 'ended' ? 'idle' : face} look={look} size={phone ? 120 : 168} />
            <p className={phase === 'ended' ? '' : lineClass} aria-live="polite">{phase === 'ended' ? endLine : line || waitLine}</p>
          </div>
        </div>}

        {live && noMic && <p className="lv-hint no-board" role="status">Sabi cannot hear you. Allow the microphone for this page, or type what you want to say.</p>}

        {live && <div className="cx-line lv-line no-board">
          <button ref={micEl} type="button" className={`cx-round solid lv-mic ${muted || noMic ? 'off' : ''}`} disabled={noMic} onClick={toggleMic} aria-label={muted ? 'Turn the microphone on' : 'Turn the microphone off'} aria-pressed={!muted}>{muted || noMic ? <MicOff size={18} /> : <Mic size={18} />}</button>
          {typing
            ? <AskBox id="live-say" label="Type to Sabi" placeholder="Type what you want to say" sendLabel="Send" compact autoFocus={!phone} onAsk={(t) => talk.current?.say(t)} />
            : <p className={hasBoard ? lineClass : 'wait'} aria-live="polite" data-testid="live-caption">{hasBoard ? line || waitLine : waitLine}</p>}
          <button type="button" className="cx-round" onClick={() => setTyping((v) => !v)} aria-label={typing ? 'Hide the typing box' : 'Type instead'} aria-pressed={typing}>{typing ? <X size={17} /> : <Keyboard size={17} />}</button>
          <button type="button" className="ui-btn sm" onClick={end}>End</button>
        </div>}

        {phase === 'ended' && <div className="cx-line lv-line no-board">
          <p>{endLine}</p>
          <button type="button" className="ui-btn sm primary" onClick={again}>Talk again</button>
          <button type="button" className="ui-btn sm" onClick={exit}>Back to Learn</button>
        </div>}
      </Board>
    </section>
  </div>;
}
