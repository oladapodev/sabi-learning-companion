import { useCallback, useEffect, useMemo, useState } from 'react';
import { MousePointer2, Hand, PenLine, Highlighter, Type, Eraser, Undo2, Redo2, PanelRightOpen } from 'lucide-react';
import type { Prefs, ServerStatus } from '../App';
import { Board, type Tool } from '../board/Board';
import { SalesBookLive, SalesBookStatic, bookMarks } from '../board/SalesBook';
import type { BoardObject } from '../board/types';
import { bookHeight } from '../board/world';
import { useSession } from '../engine/useSession';
import { TOMATO } from '../lib/lesson';
import { emptyRow, type ColumnKey } from '../lib/ledger';
import { toCSV } from '../lib/csv';
import { ChatPanel } from './ChatPanel';
import { StatusPill } from './StatusPill';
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
  const [panelOpen, setPanelOpen] = useState(true);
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

  return (
    <div className={`lesson ${panelOpen ? '' : 'panel-closed'}`}>
      <section className="board-wrap" aria-label="Board">
        <Board objects={s.objects} tool={tool} cursor={s.cursor} focus={s.focus} selected={selected} onSelect={setSelected}
          onLearnerAdd={learnerAdd} onLearnerRemove={learnerRemove}
          onLearnerUpdate={(id, patch) => s.patchObject(id, patch)}
          onStrokeProgress={s.onStrokeProgress} onQuizPick={s.pickQuiz}
          onAskAbout={(o) => { setSelected(null); setPanelOpen(true); s.ask('Can you explain this part of the board?', o); }}
          onInteract={() => { if (s.status === 'speaking' || s.status === 'thinking') s.bargeIn('board'); }}
          onView={(v, cam) => s.setView(v, cam)} renderTable={renderTable} renderTableStatic={renderStatic}
          targetRect={s.status === 'yourTurn' && step.kind !== 'input' ? s.targetRect : null}>
          <div className="toasts no-board" role="status" aria-live="polite">
            {s.toasts.map((t) => <div key={t.id} className={`toast ${t.tone ?? 'info'}`}>{t.text}</div>)}
          </div>
          {s.caption && <div className="caption-pill no-board" aria-live="polite" data-testid="caption">{s.caption}</div>}
          <div className="toolbar no-board" role="toolbar" aria-label="Board tools">
            <StatusPill status={s.status} level={mic.level} />
            <span className="tb-sep" aria-hidden />
            {tools.map((t) => (
              <button key={t.id} className={`tb-btn ${tool === t.id ? 'on' : ''}`} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} data-tip={`${t.label} (${t.key})`} aria-label={t.label}>{t.icon}</button>
            ))}
            <span className="tb-sep" aria-hidden />
            <button className="tb-btn" onClick={undo} disabled={!hist.undo.length} aria-label="Undo" data-tip="Undo (Ctrl+Z)"><Undo2 size={17} /></button>
            <button className="tb-btn" onClick={redo} disabled={!hist.redo.length} aria-label="Redo" data-tip="Redo (Ctrl+Shift+Z)"><Redo2 size={17} /></button>
          </div>
          {!panelOpen && <button className="panel-open no-board" onClick={() => setPanelOpen(true)} aria-label="Open the chat"><PanelRightOpen size={18} /> Chat</button>}
        </Board>
      </section>
      {panelOpen && <ChatPanel s={s} prefs={prefs} setPrefs={setPrefs} mic={mic} heard={heard} onClose={() => setPanelOpen(false)}
        onSettings={onSettings} onExit={() => { s.stopAll(); s.persist(); onExit(); }} onExport={exportCSV}
        onReplay={async () => { s.stopAll(); await s.persist(); onOpenReplay(s.sessionId); }} />}
    </div>
  );
}
