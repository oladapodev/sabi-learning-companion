/** Interactive infinite board: pan/zoom viewport, learner tools, Sabi cursor, camera easing. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MessageCircleQuestion, Minus, Plus, Map as MapIcon, ChevronUp, ChevronDown } from 'lucide-react';
import type { BoardObject, Camera, Rect } from './types';
import { hashSeed, union } from './types';
import { BoardScene, freehandPath } from './BoardScene';

export type Tool = 'select' | 'pan' | 'pen' | 'marker' | 'text' | 'eraser';
export interface CursorState { x: number; y: number; visible: boolean; drawing?: boolean; glideMs?: number }

interface Props {
  objects: BoardObject[];
  tool: Tool;
  readOnly?: boolean;
  /** static rendering clock for replay */
  staticT?: number;
  cursor: CursorState;
  focus: { rect: Rect; nonce: number } | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onLearnerAdd?: (o: BoardObject) => void;
  onLearnerUpdate?: (id: string, patch: Partial<BoardObject>) => void;
  onLearnerRemove?: (id: string) => void;
  onStrokeProgress?: (id: string, points: Array<[number, number]>) => void;
  onQuizPick?: (quizId: string, optionId: string) => void;
  onAskAbout?: (o: BoardObject) => void;
  onInteract?: () => void;
  onView?: (view: Rect, cam: Camera) => void;
  renderTable?: (o: BoardObject) => ReactNode;
  renderTableStatic?: (o: BoardObject) => ReactNode;
  targetRect?: Rect | null;
  children?: ReactNode;
  /** Camera override (replay). */
  camera?: Camera;
}

const MINZ = 0.3, MAXZ = 2.5;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
let LSEQ = 0;

export function Board(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const camRef = useRef(cam); camRef.current = cam;
  const anim = useRef<number | null>(null);
  const [draft, setDraft] = useState<BoardObject | null>(null);
  const drag = useRef<{ kind: 'pan' | 'draw' | 'move' | 'erase'; sx: number; sy: number; cam: Camera; id?: string; ox?: number; oy?: number; moved?: boolean } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [textAt, setTextAt] = useState<{ x: number; y: number } | null>(null);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  useLayoutEffect(() => {
    const el = host.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const view = useCallback((c: Camera = camRef.current): Rect => ({ x: c.x, y: c.y, w: size.w / c.zoom, h: size.h / c.zoom }), [size]);
  useEffect(() => { p.onView?.(view(cam), cam); }, [cam, size]); // eslint-disable-line react-hooks/exhaustive-deps

  const animateTo = useCallback((target: Camera, ms = 400) => {
    if (anim.current) cancelAnimationFrame(anim.current);
    const from = camRef.current, t0 = performance.now();
    if (reduced || ms <= 0) { setCam(target); return; }
    const tick = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / ms));
      setCam({ x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, zoom: from.zoom + (target.zoom - from.zoom) * k });
      if (k < 1) anim.current = requestAnimationFrame(tick); else anim.current = null;
    };
    anim.current = requestAnimationFrame(tick);
  }, [reduced]);

  const fit = useCallback((r: Rect, maxZoom = 1.15) => {
    const pad = 72;
    // Reserve lower canvas chrome for captions/tools, not explanatory ink.
    const footer = 150;
    const z = Math.max(MINZ, Math.min(maxZoom, Math.min((size.w - pad * 2) / r.w, (size.h - pad * 2 - footer) / r.h)));
    return { zoom: z, x: r.x + r.w / 2 - size.w / z / 2, y: r.y + r.h / 2 - (size.h - footer) / z / 2 };
  }, [size]);

  // Camera follows focus requests (only if the target is not already comfortably in view).
  useEffect(() => {
    if (!p.focus || p.camera) return;
    const v = view();
    const r = p.focus.rect;
    const comfy = r.x >= v.x + 24 && r.y >= v.y + 24 && r.x + r.w <= v.x + v.w - 24 && r.y + r.h <= v.y + v.h - 110 && camRef.current.zoom > 0.55;
    if (!comfy) animateTo(fit(r));
  }, [p.focus?.nonce, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (p.camera) setCam(p.camera); }, [p.camera]);

  const toWorld = (cx: number, cy: number): [number, number] => {
    const b = host.current!.getBoundingClientRect();
    const c = camRef.current;
    return [c.x + (cx - b.left) / c.zoom, c.y + (cy - b.top) / c.zoom];
  };

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const c = camRef.current;
    const z = Math.max(MINZ, Math.min(MAXZ, c.zoom * factor));
    const b = host.current!.getBoundingClientRect();
    const px = cx ?? b.left + b.width / 2, py = cy ?? b.top + b.height / 2;
    const [wx, wy] = toWorld(px, py);
    setCam({ zoom: z, x: wx - (px - b.left) / z, y: wy - (py - b.top) / z });
  };

  useEffect(() => {
    const el = host.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (anim.current) { cancelAnimationFrame(anim.current); anim.current = null; }
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY);
      else { const c = camRef.current; setCam({ ...c, x: c.x + e.deltaX / c.zoom, y: c.y + e.deltaY / c.zoom }); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('input,textarea,[contenteditable]')) { setSpaceDown(true); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpaceDown(false); };
    addEventListener('keydown', down); addEventListener('keyup', up);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); };
  }, []);

  const hitLearner = (wx: number, wy: number, r = 10) => [...p.objects].reverse().find((o) => {
    if (o.author !== 'learner') return false;
    if (o.kind === 'freehand') return (o.points ?? []).some(([x, y]) => Math.hypot(x - wx, y - wy) < r + (o.tool === 'marker' ? 9 : 3));
    return wx >= o.x - r && wx <= o.x + o.w + r && wy >= o.y - r && wy <= o.y + o.h + r;
  });
  const hitAny = (wx: number, wy: number) => [...p.objects].reverse().find((o) => o.kind !== 'table' && wx >= o.x - 6 && wx <= o.x + o.w + 6 && wy >= o.y - 6 && wy <= o.y + o.h + 6);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-board, foreignObject, .quiz-opt')) return;
    p.onInteract?.();
    if (anim.current) { cancelAnimationFrame(anim.current); anim.current = null; }
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const panning = p.tool === 'pan' || spaceDown || e.button === 1 || p.readOnly;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (panning) { drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current }; return; }
    if (p.tool === 'pen' || p.tool === 'marker') {
      const id = `l-ink-${Date.now()}-${++LSEQ}`;
      setDraft({ id, kind: 'freehand', x: wx, y: wy, w: 1, h: 1, points: [[wx, wy]], tool: p.tool, author: 'learner', createdAt: Date.now(), seed: hashSeed(id), tone: 'ink' });
      drag.current = { kind: 'draw', sx: e.clientX, sy: e.clientY, cam: camRef.current, id };
      return;
    }
    if (p.tool === 'eraser') { drag.current = { kind: 'erase', sx: e.clientX, sy: e.clientY, cam: camRef.current }; const h = hitLearner(wx, wy); if (h) p.onLearnerRemove?.(h.id); return; }
    if (p.tool === 'text') { setTextAt({ x: wx, y: wy }); return; }
    // select
    const h = hitAny(wx, wy);
    p.onSelect(h?.id ?? null);
    if (h && h.author === 'learner' && !h.locked) drag.current = { kind: 'move', sx: e.clientX, sy: e.clientY, cam: camRef.current, id: h.id, ox: h.x, oy: h.y };
    else drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camRef.current };
  };
  const lastSent = useRef(0);
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const c = d.cam;
    if (d.kind === 'pan') { setCam({ ...camRef.current, x: c.x - (e.clientX - d.sx) / c.zoom, y: c.y - (e.clientY - d.sy) / c.zoom }); return; }
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    if (d.kind === 'draw') {
      setDraft((o) => {
        if (!o) return o;
        const pts = [...(o.points ?? []), [wx, wy] as [number, number]];
        const now = performance.now();
        if (now - lastSent.current > 80) { lastSent.current = now; p.onStrokeProgress?.(o.id, pts); }
        return { ...o, points: pts };
      });
    } else if (d.kind === 'erase') { const h = hitLearner(wx, wy, 14); if (h) p.onLearnerRemove?.(h.id); }
    else if (d.kind === 'move' && d.id) {
      const dx = (e.clientX - d.sx) / c.zoom, dy = (e.clientY - d.sy) / c.zoom;
      d.moved = true;
      const o = p.objects.find((x) => x.id === d.id);
      if (o) p.onLearnerUpdate?.(o.id, { x: d.ox! + dx, y: d.oy! + dy, ...(o.points ? { points: o.points.map(([x, y]) => [x + dx - (o.x - d.ox!), y + dy - (o.y - d.oy!)] as [number, number]) } : {}) });
    }
  };
  const onPointerUp = () => {
    const d = drag.current; drag.current = null;
    if (d?.kind === 'draw' && draft) {
      const pts = draft.points ?? [];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const done: BoardObject = { ...draft, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(1, Math.max(...xs) - Math.min(...xs)), h: Math.max(1, Math.max(...ys) - Math.min(...ys)) };
      setDraft(null);
      if (pts.length > 1) p.onLearnerAdd?.(done);
    }
  };

  const sel = p.selected ? p.objects.find((o) => o.id === p.selected) : null;
  const toScreen = (x: number, y: number) => [(x - cam.x) * cam.zoom, (y - cam.y) * cam.zoom];
  const bounds = union(p.objects.map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h })));
  const v = view();
  const mm = union([bounds, v]);
  const mmScale = Math.min(180 / mm.w, 110 / mm.h);
  const dotGap = 24 * cam.zoom;
  const cursorStyle = p.readOnly ? 'default' : spaceDown || p.tool === 'pan' ? (drag.current?.kind === 'pan' ? 'grabbing' : 'grab') : p.tool === 'pen' || p.tool === 'marker' ? 'crosshair' : p.tool === 'eraser' ? 'cell' : p.tool === 'text' ? 'text' : 'default';

  return (
    <div ref={host} className={`board ${p.readOnly ? 'readonly' : ''}`} data-tool={p.tool}
      style={{ backgroundSize: `${dotGap}px ${dotGap}px`, backgroundPosition: `${-cam.x * cam.zoom}px ${-cam.y * cam.zoom}px`, cursor: cursorStyle }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <svg className="board-svg" width={size.w} height={size.h} role="img" aria-label="Lesson board">
        <g transform={`scale(${cam.zoom}) translate(${-cam.x} ${-cam.y})`}>
          {p.targetRect && !p.readOnly && <rect className="target-glow" x={p.targetRect.x - 10} y={p.targetRect.y - 10} width={p.targetRect.w + 20} height={p.targetRect.h + 20} rx={14} />}
          <BoardScene objects={p.objects} mode={p.staticT != null ? 'static' : 'live'} t={p.staticT} selected={p.selected} onQuizPick={p.readOnly ? undefined : p.onQuizPick} renderTable={p.renderTable} renderTableStatic={p.renderTableStatic} />
          {draft && <path d={freehandPath(draft.points ?? [], draft.tool === 'marker' ? 18 : 4, false)} fill={draft.tool === 'marker' ? 'color-mix(in srgb, var(--amber) 38%, transparent)' : 'var(--ink)'} />}
          {textAt && <foreignObject x={textAt.x} y={textAt.y - 22} width={300} height={48}>
            <input autoFocus className="board-text-input" placeholder="Type, then Enter" aria-label="Text on board"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                  const text = e.currentTarget.value.trim().slice(0, 80), id = `l-text-${Date.now()}`;
                  p.onLearnerAdd?.({ id, kind: 'text', x: textAt.x, y: textAt.y - 22, w: Math.max(40, text.length * 11), h: 32, text, lines: [text], fontSize: 22, tone: 'blue', author: 'learner', createdAt: Date.now(), seed: hashSeed(id) });
                  setTextAt(null);
                } else if (e.key === 'Escape') setTextAt(null);
              }} onBlur={() => setTextAt(null)} />
          </foreignObject>}
          <g className={`sabi-cursor ${p.cursor.visible ? '' : 'hidden'} ${p.cursor.drawing ? 'drawing' : ''}`}
            style={{ transform: `translate(${p.cursor.x}px, ${p.cursor.y}px) scale(${1 / cam.zoom})`, transitionDuration: `${p.cursor.glideMs ?? 420}ms` }} aria-hidden>
            <path d="M0 0 L0 22 L6 16.5 L10.5 26 L14 24.4 L9.6 15.2 L17 15 Z" className="cur-arrow" />
            <g transform="translate(16 22)"><rect width="48" height="22" rx="11" className="cur-tag" /><text x="24" y="15.5" textAnchor="middle" className="cur-label">Sabi</text></g>
          </g>
        </g>
      </svg>

      {sel && !p.readOnly && (() => {
        const [sx, sy] = toScreen(sel.x + sel.w / 2, sel.y);
        return <button className="ask-chip no-board" style={{ left: Math.max(8, Math.min(size.w - 190, sx - 90)), top: Math.max(8, sy - 52) }} onClick={() => p.onAskAbout?.(sel)}>
          <MessageCircleQuestion size={16} aria-hidden /> Ask Sabi about this
        </button>;
      })()}

      <div className="zoom-ctl no-board" role="group" aria-label="Zoom">
        <button onClick={() => zoomAt(1 / 1.2)} aria-label="Zoom out" title="Zoom out"><Minus size={16} /></button>
        <button className="zoom-val num" onClick={() => animateTo(fit(bounds, 1))} title="Fit board">{Math.round(cam.zoom * 100)}%</button>
        <button onClick={() => zoomAt(1.2)} aria-label="Zoom in" title="Zoom in"><Plus size={16} /></button>
      </div>
      <div className={`minimap no-board ${mapOpen ? 'open' : ''}`}>
        <button className="map-btn" onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen}><MapIcon size={15} aria-hidden /> Map {mapOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
        {mapOpen && <svg width={200} height={124} className="map-svg" onPointerDown={(e) => {
          const b = (e.currentTarget as SVGElement).getBoundingClientRect();
          const wx = mm.x + (e.clientX - b.left - 10) / mmScale, wy = mm.y + (e.clientY - b.top - 7) / mmScale;
          animateTo({ ...cam, x: wx - v.w / 2, y: wy - v.h / 2 }, 300);
        }}>
          <g transform={`translate(10 7) scale(${mmScale}) translate(${-mm.x} ${-mm.y})`}>
            {p.objects.filter((o) => o.kind !== 'freehand').map((o) => <rect key={o.id} x={o.x} y={o.y} width={o.w} height={o.h} className={`mm-obj ${o.author}`} />)}
            <rect x={v.x} y={v.y} width={v.w} height={v.h} className="mm-view" />
          </g>
        </svg>}
      </div>
      {p.children}
    </div>
  );
}
