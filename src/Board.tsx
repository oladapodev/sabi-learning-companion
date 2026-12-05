import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BOARD_H, BOARD_W, Stroke, Tool } from './lib/board';

const COLORS = [
  { c: '#1d4ed8', name: 'Blue' }, { c: '#b3402a', name: 'Red' }, { c: '#17734a', name: 'Green' }, { c: '#2a1f16', name: 'Black' },
];

/**
 * Shared board: the tutor's illustration (SVG) underneath, the learner's ink on a canvas above.
 * The learner controls the pen; the tutor never draws on the learner's layer.
 */
export function Board({ children, strokes, onChange, onStrokeEnd, disabled }: {
  children: ReactNode; strokes: Stroke[]; onChange: (s: Stroke[]) => void; onStrokeEnd?: (s: Stroke) => void; disabled?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0].c);
  const [drawOn, setDrawOn] = useState(true);
  const live = useRef<Stroke | null>(null);
  const [redo, setRedo] = useState<Stroke[]>([]);

  const paint = useCallback(() => {
    const cv = canvas.current; if (!cv) return;
    const r = cv.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const sx = cv.width / BOARD_W, sy = cv.height / BOARD_H;
    const all = live.current ? [...strokes, live.current] : strokes;
    for (const s of all) {
      if (!s.points.length) continue;
      ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
      ctx.globalAlpha = s.tool === 'marker' ? 0.35 : 1;
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width * sx; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * sx, y * sy) : ctx.moveTo(x * sx, y * sy)));
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] * sx + 0.1, s.points[0][1] * sy);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }, [strokes]);

  useEffect(() => { paint(); }, [paint]);
  useEffect(() => {
    const ro = new ResizeObserver(() => paint());
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [paint]);

  const pt = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * BOARD_W, ((e.clientY - r.top) / r.height) * BOARD_H];
  };
  const down = (e: React.PointerEvent) => {
    if (!drawOn || disabled) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    live.current = { id: `s${Date.now()}`, tool, color, width: tool === 'eraser' ? 18 : tool === 'marker' ? 12 : 3.5, points: [pt(e)], by: 'learner' };
    paint();
  };
  const move = (e: React.PointerEvent) => { if (live.current) { live.current.points.push(pt(e)); paint(); } };
  const up = () => {
    const s = live.current; if (!s) return;
    live.current = null; setRedo([]);
    onChange([...strokes, s]); onStrokeEnd?.(s);
  };
  const undo = () => { const last = strokes[strokes.length - 1]; if (!last) return; setRedo((r) => [...r, last]); onChange(strokes.slice(0, -1)); };
  const redoFn = () => { const s = redo[redo.length - 1]; if (!s) return; setRedo((r) => r.slice(0, -1)); onChange([...strokes, s]); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (e.key === 'y' || (e.key === 'Z' && e.shiftKey)) { e.preventDefault(); redoFn(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  return (
    <div className="board">
      <div className="board-tools" role="toolbar" aria-label="Board tools">
        <button aria-pressed={drawOn} onClick={() => setDrawOn((d) => !d)} title="When off, the board only shows the lesson picture">{drawOn ? '✏️ Drawing on' : '✋ Drawing off'}</button>
        {(['pen', 'marker', 'eraser'] as Tool[]).map((t) => (
          <button key={t} aria-pressed={tool === t} onClick={() => { setTool(t); setDrawOn(true); }}>{t === 'pen' ? 'Pen' : t === 'marker' ? 'Highlighter' : 'Eraser'}</button>
        ))}
        <span className="swatches">
          {COLORS.map((c) => <button key={c.c} className="swatch" aria-label={c.name} aria-pressed={color === c.c} style={{ background: c.c }} onClick={() => { setColor(c.c); if (tool === 'eraser') setTool('pen'); }} />)}
        </span>
        <button onClick={undo} disabled={!strokes.length} title="Undo (Ctrl+Z)">↶</button>
        <button onClick={redoFn} disabled={!redo.length} title="Redo (Ctrl+Y)">↷</button>
        <button onClick={() => { setRedo([]); onChange([]); }} disabled={!strokes.length}>Clear</button>
      </div>
      <div className="board-surface" ref={wrap}>
        {children}
        <canvas
          ref={canvas}
          className={`ink ${drawOn && !disabled ? 'drawing' : ''} tool-${tool}`}
          aria-label="Drawing board. Use a mouse, touchpad, pen or finger to draw."
          data-testid="board-canvas"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        />
      </div>
    </div>
  );
}
