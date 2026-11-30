import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, X, Mic, AudioLines, Send, Check, Lightbulb, RotateCcw, Download, Settings2, LogOut, PlayCircle, Square, Target, LayoutGrid } from 'lucide-react';
import type { Prefs } from '../App';
import type { SessionApi } from '../engine/useSession';
import type { Mic as MicApi } from './useMic';

const SPEEDS = [0.75, 1, 1.25, 1.5];

export function ChatPanel({ s, prefs, setPrefs, mic, heard, onClose, onSettings, onExit, onExport, onReplay }: {
  s: SessionApi; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void; mic: MicApi; heard: string;
  onClose: () => void; onSettings: () => void; onExit: () => void; onExport: () => void; onReplay: () => void;
}) {
  const [text, setText] = useState('');
  const [menu, setMenu] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const { lesson, step } = s;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [lesson.log.length, lesson.log[lesson.log.length - 1]?.text]);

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
  const chips: Array<{ label: string; icon?: React.ReactNode; run: () => void; primary?: boolean }> = lesson.finished
    ? [{ label: 'Start again', icon: <RotateCcw size={14} />, run: s.restart, primary: true }, { label: 'Watch the replay', icon: <PlayCircle size={14} />, run: onReplay }]
    : step.kind === 'explain'
      ? step.choices.map((c) => ({ label: c.label, run: () => s.choose(c.id, c.label), primary: c.id === 'next' }))
      : [
        { label: 'Give me a hint', icon: <Lightbulb size={14} />, run: () => s.ask('Give me a hint for this step, without the answer.') },
        { label: "I'm not sure", run: () => s.ask("I'm not sure what to do here.") },
        { label: 'Say it again', icon: <RotateCcw size={14} />, run: s.repeat },
      ];
  const speaking = s.status === 'speaking';

  return (
    <aside className="chat" aria-label="Chat with Sabi">
      <header className="chat-head">
        <div className="chat-title">
          <h2>Record your sales</h2>
          <div className="chat-step"><span data-testid="step-label">{s.stepLabel}</span>{'practice' in step && step.practice ? <span className="tag">Practice</span> : null}</div>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress * 100)} aria-label="Lesson progress"><span style={{ width: `${s.progress * 100}%` }} /></div>
        </div>
        <div className="chat-actions">
          <div className="menu-wrap">
            <button className="icon-btn" aria-label="More" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
            {menu && <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <button role="menuitem" onClick={() => { setMenu(false); onExport(); }}><Download size={16} /> Save book as CSV</button>
              <button role="menuitem" onClick={() => { setMenu(false); onReplay(); }}><PlayCircle size={16} /> Watch this lesson again</button>
              <button role="menuitem" onClick={() => { setMenu(false); s.restart(); }}><RotateCcw size={16} /> Start the lesson again</button>
              <button role="menuitem" onClick={() => { setMenu(false); onSettings(); }}><Settings2 size={16} /> Voice & AI settings</button>
              <button role="menuitem" onClick={() => { setMenu(false); onExit(); }}><LogOut size={16} /> Back to lessons</button>
            </div>}
          </div>
          <button className="icon-btn" aria-label="Hide chat" onClick={onClose}><X size={18} /></button>
        </div>
      </header>

      <div className="messages" role="log" aria-live="polite">
        {lesson.log.map((m, i) => {
          const refs = s.refs[i];
          if (m.from === 'learner') return <div key={i} className="msg learner"><p>{m.text}</p></div>;
          return (
            <div key={i} className={`msg tutor ${m.kind ?? ''}`}>
              {refs?.map((r) => <button key={r.id} className="ref-chip" onClick={() => s.focusRef(r.id)}>{r.id.startsWith('quiz') ? <LayoutGrid size={13} aria-hidden /> : <Target size={13} aria-hidden />}{r.label}</button>)}
              <p>{m.kind === 'ok' && <Check size={16} className="ok-ic" aria-label="Correct" />}{m.text || (m.pending ? <span className="typing" aria-label="Sabi is answering"><i /><i /><i /></span> : '')}</p>
              {m.kind === 'ai' && !m.pending && <span className="via">{m.via}</span>}
            </div>
          );
        })}
        <div ref={end} />
      </div>

      <div className="chips" aria-label="Quick replies">
        {chips.map((c) => <button key={c.label} className={`chip ${c.primary ? 'primary' : ''}`} onClick={c.run}>{c.icon}{c.label}</button>)}
      </div>

      <div className="speaking-row" aria-hidden={!speaking && !mic.listening}>
        {speaking && <><span className="wave sm"><i /><i /><i /></span> Sabi is speaking <button className="link-btn" onClick={s.stopAll}><Square size={11} /> Stop</button></>}
        {mic.listening && <><span className="rec-dot" /> Listening{heard ? `: “${heard}”` : '…'}</>}
      </div>

      <div className="composer">
        <div className="composer-input">
          <textarea rows={2} value={text} placeholder="Type or speak to interrupt…" aria-label="Message Sabi"
            onChange={(e) => { if (speaking || s.aiBusy) s.bargeIn('typing'); setText(e.target.value); }}
            onKeyDown={(e) => { if (speaking) s.bargeIn('typing'); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <button className={`mic-btn ${mic.listening ? 'on' : ''}`} aria-label={mic.listening ? 'Stop dictation' : 'Dictate into the box'} data-tip={mic.available ? 'Dictate' : 'Needs Chrome or Edge'}
            onClick={() => mic.start('dictate', (t) => setText(t))}>
            {mic.listening ? <span className="meter sm" aria-hidden>{[0.6, 1, 0.75].map((k, i) => <i key={i} style={{ transform: `scaleY(${0.25 + Math.min(1, mic.level * k * 1.6) * 0.75})` }} />)}</span> : <Mic size={17} />}
          </button>
        </div>
        <div className="composer-bar">
          <div className="seg sm" role="radiogroup" aria-label="Speed">
            {SPEEDS.map((r) => <button key={r} role="radio" aria-checked={prefs.rate === r} className={prefs.rate === r ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, rate: r }))}>{r}×</button>)}
          </div>
          <div className="seg sm" role="radiogroup" aria-label="Voice">
            <button role="radio" aria-checked={prefs.gender === 'female'} className={prefs.gender === 'female' ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, gender: 'female' }))} aria-label="Female voice" data-tip="Female voice">♀</button>
            <button role="radio" aria-checked={prefs.gender === 'male'} className={prefs.gender === 'male' ? 'on' : ''} onClick={() => setPrefs((p) => ({ ...p, gender: 'male' }))} aria-label="Male voice" data-tip="Male voice">♂</button>
          </div>
          <select className="lang" aria-label="Language" value="en" onChange={() => {}}>
            <option value="en">EN</option>
            <option disabled>Pidgin (soon)</option>
            <option disabled>Yorùbá (soon)</option>
            <option disabled>Ìgbò (soon)</option>
            <option disabled>Hausa (soon)</option>
          </select>
          {text.trim()
            ? <button className="talk-btn" onClick={send} aria-label="Send"><Send size={20} /></button>
            : <button className={`talk-btn ${mic.listening ? 'on' : ''}`} onClick={() => (mic.listening ? mic.stop() : mic.start('talk'))} aria-label={mic.listening ? 'Stop listening' : 'Talk to Sabi'} data-tip={mic.available ? 'Talk to Sabi' : 'Needs Chrome or Edge'}><AudioLines size={20} /></button>}
        </div>
      </div>
      <p className="disclaimer">Sabi can make mistakes. Your sums are checked by Sabi's calculator.</p>
    </aside>
  );
}
