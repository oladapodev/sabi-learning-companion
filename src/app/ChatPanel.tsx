import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal, X, Mic, AudioLines, ArrowUp, Check, Lightbulb, RotateCcw, Download, Settings2, LogOut, PlayCircle, Square, Target, LayoutGrid } from 'lucide-react';
import type { Prefs } from '../App';
import type { SessionApi } from '../engine/useSession';
import type { Mic as MicApi } from './useMic';
import { BgPicker, Popover } from './class/parts';
import { DEFAULT_BOARD_BG } from '../lib/boards';

const SPEEDS = [0.75, 1, 1.25, 1.5];

export interface Chip { label: string; icon?: ReactNode; run: () => void; primary?: boolean }
/** Quick replies for the current step. Shown once, under Sabi's speech bubble. */
export function lessonChips(s: SessionApi, onReplay: () => void): Chip[] {
  const { lesson, step } = s;
  return lesson.finished
    ? [{ label: 'Start again', icon: <RotateCcw size={14} />, run: s.restart, primary: true }, { label: 'Watch the replay', icon: <PlayCircle size={14} />, run: onReplay }]
    : step.kind === 'explain'
      ? step.choices.map((c) => ({ label: c.label, run: () => s.choose(c.id, c.label), primary: c.id === 'next' }))
      : [
        { label: 'Give me a hint', icon: <Lightbulb size={14} />, run: () => s.ask('Give me a hint for this step, without the answer.') },
        { label: "I'm not sure", run: () => s.ask("I'm not sure what to do here.") },
        { label: 'Say it again', icon: <RotateCcw size={14} />, run: s.repeat },
      ];
}

/** The guided lesson's side panel (bottom sheet on phones): step, conversation and the composer. */
export function ChatPanel({ s, prefs, setPrefs, mic, heard, onClose, onSettings, onExit, onExport, onReplay, sheet = false, open = true }: {
  s: SessionApi; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void; mic: MicApi; heard: string;
  onClose: () => void; onSettings: () => void; onExit: () => void; onExport: () => void; onReplay: () => void; sheet?: boolean; open?: boolean;
}) {
  const [text, setText] = useState('');
  const [menu, setMenu] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const { lesson, step } = s;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [lesson.log.length, lesson.log[lesson.log.length - 1]?.text, open]);

  const send = () => {
    const t = text.trim(); if (!t) return;
    setText('');
    // A number typed while Sabi waits for a box goes into that box (checked by Sabi's calculator).
    if (step.kind === 'input' && /^\s*₦?\s*[\d,.]+\s*(naira)?\s*$/i.test(t)) {
      s.setRows((rs) => rs.map((r, i) => (i === step.row ? { ...r, [step.col]: t } : r)));
      s.submitCell(step.row, step.col, t);
      return;
    }
    s.ask(t);
  };
  const speaking = s.status === 'speaking';

  return (
    <aside className={`cs-panel gl-chat ${sheet ? 'sheet' : ''} ${open ? 'open' : ''}`} aria-label="Chat with Sabi" aria-hidden={!open}>
      {sheet && <button type="button" className="cs-handle" onClick={onClose} aria-label="Close panel" tabIndex={-1}><i aria-hidden /></button>}
      <header className="gl-head">
        <div className="gl-title">
          <h2>Record your sales</h2>
          <p><span data-testid="step-label">{s.stepLabel}</span>{'practice' in step && step.practice ? <span className="gl-tag">Practice</span> : null}</p>
          <div className="gl-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress * 100)} aria-label="Lesson progress"><span style={{ transform: `scaleX(${s.progress})` }} /></div>
        </div>
        <div className="gl-actions cs-menu-wrap">
          <button type="button" className="ui-btn icon sm quiet" aria-label="More" aria-expanded={menu} data-popover-toggle onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
          <Popover open={menu} onClose={() => setMenu(false)} label="More" className="cs-menu">
            <div role="menu" aria-label="More">
              <button role="menuitem" className="cs-menu-item" onClick={() => { setMenu(false); onExport(); }}><Download size={16} /> Save book as CSV</button>
              <button role="menuitem" className="cs-menu-item" onClick={() => { setMenu(false); onReplay(); }}><PlayCircle size={16} /> Watch this lesson again</button>
              <button role="menuitem" className="cs-menu-item" onClick={() => { setMenu(false); s.restart(); }}><RotateCcw size={16} /> Start the lesson again</button>
              <button role="menuitem" className="cs-menu-item" onClick={() => { setMenu(false); onSettings(); }}><Settings2 size={16} /> Voice & AI settings</button>
              <button role="menuitem" className="cs-menu-item" onClick={() => { setMenu(false); onExit(); }}><LogOut size={16} /> Back to lessons</button>
            </div>
            <div className="cs-menu-group"><p>Board</p><BgPicker value={prefs.board ?? DEFAULT_BOARD_BG} onChange={(b) => setPrefs((p) => ({ ...p, board: b }))} /></div>
          </Popover>
          {!sheet && <button type="button" className="ui-btn icon sm quiet" aria-label="Hide chat" onClick={onClose}><X size={18} /></button>}
        </div>
      </header>

      <div className="gl-messages" role="log" aria-live="polite">
        {lesson.log.map((m, i) => {
          const refs = s.refs[i];
          if (m.from === 'learner') return <div key={i} className="gl-msg learner"><p>{m.text}</p></div>;
          return (
            <div key={i} className={`gl-msg tutor ${m.kind ?? ''}`}>
              {refs?.length ? <div className="gl-refs">{refs.map((r) => <button type="button" key={r.id} className="gl-ref" onClick={() => s.focusRef(r.id)}>{r.id.startsWith('quiz') ? <LayoutGrid size={13} aria-hidden /> : <Target size={13} aria-hidden />}{r.label}</button>)}</div> : null}
              <p>{m.kind === 'ok' && <Check size={16} className="ok-ic" aria-label="Correct" />}{m.text || (m.pending ? <span className="gl-typing" aria-label="Sabi is answering"><i /><i /><i /></span> : '')}</p>
              {m.kind === 'ai' && !m.pending && <span className="via">{m.via}</span>}
            </div>
          );
        })}
        <div ref={end} />
      </div>

      <div className="gl-speaking" aria-hidden={!speaking && !mic.listening}>
        {speaking && <><span className="gl-wave"><i /><i /><i /></span> Sabi is speaking <button type="button" className="gl-link" onClick={s.stopAll}><Square size={11} /> Stop</button></>}
        {mic.listening && <><span className="gl-rec" /> Listening{heard ? `: “${heard}”` : '…'}</>}
      </div>

      <div className="gl-composer">
        <div className="gl-input">
          <textarea rows={2} value={text} placeholder="Type a message" aria-label="Message Sabi"
            onChange={(e) => { if (speaking || s.aiBusy) s.bargeIn('typing'); setText(e.target.value); }}
            onKeyDown={(e) => { if (speaking) s.bargeIn('typing'); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <button type="button" className={`gl-mic ${mic.listening ? 'on' : ''}`} aria-label={mic.listening ? 'Stop dictation' : 'Dictate into the box'} title={mic.available ? 'Dictate' : 'Needs Chrome or Edge'}
            onClick={() => mic.start('dictate', (t) => setText(t))}>
            {mic.listening ? <span className="gl-meter" aria-hidden>{[0.6, 1, 0.75].map((k, i) => <i key={i} style={{ transform: `scaleY(${0.25 + Math.min(1, mic.level * k * 1.6) * 0.75})` }} />)}</span> : <Mic size={17} />}
          </button>
          {text.trim()
            ? <button type="button" className="gl-send" onClick={send} aria-label="Send"><ArrowUp size={19} strokeWidth={2.4} /></button>
            : <button type="button" className={`gl-send ${mic.listening ? 'on' : ''}`} onClick={() => (mic.listening ? mic.stop() : mic.start('talk'))} aria-label={mic.listening ? 'Stop listening' : 'Talk to Sabi'} title={mic.available ? 'Talk to Sabi' : 'Needs Chrome or Edge'}><AudioLines size={19} /></button>}
        </div>
        <div className="gl-bar">
          <div className="gl-seg" role="radiogroup" aria-label="Speed">
            {SPEEDS.map((r) => <button type="button" key={r} role="radio" aria-checked={prefs.rate === r} className={prefs.rate === r ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, rate: r }))}>{r}×</button>)}
          </div>
          <div className="gl-seg" role="radiogroup" aria-label="Voice">
            <button type="button" role="radio" aria-checked={prefs.gender === 'female'} className={prefs.gender === 'female' ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, gender: 'female' }))} aria-label="Female voice" title="Female voice">♀</button>
            <button type="button" role="radio" aria-checked={prefs.gender === 'male'} className={prefs.gender === 'male' ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, gender: 'male' }))} aria-label="Male voice" title="Male voice">♂</button>
          </div>
          <select className="gl-lang" aria-label="Language" value="en" onChange={() => {}}>
            <option value="en">EN</option>
            <option disabled>Pidgin (soon)</option>
            <option disabled>Yorùbá (soon)</option>
            <option disabled>Ìgbò (soon)</option>
            <option disabled>Hausa (soon)</option>
          </select>
        </div>
      </div>
      <p className="gl-fine">Sabi can make mistakes. Your sums are checked by Sabi's calculator.</p>
    </aside>
  );
}
