import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import { ArrowLeft, Pause, Play, Square, MessageSquare, MoreHorizontal, Plus, Sun, Moon, MousePointer2, PenLine, X, RotateCcw, History } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Board, type Tool } from '../board/Board';
import { useExplore } from '../engine/useExplore';
import { FIELDS } from '../../shared/fields.mjs';
import { DEFAULT_BOARD_BG, type BoardBg } from '../lib/boards';
import { LEVELS, type Level } from '../lib/levels';
import { LOOKS, WAYS, type Look, type Way } from '../lib/styles';
import { Sabi } from './Sabi';
import { AskBox } from './AskBox';
import { FieldChip } from './FieldIcon';
import { TOPIC_EXAMPLES } from './topics';
import { BgPicker, Popover, SourcesList, useLocalFlag, usePhone } from './class/parts';
import './classroom.css';

export { TOPIC_EXAMPLES };

type Tab = 'chat' | 'notes' | 'sources';
/** Before a class starts: Sabi reads about the topic and proposes a plan, and the learner can change it. */
interface Setup { topic: string; plan: string[] | null; about: string; sources: Array<{ title: string; url: string }>; pictures: number; loading: boolean; error: string; note: string; nonce: number }
const newSetup = (topic: string): Setup => ({ topic, plan: null, about: '', sources: [], pictures: 0, loading: true, error: '', note: '', nonce: 0 });
/** One-tap questions. They are sent as normal follow-up questions. */
const QUICK = ['Explain it more simply', 'Give me an example', 'Test me'];

/** Headings can mark one key word with *asterisks*; it is shown in the field colour. */
const Marked = ({ text }: { text: string }) => <>{text.split('*').map((part, i) => (i % 2 ? <em key={i}>{part}</em> : part))}</>;

/**
 * The live class. The board is the whole stage and Sabi lives on it (there is only ever one Sabi on screen).
 * Around it: a slim title, a few round buttons, one line for what Sabi is saying, and the chat beside it.
 */
export function Explore({ initialTopic, prefs, setPrefs, server, onExit, onOpenReplay }: {
  initialTopic: string; prefs: Prefs; setPrefs?: (f: (p: Prefs) => Prefs) => void; server: ServerStatus | null; onExit: () => void; onOpenReplay: (id: string) => void;
}) {
  const phone = usePhone();
  const [captionsOnly, setCaptionsOnly] = useState(false);
  const voiceOk = !!(server?.primary || server?.azure);
  const config = useMemo(() => ({ provider: (captionsOnly || !voiceOk ? 'captions' : 'primary') as 'primary' | 'captions', gender: prefs?.gender ?? 'female', rate: prefs?.rate ?? 1 }), [captionsOnly, voiceOk, prefs?.gender, prefs?.rate]);
  const level: Level = prefs?.level ?? 'normal';
  const look: Look = prefs?.look ?? 'auto', way: Way = prefs?.way ?? 'auto';
  // what the learner told us about themselves; the teacher uses it to choose words and examples
  const learner = useMemo(() => { const pr = prefs?.profile; return pr && (pr.name || pr.age || pr.school || pr.reads) ? { name: pr.name || undefined, age: pr.age || undefined, school: pr.school || undefined, reads: pr.reads || undefined } : undefined; }, [prefs?.profile]);
  const s = useExplore(config, { level, look, way, learner });
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string | null>(null);
  // the chat sits beside the board on a wide screen; on a phone it is a sheet that starts closed
  const [sideWide, setSideWide] = useLocalFlag('sabi.class.side', true);
  const [sideSheet, setSideSheet] = useState(false);
  const sideOpen = phone ? sideSheet : sideWide, setSideOpen = phone ? setSideSheet : setSideWide;
  const [tab, setTab] = useState<Tab>('chat');
  const [menu, setMenu] = useState(false);
  const [newTopic, setNewTopic] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const askFirst = prefs?.askFirst !== false;
  const [topicText, setTopicText] = useState('');
  const [localFocus, setLocalFocus] = useState<{ rect: { x: number; y: number; w: number; h: number }; nonce: number } | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const bg: BoardBg = prefs?.board ?? DEFAULT_BOARD_BG;
  // nothing to chat about before a class exists, so the board gets the whole screen
  const open = sideOpen && !!s.topic && !s.limit;

  useEffect(() => { if (initialTopic) start(initialTopic); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // While the learner looks at the choices, Sabi is already reading about the topic and planning.
  const setupKey = setup ? `${setup.topic}|${setup.nonce}` : '';
  useEffect(() => {
    if (!setup) return;
    const ac = new AbortController();
    setSetup((v) => v && { ...v, loading: true, error: '' });
    const timer = setTimeout(async () => {
      const asked = performance.now();
      try {
        const res = await fetch('/api/explore/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ac.signal, body: JSON.stringify({ topic: setup.topic, level, look, way, learner, note: setup.note || undefined, previous: setup.plan ?? undefined }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { track('class_error', { stage: 'plan', status: res.status }); throw new Error(typeof data.error === 'string' ? data.error : ''); }
        track('class_plan_shown', { ms: Math.round(performance.now() - asked) });
        setSetup((v) => v && { ...v, loading: false, plan: Array.isArray(data.plan) ? data.plan.slice(0, 6).map(String) : null, about: typeof data.about === 'string' ? data.about : '', sources: Array.isArray(data.sources) ? data.sources : [], pictures: Number(data.pictures) || 0 });
      } catch (e) {
        if (!ac.signal.aborted) setSetup((v) => v && { ...v, loading: false, error: (e as Error).message || 'Sabi could not make a plan now. You can still start the class.' });
      }
    }, 250);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [setupKey, level, look, way]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }); }, [s.messages.length, tab, open]);
  useEffect(() => { if (!spot) return; const t = setTimeout(() => setSpot(null), 2600); return () => clearTimeout(t); }, [spot]);
  // the shell shows how many classes are left; tell it when one starts
  useEffect(() => { if (s.busy) window.dispatchEvent(new Event('sabi:credits-changed')); }, [s.busy]);
  // when the question opens, bring it into view
  const checkKey = s.check ? `${s.check.objectId}:${s.check.state}` : '';
  useEffect(() => {
    if (!s.check) return;
    const o = s.objects.find((x) => x.id === s.check!.objectId);
    if (o) { const t = setTimeout(() => setLocalFocus({ rect: { x: o.x - 30, y: o.y - 30, w: o.w + 60, h: o.h + 60 }, nonce: performance.now() }), 80); return () => clearTimeout(t); }
  }, [checkKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const teach = (topic: string, extra?: { outline?: string[]; note?: string }) => { setSetup(null); void s.request(topic, undefined, false, extra); };
  const start = (topic: string) => { setNewTopic(false); setTopicText(''); setMenu(false); if (askFirst) setSetup(newSetup(topic)); else teach(topic); };
  const ask = (q: string, kind: 'typed' | 'quick' = 'typed') => { if (s.topic) { track('class_question', { kind }); setTab('chat'); void s.request(s.topic, q); } };
  const exit = async () => { s.stop(); await s.persist(); onExit(); };
  const openReplay = async () => { setMenu(false); s.stop(); if (await s.persist()) onOpenReplay(s.replayId); };
  const jump = useCallback((n: { id: string; chapter: number; ref?: string | null }) => {
    const target = n.ref ? s.objects.find((o) => o.id === n.ref) : undefined;
    if (!target) { s.goToChapter(n.chapter); } else {
      setLocalFocus({ rect: { x: target.x - 60, y: target.y - 60, w: target.w + 120, h: target.h + 120 }, nonce: performance.now() });
      setSpot(target.id);
    }
    if (phone) setSideOpen(false);
  }, [s.objects, phone]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = !localFocus ? s.focus : !s.focus || localFocus.nonce > s.focus.nonce ? localFocus : s.focus;
  const empty = !s.topic;
  const planning = s.busy && !s.objects.length && !s.error;
  const turnOpen = !!s.check && s.check.state === 'waiting';
  const talking = !!s.caption && s.busy && !s.paused && !turnOpen;
  const failed = !!s.error && !s.limit;
  // a centre card shows its own Sabi; hide the one on the board then, so there is only ever one
  const overlay = !!setup || empty || newTopic || planning || !!s.limit || (failed && !s.objects.length && !s.busy);
  const light = prefs?.theme === 'light';
  const insets = { top: 64, bottom: phone ? 12 : 96, right: 0 };
  const line = failed && s.objects.length ? s.error : turnOpen ? 'Your turn. Pick an answer on the board.' : s.paused ? 'Paused.' : s.caption;

  const side = <aside className={`cx-side ${open ? 'open' : ''}`} aria-label="Chat, notes and sources" aria-hidden={!open}>
    <div className="cx-tabs" role="tablist" aria-label="Side panel">
      {(['chat', 'notes', 'sources'] as Tab[]).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'chat' ? 'Chat' : t === 'notes' ? 'Notes' : 'Sources'}</button>)}
      <button type="button" className="cx-round sm" onClick={() => setSideOpen(false)} aria-label="Hide chat"><X size={16} /></button>
    </div>
    <div className="cx-side-body" role="tabpanel">
      {tab === 'chat' && <div className="cx-chat" role="log" aria-label="Class chat" aria-live="polite">
        {s.messages.map((m, i) => <article key={i} className={`explore-message cx-msg ${m.from}`}><p>{m.text}</p></article>)}
        {s.busy && !s.caption && !turnOpen && <div className="cx-typing" aria-hidden><i /><i /><i /></div>}
        <div ref={chatEnd} />
      </div>}
      {tab === 'notes' && (s.notes.length ? <div className="cx-notes">
        {s.chapters.filter((c) => s.notes.some((n) => n.chapter === c.index)).map((c) => <section key={c.index}>
          <h3>{c.title.replace(/\*/g, '')}</h3>
          {s.notes.filter((n) => n.chapter === c.index).map((n) => <button key={n.id} type="button" onClick={() => jump(n)}><i aria-hidden />{n.text}</button>)}
        </section>)}
      </div> : <p className="cx-none">The points Sabi writes on the board are listed here.</p>)}
      {tab === 'sources' && <SourcesList sources={s.sources} />}
    </div>
    {!s.limit && <div className="cx-compose">
      {s.topic && !s.busy && tab === 'chat' && <div className="cx-quick">{QUICK.map((q) => <button key={q} type="button" className="ui-chip" onClick={() => ask(q, 'quick')}>{q}</button>)}</div>}
      <AskBox id="explore-question" label="Ask another question" sendLabel="Send follow-up" placeholder={s.topic ? 'Ask Sabi a question' : 'Start a class first'} compact disabled={!s.topic} onAsk={(q) => ask(q)} />
    </div>}
  </aside>;

  return <div className={`cx ${phone ? 'phone' : ''} ${open ? 'side-on' : ''}`} data-field={s.field ?? undefined} data-saved={s.savedAt ? 'yes' : undefined}>
    <section className="cx-stage" aria-label="Class board">
      <Board objects={s.objects} tool={phone ? 'select' : tool} cursor={overlay ? { ...s.pointer, visible: false } : s.pointer} talking={talking} focus={focus} selected={selected} onSelect={setSelected}
        bg={bg} spot={spot} insets={insets} hideChrome={empty || !!s.limit || !s.objects.length}
        controls={([{ id: 'select', name: 'Select', icon: <MousePointer2 size={16} /> }, { id: 'pen', name: 'Pen', icon: <PenLine size={16} /> }] as const).map((t) => <button key={t.id} type="button" aria-label={t.name} aria-pressed={tool === t.id} title={t.name} onClick={() => setTool(t.id)}>{t.icon}</button>)}
        onLearnerAdd={s.add} onLearnerRemove={s.remove} onLearnerUpdate={s.update} onView={s.onView}
        onQuizPick={(id, option) => { if (s.check && s.check.objectId === id) s.answerCheck(Number(option)); }}
        onAskAbout={(o) => { setSelected(null); ask(`Please explain this part: ${o.text || o.kind}`); }}>

        <header className="cx-top no-board">
          <button type="button" className="cx-round" onClick={exit} aria-label="Back to home"><ArrowLeft size={18} /></button>
          {s.topic && <h1 className="cx-title explore-title"><i aria-hidden />{s.topic}</h1>}
          <span className="cx-gap" />
          {setPrefs && <button type="button" className="cx-round" onClick={() => setPrefs((p) => ({ ...p, theme: p.theme === 'light' ? 'dark' : 'light' }))} aria-label={light ? 'Dark theme' : 'Light theme'}>{light ? <Moon size={17} /> : <Sun size={17} />}</button>}
          {!empty && !open && <button type="button" className="cx-round" onClick={() => setSideOpen(true)} aria-label="Show chat"><MessageSquare size={17} /></button>}
          <div className="cx-menu-wrap">
            <button type="button" className="cx-round" data-popover-toggle onClick={() => setMenu((m) => !m)} aria-label="Class menu" aria-expanded={menu}><MoreHorizontal size={18} /></button>
            <Popover open={menu} onClose={() => setMenu(false)} label="Class menu" className="cx-menu">
              <button type="button" className="cx-menu-item" onClick={() => { setMenu(false); setNewTopic(true); }}><Plus size={17} aria-hidden /> New topic</button>
              <button type="button" className="cx-menu-item" disabled={!s.messages.some((m) => m.from === 'tutor')} onClick={openReplay}><History size={17} aria-hidden /> Watch from the start</button>
              {setPrefs && <><p className="cx-menu-label">How simple</p><LevelPicker value={level} onChange={(l) => setPrefs((p) => ({ ...p, level: l }))} />
                <p className="cx-menu-label">How the class looks</p><Seg label="How the class looks" options={LOOKS} value={look} onChange={(v) => setPrefs((p) => ({ ...p, look: v }))} />
                <p className="cx-menu-label">How Sabi teaches</p><select className="ui-input cx-way" aria-label="How Sabi teaches" value={way} onChange={(e) => setPrefs((p) => ({ ...p, way: e.target.value as Way }))}>{WAYS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
                <p className="cx-menu-fine">These are used from your next class.</p></>}
              {setPrefs && <><p className="cx-menu-label">Board</p><BgPicker value={bg} onChange={(b) => setPrefs((p) => ({ ...p, board: b }))} /></>}
              {setPrefs && <label className="cx-menu-item cx-switch"><input type="checkbox" role="switch" checked={askFirst} onChange={(e) => setPrefs((p) => ({ ...p, askFirst: e.target.checked }))} /> Show the plan before a class</label>}
              <label className="cx-menu-item cx-switch"><input type="checkbox" role="switch" checked={captionsOnly || !voiceOk} disabled={!voiceOk} onChange={(e) => setCaptionsOnly(e.target.checked)} /> Text only, no voice</label>
            </Popover>
          </div>
        </header>

        {setup && !s.limit && <div className="cx-briefwrap no-board">
          <div className="cx-brief">
            <div className="cx-brief-top">
              <div className="cx-brief-who">
                <Sabi state={setup.loading ? 'thinking' : 'yourTurn'} size={phone ? 72 : 96} />
                <h2 className="ui-display">{setup.topic}</h2>
                <p className="cx-brief-about" aria-live="polite">{setup.error || setup.about || 'I am reading about this.'}</p>
                <p className={`cx-brief-status ${setup.loading ? 'busy' : setup.plan ? 'done' : ''}`}><i aria-hidden />{setup.loading ? (setup.plan ? 'Changing the plan' : 'Reading and making a plan') : setup.plan ? (setup.pictures > 0 ? `The plan is ready. I found ${setup.pictures} pictures.` : 'The plan is ready.') : 'No plan yet. You can still start.'}</p>
              </div>
              <ol className={`cx-brief-plan ${setup.plan ? '' : 'wait'}`} aria-label="The plan">
                {setup.plan ? setup.plan.map((t, i) => <li key={`${setup.nonce}-${i}`} style={{ animationDelay: `${i * 90}ms` }}><b>{i + 1}</b><span>{t.replace(/\*/g, '')}</span></li>)
                  : [0, 1, 2, 3].map((i) => <li key={i} aria-hidden><b>{i + 1}</b><span /></li>)}
              </ol>
            </div>
            <div className="cx-brief-bar">
              {setPrefs && <div className="cx-brief-picks">
                <select className="cx-pick" aria-label="How simple" value={level} onChange={(e) => setPrefs((p) => ({ ...p, level: e.target.value as Level }))}>{LEVELS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
                <select className="cx-pick" aria-label="How the class looks" value={look} onChange={(e) => setPrefs((p) => ({ ...p, look: e.target.value as Look }))}>{LOOKS.map((l) => <option key={l.id} value={l.id}>{l.id === 'auto' ? 'Any look' : l.name}</option>)}</select>
                <select className="cx-pick" aria-label="How Sabi teaches" value={way} onChange={(e) => setPrefs((p) => ({ ...p, way: e.target.value as Way }))}>{WAYS.map((w) => <option key={w.id} value={w.id}>{w.id === 'auto' ? 'Any way of teaching' : w.name}</option>)}</select>
              </div>}
              <div className="cx-setup-ask"><AskBox id="setup-note" label="Tell Sabi what to change" sendLabel="Change the plan" placeholder="Tell me what to change" compact onAsk={(t) => setSetup((v) => v && { ...v, note: t, nonce: v.nonce + 1 })} /></div>
              <button type="button" className="ui-btn primary lg cx-brief-go" onClick={() => teach(setup.topic, { outline: setup.plan ?? undefined, note: setup.note || undefined })}>Start class</button>
            </div>
            <button type="button" className="cx-brief-other" onClick={() => setSetup(null)}>Ask something else</button>
          </div>
        </div>}

        {(empty || newTopic) && !setup && !s.limit && <div className="cx-center no-board">
          <div className="cx-start">
            {newTopic && !empty && <button type="button" className="cx-round cx-start-x" onClick={() => setNewTopic(false)} aria-label="Close new topic"><X size={16} /></button>}
            {empty && <Sabi state="curious" size={phone ? 96 : 128} />}
            <h2 className="ui-display"><Marked text="What do you want to *learn*?" /></h2>
            <AskBox id="explore-topic" autoFocus={!phone} value={topicText} onChange={setTopicText} onAsk={start} />
            {setPrefs && <div className="cx-choices"><LevelPicker value={level} onChange={(l) => setPrefs((p) => ({ ...p, level: l }))} /><Seg label="How the class looks" options={LOOKS} value={look} onChange={(v) => setPrefs((p) => ({ ...p, look: v }))} /></div>}
            <div className="cx-fields">{FIELDS.map((f) => <FieldChip key={f.id} field={f.id} onClick={() => setTopicText(f.examples[0])} />)}</div>
          </div>
        </div>}

        {planning && !newTopic && !setup && <div className="cx-center no-board">
          <div className="cx-plan" aria-live="polite">
            <Sabi state="thinking" size={phone ? 96 : 128} />
            <h2 className="ui-display"><Marked text="Getting your class *ready*" /></h2>
            {s.plan.length > 0 && <ol>{s.plan.map((t, i) => <li key={i} style={{ animationDelay: `${i * 120}ms` }}><b>{i + 1}</b>{t.replace(/\*/g, '')}</li>)}</ol>}
          </div>
        </div>}

        {s.limit && <div className="cx-center no-board">
          <div className="cx-start">
            <Sabi state="oops" size={128} />
            <h2 className="ui-display"><Marked text="No classes left *today*" /></h2>
            <p role="alert">{s.limit.message}</p>
            <div className="cx-row"><button type="button" className="ui-btn primary" onClick={() => { location.hash = '#/signup'; }}>Create a free account</button><button type="button" className="ui-btn" onClick={() => { location.hash = '#/signin'; }}>Sign in</button></div>
          </div>
        </div>}

        {failed && !s.objects.length && !s.busy && <div className="cx-center no-board">
          <div className="cx-start" role="alert">
            <Sabi state="oops" size={128} />
            <h2 className="ui-display"><Marked text="This class did not *start*" /></h2>
            <p>{s.error}</p>
            <div className="cx-row"><button type="button" className="ui-btn primary" onClick={() => void s.retry()}><RotateCcw size={15} aria-hidden /> Try again</button></div>
          </div>
        </div>}

        {!empty && !s.limit && s.objects.length > 0 && <div className={`cx-line no-board ${turnOpen ? 'turn' : ''} ${failed ? 'bad' : ''}`}>
          <button type="button" className="cx-round solid" disabled={!s.busy} onClick={s.paused ? s.resume : s.pause} aria-label={s.paused ? 'Resume' : 'Pause'}>{s.paused ? <Play size={17} /> : <Pause size={17} />}</button>
          <p aria-live="polite" data-testid="explore-caption">{line}</p>
          {turnOpen && <button type="button" className="ui-btn sm" onClick={s.skipCheck}>Skip</button>}
          {failed && <button type="button" className="ui-btn sm" onClick={() => void s.retry()}>Try again</button>}
          {s.busy && !turnOpen && <button type="button" className="cx-round" onClick={s.stop} aria-label="Stop"><Square size={14} /></button>}
        </div>}
        <p className="explore-status sr-only" role="status">{s.status}</p>
      </Board>
    </section>
    {side}
    {phone && open && <button type="button" className="cx-scrim" aria-label="Hide chat" tabIndex={-1} onClick={() => setSideOpen(false)} />}
    {phone && !empty && !s.limit && !open && <div className="cx-dock">
      <AskBox id="explore-question-phone" label="Ask another question" sendLabel="Send follow-up" placeholder="Ask Sabi a question" compact onAsk={(q) => ask(q)} />
    </div>}
  </div>;
}

/** A small flat choice of a few named options. */
function Seg<T extends string>({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ id: T; name: string }>; value: T; onChange: (v: T) => void }) {
  return <div className="ui-seg cx-level" role="radiogroup" aria-label={label}>
    {options.map((o) => <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}>{o.name}</button>)}
  </div>;
}

/** Who is learning: changes how Sabi talks and how much it writes. */
function LevelPicker({ value, onChange }: { value: Level; onChange: (l: Level) => void }) {
  return <div className="ui-seg cx-level" role="radiogroup" aria-label="How simple the class is">
    {LEVELS.map((l) => <button key={l.id} type="button" role="radio" aria-checked={value === l.id} onClick={() => onChange(l.id)}>{l.name}</button>)}
  </div>;
}
