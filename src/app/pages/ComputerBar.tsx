import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { track } from '../../lib/telemetry';
import { ArrowLeft, ArrowRight, ArrowUp, Check, Crosshair, Maximize2, Square, X } from 'lucide-react';
import type { Prefs } from '../../App';
import { Sabi, type PersonaState } from '../Sabi';
import { lookOf } from '../VoiceSettings';
import { MODES, onDesktop, quietCall, running, useDesktop, type BarInfo } from '../../lib/desktop';
import { faceOf } from './Computer';
import '../computer.css';

const DOING: Record<string, string> = { starting: 'Getting ready', looking: 'Looking', thinking: 'Thinking', acting: 'Working', asking: 'Sabi asks', waiting: 'Your turn' };
/** How long the pill takes to close into Sabi's circle. The window is made small only after that. */
const CLOSE_MS = 260;
const START: BarInfo = { open: true, side: 'right', up: true, width: 560, bubble: 0 };

/**
 * The small bar of the desktop app (#/bar). It lives at Sabi's circle:
 *   click Sabi      -> the pill closes into the circle, or opens out of it
 *   hold and drag   -> the bar moves (the pill body moves it too)
 *   closed          -> the circle still shows what Sabi is doing; it opens by itself when Sabi needs you
 * The window's size only changes through `bar.layout`, so moving it can never stretch it.
 */
export function ComputerBar({ prefs }: { prefs: Prefs }) {
  const d = useDesktop();
  const S = d.state;
  const [text, setText] = useState('');
  const [info, setInfo] = useState<BarInfo>(START);
  /** What the pill looks like. Follows `info.open`, but leads it when closing (the pill shrinks first). */
  const [shown, setShown] = useState(true);
  const [ready, setReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [hidBubble, setHidBubble] = useState('');
  const [hidAnswer, setHidAnswer] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; moved: boolean; at: number; toggle: boolean } | null>(null);
  const grip = useRef<{ x: number; width: number } | null>(null);
  const frame = useRef(0);
  const auto = useRef(false);
  const t = S?.task ?? null, live = running(t);
  const q = live ? t!.question : null;
  /** A lesson (Teach me): Sabi shows a part and waits. The box then asks a question about it; it never starts a new task. */
  const L = live && !q ? t!.lesson ?? null : null;
  const part = L ? L.parts[L.at] : null;
  const typing = !live || q?.kind === 'text' || (!!L && !L.picking);

  useEffect(() => { document.documentElement.classList.add('bar-win'); return () => document.documentElement.classList.remove('bar-win'); }, []);
  // The window's layout comes from the engine: ask once, then listen.
  useEffect(() => {
    let alive = true;
    void quietCall<BarInfo>('bar.layout', {}).then((i) => { if (!alive) return; if (i) { setInfo(i); setShown(i.open); } requestAnimationFrame(() => alive && setReady(true)); });
    const off = onDesktop<BarInfo>('bar', (i) => { if (i) setInfo(i); });
    return () => { alive = false; off(); };
  }, []);
  useEffect(() => { if (typing && shown) input.current?.focus(); }, [typing, shown, t?.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && live) void d.call('task.stop'); };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  });

  const open = async () => { const i = await quietCall<BarInfo>('bar.layout', { open: true }); if (i) setInfo(i); requestAnimationFrame(() => setShown(true)); };
  const close = () => { setShown(false); setTimeout(() => { void quietCall<BarInfo>('bar.layout', { open: false, bubble: 0 }).then((i) => i && setInfo(i)); }, CLOSE_MS); };
  const toggle = () => { auto.current = false; track('bar_toggled', { open: !shown }); if (shown) close(); else void open(); };

  // Sabi's words that need more room than one line: an answer, a question, or what went wrong.
  const says = !t ? null
    : L ? (L.picking || !part ? null : (t.answer && hidAnswer !== `${t.id}:${t.answer}`
      // an answer to a question is not about the part on show: it must not carry that part's name
      ? { kind: 'lesson' as const, head: 'Sabi answers', text: t.answer, answer: true }
      : { kind: 'lesson' as const, head: `${part.kind === 'do' ? 'You do this' : 'Sabi shows you'} · ${L.at + 1} of ${L.parts.length} · ${part.name}`, text: L.say, answer: false }))
    : q ? { kind: 'ask' as const, text: q.text }
      : !live && t.answer ? { kind: 'answer' as const, text: t.answer }
        : t.status === 'error' ? { kind: 'bad' as const, text: t.error || 'Sabi could not finish this.' } : null;
  const bubbleKey = says ? `${t!.id}:${says.kind}:${says.text}` : '';
  const bubble = says && shown && hidBubble !== bubbleKey ? says : null;
  // Measure the words at the pill's width, then ask the window to make that much room.
  useLayoutEffect(() => {
    const h = bubble && measure.current ? Math.ceil(measure.current.getBoundingClientRect().height) : 0;
    if (h === info.bubble || (!h && !info.bubble)) return;
    void quietCall<BarInfo>('bar.layout', { bubble: h }).then((i) => i && setInfo(i));
  }, [bubbleKey, !!bubble, info.width]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closed, and Sabi needs the person (a question, their turn, something went wrong, an answer): open by itself.
  // When the person has answered and Sabi goes back to work, close again.
  const needsYou = !!t && (t.status === 'asking' || t.status === 'waiting' || t.status === 'error' || (t.status === 'done' && !!t.answer));
  useEffect(() => {
    if (needsYou && !shown) { auto.current = true; void open(); }
    else if (!needsYou && live && auto.current && shown) { auto.current = false; close(); }
  }, [needsYou, live, t?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const need = S ? (Object.entries(S.perms) as Array<['see' | 'control' | 'point', string]>).filter(([k, v]) => v === 'needed' && (k !== 'control' || S.settings.mode !== 'show')).map(([k]) => k) : [];
  const send = () => {
    const v = text.trim(); if (!v || !S) return;
    setText('');
    if (L) void d.call('task.ask', { text: v });
    else if (q?.kind === 'text') void d.call('task.answer', { yes: true, text: v });
    else { track('computer_task_sent', { mode: S.settings.mode, from: 'bar' }); void d.call('task.start', { text: v, mode: S.settings.mode }); }
  };
  const allow = async () => { for (const k of need) await d.call('perm.ask', { kind: k }); };

  // ---- press on Sabi = click (open/close) or drag (move). A press on the pill body only moves. ----
  const down = (canToggle: boolean) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if (!canToggle && (e.target as HTMLElement).closest('input, button, .cb-grip')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.screenX, y: e.screenY, moved: false, at: performance.now(), toggle: canToggle };
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const p = press.current; if (!p) return;
    const dx = e.screenX - p.x, dy = e.screenY - p.y;
    if (!p.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      p.moved = true; setDragging(true); void quietCall('bar.drag', { phase: 'start' });
    }
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { void quietCall('bar.drag', { phase: 'move', dx, dy }); });
  };
  const up = (e: React.PointerEvent<HTMLElement>) => {
    const p = press.current; press.current = null; if (!p) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (p.moved) { cancelAnimationFrame(frame.current); setDragging(false); void quietCall('bar.drag', { phase: 'move', dx: e.screenX - p.x, dy: e.screenY - p.y }).then(() => quietCall('bar.drag', { phase: 'end' })); }
    else if (p.toggle && performance.now() - p.at < 700) toggle();
  };
  // ---- the small handle at the far end makes the pill longer or shorter ----
  const gripDown = (e: React.PointerEvent<HTMLElement>) => { if (e.button !== 0) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); grip.current = { x: e.screenX, width: info.width }; };
  const gripMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = grip.current; if (!g) return;
    const width = g.width + (info.side === 'right' ? 1 : -1) * (e.screenX - g.x);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { void quietCall<BarInfo>('bar.layout', { width }).then((i) => i && setInfo(i)); });
  };
  const gripUp = () => { grip.current = null; };

  const last = t?.steps[t.steps.length - 1];
  const done = t && !live ? (t.status === 'done' ? 'Finished. What next?' : t.status === 'stopped' ? 'Stopped. What next?' : 'Try again?') : '';
  const hint = d.error || (L ? 'Ask about this' : q?.kind === 'text' ? 'Type your answer' : done || `Tell Sabi what to do · ${(MODES.find((m) => m.id === S?.settings.mode) ?? MODES[0]).name}`);
  const face: PersonaState = dragging ? 'surprised' : text && !live ? 'listening' : faceOf(t);
  const status = live ? [DOING[t!.status], t!.app].filter(Boolean).join(' · ') : t?.status === 'done' ? 'Finished' : t?.status === 'error' ? 'Sabi could not finish' : 'Sabi';
  const pillWidth = shown ? Math.max(72, info.open ? info.width : 72) : 72;

  return (
    <div className={`cbw ${ready ? 'ready' : ''}`} data-side={info.side} data-up={info.up} data-open={shown} data-drag={dragging || undefined}>
      {/* Sabi's words. A hidden copy is measured first, so the window can make room before they show. */}
      <div className="cb-says-room" style={{ height: info.bubble || 0 }}>
        {bubble && info.bubble > 0 && (
          <div key={bubbleKey} className={`cb-says k-${bubble.kind}`} role={bubble.kind === 'ask' ? 'alert' : 'status'} style={{ width: info.width, maxHeight: info.bubble }}>
            {bubble.kind === 'lesson' && <span className="cb-says-head">{bubble.head}</span>}
            <p>{bubble.text}</p>
            {bubble.kind === 'lesson' ? bubble.answer && <button type="button" aria-label="Back to the lesson" title="Back to the lesson" onClick={() => setHidAnswer(`${t!.id}:${t!.answer}`)}><X size={15} aria-hidden /></button>
              : bubble.kind !== 'ask' && <button type="button" aria-label="Close" onClick={() => setHidBubble(bubbleKey)}><X size={15} aria-hidden /></button>}
          </div>
        )}
      </div>
      {bubble && <div ref={measure} className={`cb-says measure k-${bubble.kind}`} style={{ width: info.width }} aria-hidden>{bubble.kind === 'lesson' && <span className="cb-says-head">{bubble.head}</span>}<p>{bubble.text}</p></div>}

      <div className={`cb ${live ? 'live' : ''} ${t && !live ? t.status : ''}`} data-status={t?.status ?? 'idle'} style={{ width: pillWidth }} onPointerDown={down(false)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <button type="button" className="cb-sabi" aria-label={shown ? 'Close the bar into Sabi. Hold and drag to move it.' : `${status}. Open the bar. Hold and drag to move it.`} aria-expanded={shown} title={shown ? 'Click to close · hold and drag to move' : status}
          onPointerDown={down(true)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}>
          <svg className="cb-ring" viewBox="0 0 72 72" aria-hidden><circle cx="36" cy="36" r="33" /></svg>
          <span className="cb-disc"><span key={t?.steps.length ?? 0} className="cb-hop"><Sabi state={face} look={lookOf(prefs)} size={46} /></span></span>
        </button>
        <div className="cb-body" aria-hidden={!shown} inert={!shown}>
          {!d.on ? <p className="cb-line"><b>This bar is part of the Sabi desktop app.</b></p>
            : !S ? <p className="cb-line" aria-busy="true" />
              : need.length > 0 && !live ? <><p className="cb-line"><b>Sabi needs your yes first.</b></p><button type="button" className="cb-btn light" onClick={() => void allow()}>Allow</button></>
                : typing ? <form className="cb-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
                  <label className="sr-only" htmlFor="cb-in">{q?.kind === 'text' ? q.text : 'Tell Sabi what to do'}</label>
                  <input id="cb-in" ref={input} value={text} onChange={(e) => setText(e.target.value)} onPointerDown={() => void quietCall('bar.focus')} placeholder={hint} title={hint} maxLength={600} autoComplete="off" spellCheck={false} enterKeyHint="send" />
                  {(!L || text.trim()) && <button type="submit" className="cb-round light" aria-label={L ? 'Ask' : q ? 'Send' : 'Start'} disabled={!text.trim()}><ArrowUp size={18} strokeWidth={2.6} aria-hidden /></button>}
                  {L && !text.trim() && <>
                    <button type="button" className="cb-round quiet" aria-label="What is this? Click a thing on the screen" title="What is this? Click a thing on the screen" onClick={() => void d.call('task.point')}><Crosshair size={17} aria-hidden /></button>
                    <button type="button" className="cb-round quiet" aria-label="Back" title="Back" disabled={L.at === 0} onClick={() => void d.call('task.back')}><ArrowLeft size={17} aria-hidden /></button>
                    {part?.kind === 'do'
                      ? <button type="button" className="cb-btn light" onClick={() => void d.call('task.did')}><Check size={15} aria-hidden /> I did it</button>
                      : <button type="button" className="cb-btn light" onClick={() => void d.call('task.next')}>Next <ArrowRight size={15} aria-hidden /></button>}
                  </>}
                </form>
                  : <>
                    <p className="cb-line" title={q?.text ?? last?.say} aria-live="polite">
                      <span>{[DOING[t!.status], t!.app].filter(Boolean).join(' · ')}</span>
                      <b key={last?.n ?? 0}>{t!.lesson?.picking ? 'Click a thing on the screen.' : q ? 'Yes or no?' : last?.say ?? t!.text}</b>
                    </p>
                    {t!.lesson?.picking ? <button type="button" className="cb-btn" onClick={() => void d.call('task.point.cancel')}>Cancel</button>
                      : q ? <><button type="button" className="cb-btn light" onClick={() => void d.call('task.answer', { yes: true })}>Yes</button><button type="button" className="cb-btn" onClick={() => void d.call('task.answer', { yes: false })}>No</button></>
                      : t!.status === 'waiting' && t!.mode === 'step' ? <><button type="button" className="cb-btn light" onClick={() => void d.call('task.ok')}>OK</button><button type="button" className="cb-btn" onClick={() => void d.call('task.skip')}>Skip</button></>
                        : t!.status === 'waiting' && t!.mode === 'show' ? <><button type="button" className="cb-btn light" onClick={() => void d.call('task.did')}>I did it</button><button type="button" className="cb-btn" onClick={() => void d.call('task.again')}>Again</button></> : null}
                  </>}
          {d.on && live && <button type="button" className="cb-round stop" aria-label="Stop" title="Stop (Esc)" onClick={() => void d.call('task.stop')}><Square size={14} fill="currentColor" aria-hidden /></button>}
          {d.on && <button type="button" className="cb-round quiet" aria-label="Open the Sabi window" title="Open the Sabi window" onClick={() => void d.call('window.shape', { shape: 'app' })}><Maximize2 size={16} aria-hidden /></button>}
          <span className="cb-grip" role="separator" aria-label="Make the bar longer or shorter" title="Drag to make the bar longer or shorter" onPointerDown={gripDown} onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={gripUp} />
        </div>
      </div>
    </div>
  );
}
