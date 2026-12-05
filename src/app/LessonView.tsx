import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MousePointer2, Hand, PenLine, Highlighter, Type, Eraser, Undo2, Redo2, MessageSquare, ArrowLeft } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Board, type Tool } from '../board/Board';
import { SalesBookLive, SalesBookStatic, bookMarks } from '../board/SalesBook';
import type { BoardObject } from '../board/types';
import { bookHeight, cellRect } from '../board/world';
import { useSession } from '../engine/useSession';
import { TOMATO } from '../lib/lesson';
import { emptyRow, type ColumnKey } from '../lib/ledger';
import { toCSV } from '../lib/csv';
import { ChatPanel, lessonChips } from './ChatPanel';
import { StatusPill } from './StatusPill';
import { FieldIcon } from './FieldIcon';
import { SabiDock, usePhone } from './class/parts';
import { DEFAULT_BOARD_BG } from '../lib/boards';
import type { PersonaState } from './Sabi';
import { useMic } from './useMic';
import { interpretTranscript } from '../lib/speech';

type Hist = { undo: Array<{ add?: BoardObject; remove?: BoardObject; move?: { id: string; from: Partial<BoardObject>; to: Partial<BoardObject> } }>; redo: Hist['undo'] };

export function LessonView({ server, online, prefs, setPrefs, resume, onSettings, onExit, onOpenReplay }: {
  server: ServerStatus | null; online: boolean; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void; resume: boolean;
  onSettings: () => void; onExit: () => void; onOpenReplay: (id: string) => void;
}) {
  const voiceCfg = useMemo(() => ({ provider: (server?.primary || server?.azure ? 'primary' : 'captions') as 'primary' | 'captions', gender: prefs.gender, rate: prefs.rate }), [server, prefs.gender, prefs.rate]);
  const aiAvailable = !!server?.ai?.length && prefs.aiOn;
  const s = useSession({ voice: voiceCfg, aiAvailable, online: online && !!server?.ai?.length, resume });
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string | null>(null);
  const phone = usePhone();
  const [panelOpen, setPanelOpen] = useState(() => typeof innerWidth !== 'number' || innerWidth >= 720);
  const dockRef = useRef<HTMLDivElement>(null);
  const [dockH, setDockH] = useState(140);
  useLayoutEffect(() => {
    const el = dockRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setDockH(el.offsetHeight));
    ro.observe(el); setDockH(el.offsetHeight);
    return () => ro.disconnect();
  }, [phone]);
  const [hist, setHist] = useState<Hist>({ undo: [], redo: [] });
  const [heard, setHeard] = useState('');

  const { step, lesson, rows, setRows } = s;
  const target = step.kind === 'input' && !lesson.finished ? { row: step.row, col: step.col } : null;

  // Start talking as soon as the lesson opens (the learner pressed Start or Continue to get here).
  useEffect(() => { fetch('/api/warm').catch(() => {}); s.start(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Practice row: Sabi fills in the given facts (never the answers).
  useEffect(() => {
    if ('practice' in step && step.practice) setRows((rs) => rs.map((r, i) => (i === 1 && !r.item ? { ...r, item: TOMATO.item, quantity: String(TOMATO.qty), unitCost: String(TOMATO.unitCost), unitPrice: String(TOMATO.unitPrice) } : r)));
  }, [step, setRows]);
  // Grow the table object with its rows.
  useEffect(() => { s.patchObject('book', { h: bookHeight(rows.length) }, false); }, [rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // Phones: the whole sales book is too small to type into, so the camera moves to the box to fill.
  const [cellFocus, setCellFocus] = useState<{ rect: { x: number; y: number; w: number; h: number }; nonce: number } | null>(null);
  useEffect(() => {
    if (!phone || !target) return;
    const c = cellRect(target.row, target.col);
    setCellFocus({ rect: { x: c.x + c.w / 2 - 170, y: c.y - 110, w: 340, h: c.h + 190 }, nonce: Math.max(Date.now(), (s.focus?.nonce ?? 0) + 1) });
  }, [phone, target?.row, target?.col, s.focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const focus = cellFocus && phone && target && (!s.focus || cellFocus.nonce >= s.focus.nonce) ? cellFocus : s.focus;
  // Put the caret in the target cell when it is the learner's turn.
  useEffect(() => {
    if (!target || s.status !== 'yourTurn') return;
    const el = document.querySelector<HTMLInputElement>(`[data-cell="${target.row}-${target.col}"]`);
    if (el && document.activeElement?.tagName !== 'TEXTAREA') el.focus({ preventScroll: true });
  }, [target?.row, target?.col, s.status]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- learner board history ---------- */
  const learnerAdd = useCallback((o: BoardObject) => { s.learnerAdd(o); setHist((h) => ({ undo: [...h.undo, { add: o }], redo: [] })); }, [s]);
  const learnerRemove = useCallback((id: string) => { const o = s.objects.find((x) => x.id === id); if (!o || o.author !== 'learner') return; s.removeObjects([id]); setHist((h) => ({ undo: [...h.undo, { remove: o }], redo: [] })); }, [s]);
  const undo = () => setHist((h) => {
    const a = h.undo[h.undo.length - 1]; if (!a) return h;
    if (a.add) s.removeObjects([a.add.id]);
    if (a.remove) s.learnerAdd(a.remove!);
    return { undo: h.undo.slice(0, -1), redo: [...h.redo, a] };
  });
  const redo = () => setHist((h) => {
    const a = h.redo[h.redo.length - 1]; if (!a) return h;
    if (a.add) s.learnerAdd(a.add!);
    if (a.remove) s.removeObjects([a.remove.id]);
    return { undo: [...h.undo, a], redo: h.redo.slice(0, -1) };
  });

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { s.stopAll(); setSelected(null); return; }
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
      if (typing || e.ctrlKey || e.metaKey || e.altKey) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        return;
      }
      const map: Record<string, Tool> = { v: 'select', h: 'pan', p: 'pen', m: 'marker', t: 'text', e: 'eraser' };
      const t = map[e.key.toLowerCase()];
      if (t) { setTool(t); e.preventDefault(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) learnerRemove(selected);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  /* ---------- voice input ---------- */
  const handleSpoken = useCallback((text: string) => {
    const c = interpretTranscript(text);
    if (c === 'repeat') return s.repeat();
    if (c === 'stop') return s.stopAll();
    if (c === 'next' && step.kind === 'explain') return s.choose('next', text);
    if (c && typeof c === 'object' && step.kind === 'input' && /\d/.test(c.answer)) {
      setRows((rs) => rs.map((r, i) => (i === step.row ? { ...r, [step.col]: c.answer } : r)));
      return s.submitCell(step.row, step.col, c.answer);
    }
    s.ask(text);
  }, [s, step, setRows]);
  const mic = useMic({
    onStart: () => { s.bargeIn('mic'); s.setListening(true); setHeard(''); },
    onText: (t, final) => { setHeard(t); if (final) handleSpoken(t); },
    onEnd: () => s.setListening(false),
    onError: (m) => s.toast(m, 'error'),
  });

  const exportCSV = () => {
    const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `sabi-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    s.toast('Saved your sales book as a CSV file.', 'success');
  };
  const marks = useMemo(() => bookMarks(rows, lesson.finished), [rows, lesson.finished]);
  const setCell = (ri: number, col: ColumnKey, v: string) => setRows((rs) => rs.map((r, i) => (i === ri ? { ...r, [col]: v } : r)));

  const renderTable = useCallback((o: BoardObject) => (
    <SalesBookLive o={o} rows={rows} target={target} finished={lesson.finished} marks={marks}
      onChange={setCell} onSubmit={(r, c, v) => s.submitCell(r, c, v)} onTyping={() => { if (s.status === 'speaking' || s.status === 'thinking') s.bargeIn('typing'); }}
      onExport={exportCSV} onAddRow={() => setRows((rs) => [...rs, emptyRow(`r${Date.now()}`)])} />
  ), [rows, target?.row, target?.col, lesson.finished, marks, s.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const renderStatic = useCallback((o: BoardObject) => <SalesBookStatic o={o} />, []);

  const tools: Array<{ id: Tool; label: string; key: string; icon: React.ReactNode }> = [
    { id: 'select', label: 'Select', key: 'V', icon: <MousePointer2 size={17} /> },
    { id: 'pan', label: 'Pan', key: 'H', icon: <Hand size={17} /> },
    { id: 'pen', label: 'Pen', key: 'P', icon: <PenLine size={17} /> },
    { id: 'marker', label: 'Highlighter', key: 'M', icon: <Highlighter size={17} /> },
    { id: 'text', label: 'Text', key: 'T', icon: <Type size={17} /> },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: <Eraser size={17} /> },
  ];
  // On a drawing step, the pen is the obvious tool.
  useEffect(() => { if (step.kind === 'board' && !lesson.finished) setTool('pen'); else setTool((t) => (t === 'pen' && step.kind !== 'board' ? 'select' : t)); }, [step.kind, lesson.index]); // eslint-disable-line react-hooks/exhaustive-deps

  const replay = async () => { s.stopAll(); await s.persist(); onOpenReplay(s.sessionId); };
  const chips = lessonChips(s, replay);
  const face: PersonaState = s.status === 'ready' || s.status === 'offline' ? 'idle' : s.status;
  const exit = () => { s.stopAll(); s.persist(); onExit(); };
  const insets = phone ? { top: 56, bottom: 8, right: 0 } : { top: 64, bottom: dockH + 24, right: 60 };
  const dock = <div ref={dockRef} className="cs-dockwrap">
    <SabiDock face={face} look={prefs.gender === 'male' ? 'fila' : 'gele'} compact={phone} statusRole={false} status={<StatusPill status={s.status} level={mic.level} />}
      caption={s.caption ? <span data-testid="caption">{s.caption}</span> : null}>
      <div className="gl-chips" aria-label="Quick replies">
        {chips.map((c) => <button type="button" key={c.label} className={`ui-btn sm ${c.primary ? 'primary' : ''}`} onClick={c.run}>{c.icon}{c.label}</button>)}
      </div>
    </SabiDock>
  </div>;

  return (
    <div className={`cs gl ${phone ? 'phone' : ''} ${panelOpen ? 'cs-panel-on' : ''}`} data-field="business">
      <header className="cs-top">
        <button type="button" className="ui-btn icon sm" onClick={exit} aria-label="Back to lessons"><ArrowLeft size={18} /></button>
        <span className="cs-fieldmark" aria-hidden><FieldIcon field="business" size={17} /></span>
        <div className="cs-title"><h1>Record your sales</h1><p><span className="cs-fieldname">Business</span> · Guided lesson</p></div>
        <div className="gl-topprog" aria-hidden><i style={{ transform: `scaleX(${s.progress})` }} /></div>
        {!panelOpen && <button type="button" className="ui-btn sm gl-open" onClick={() => setPanelOpen(true)} aria-label="Open the chat"><MessageSquare size={16} aria-hidden />{!phone && 'Chat'}</button>}
      </header>
      <div className="cs-body">
        <section className="cs-stage" aria-label="Board">
          <Board objects={s.objects} tool={tool} cursor={s.cursor} talking={s.status === 'speaking'} focus={focus} selected={selected} onSelect={setSelected}
            bg={prefs.board ?? DEFAULT_BOARD_BG} insets={insets}
            onLearnerAdd={learnerAdd} onLearnerRemove={learnerRemove}
            onLearnerUpdate={(id, patch) => s.patchObject(id, patch)}
            onStrokeProgress={s.onStrokeProgress} onQuizPick={s.pickQuiz}
            onAskAbout={(o) => { setSelected(null); setPanelOpen(true); s.ask('Can you explain this part of the board?', o); }}
            onInteract={() => { if (s.status === 'speaking' || s.status === 'thinking') s.bargeIn('board'); }}
            onView={(v, cam) => s.setView(v, cam)} renderTable={renderTable} renderTableStatic={renderStatic}
            targetRect={s.status === 'yourTurn' && step.kind !== 'input' ? s.targetRect : null}>
            <div className="cs-toasts no-board" role="status" aria-live="polite">
              {s.toasts.map((t) => <div key={t.id} className={`toast cs-toast ${t.tone ?? 'info'}`}>{t.text}</div>)}
            </div>
            <div className="gl-tools no-board" role="toolbar" aria-label="Board tools">
              {tools.map((t) => (
                <button type="button" key={t.id} className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`} aria-label={t.label}>{t.icon}</button>
              ))}
              <span className="gl-sep" aria-hidden />
              <button type="button" onClick={undo} disabled={!hist.undo.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
              <button type="button" onClick={redo} disabled={!hist.redo.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
            </div>
            {!phone && <div className="cs-dockslot no-board">{dock}</div>}
          </Board>
        </section>
        <ChatPanel s={s} prefs={prefs} setPrefs={setPrefs} mic={mic} heard={heard} onClose={() => setPanelOpen(false)} sheet={phone} open={panelOpen}
          onSettings={onSettings} onExit={exit} onExport={exportCSV} onReplay={replay} />
        {phone && panelOpen && <button type="button" className="cs-scrim" aria-label="Close chat" tabIndex={-1} onClick={() => setPanelOpen(false)} />}
      </div>
      {phone && <div className="cs-footer">{dock}</div>}
    </div>
  );
}
