/** Interactive infinite board: pan/zoom (mouse, wheel, pinch), learner tools, Sabi's pointer,
 * the light on the thing being explained, camera easing, a flat background the learner picks. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MessageCircleQuestion, Minus, Plus, Map as MapIcon, Maximize2 } from 'lucide-react';
import type { BoardObject, Camera, Rect } from './types';
import { hashSeed, union } from './types';
import { BoardScene, freehandPath } from './BoardScene';
import { SabiPointer, type PointerInput } from './SabiPointer';
import { patternOffset, patternStep, writeSweep, type PointerMood } from './pointer';
import { DEFAULT_BOARD_BG, type BoardBg } from '../lib/boards';
import './board.css';

export type Tool = 'select' | 'pan' | 'pen' | 'marker' | 'text' | 'eraser';
export interface CursorState { x: number; y: number; visible: boolean; drawing?: boolean; glideMs?: number; mode?: 'point' | 'draw' | 'write'; mood?: PointerMood }
/** Screen space the parent covers with its own overlays (px). The camera keeps content out of it. */
export interface BoardInsets { top?: number; right?: number; bottom?: number; left?: number }

interface Props {
  objects: BoardObject[];
  tool: Tool;
  readOnly?: boolean;
  /** static rendering clock for replay */
  staticT?: number;
  /** Where Sabi is: drawn as a small Sabi holding the pointing stick (or a pencil while drawing). */
  cursor: CursorState;
  /** Sabi's mouth moves while it points. */
  talking?: boolean;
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
  onView?: (view: Rect, cam: Camera, insets: { pad: number; top: number; bottom: number; left: number; right: number }) => void;
  renderTable?: (o: BoardObject) => ReactNode;
  renderTableStatic?: (o: BoardObject) => ReactNode;
  targetRect?: Rect | null;
  children?: ReactNode;
  /** Camera override (replay). */
  camera?: Camera;
  /** Board background id (`board-bg-<id>`). */
  bg?: BoardBg;
  /** Light this object (id). Without it, the block under Sabi's pointer is lit. */
  spot?: string | null;
  insets?: BoardInsets;
  /** Hide the zoom and map controls (the parent draws its own, or there is no room). */
  hideChrome?: boolean;
  /** Extra buttons shown at the top of the board's control column (for example the board tools). */
  controls?: ReactNode;
}

const MINZ = 0.3, MAXZ = 2.5;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
let LSEQ = 0;
/** World unit of each background pattern (null = no pattern). */
const BG_UNIT: Record<BoardBg, number | null> = { plain: null, grid: 32, lines: 36, blueprint: 32, chalkboard: 96, paper: 24, dots: 28 };

export function Board(p: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const camRef = useRef(cam); camRef.current = cam;
  const anim = useRef<number | null>(null);
  /** Where the running camera animation ends (so a second request can build on it). */
  const animTarget = useRef<Camera | null>(null);
  const [draft, setDraft] = useState<BoardObject | null>(null);
  const drag = useRef<{ kind: 'pan' | 'draw' | 'move' | 'erase'; sx: number; sy: number; cam: Camera; id?: string; ox?: number; oy?: number; moved?: boolean } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number; cam: Camera } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [textAt, setTextAt] = useState<{ x: number; y: number } | null>(null);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ins = { top: p.insets?.top ?? 0, right: p.insets?.right ?? 0, bottom: p.insets?.bottom ?? (size.h < 560 ? 70 : 150), left: p.insets?.left ?? 0 };
  const pad = size.w < 640 ? 10 : 40;
  const insRef = useRef(ins); insRef.current = ins;

  useLayoutEffect(() => {
    const el = host.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const view = useCallback((c: Camera = camRef.current): Rect => ({ x: c.x, y: c.y, w: size.w / c.zoom, h: size.h / c.zoom }), [size]);
  useEffect(() => { p.onView?.(view(cam), cam, { pad, ...insRef.current }); }, [cam, size, ins.top, ins.bottom, ins.left, ins.right]); // eslint-disable-line react-hooks/exhaustive-deps

  const animateTo = useCallback((target: Camera, ms = 420) => {
    if (anim.current) cancelAnimationFrame(anim.current);
    const from = camRef.current, t0 = performance.now();
    if (reduced || ms <= 0) { setCam(target); animTarget.current = null; return; }
    animTarget.current = target;
    const tick = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / ms));
      setCam({ x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, zoom: from.zoom + (target.zoom - from.zoom) * k });
      if (k < 1) anim.current = requestAnimationFrame(tick); else { anim.current = null; animTarget.current = null; }
    };
    anim.current = requestAnimationFrame(tick);
  }, [reduced]);

  /** Camera that shows rect r inside the free part of the board (outside the parent's overlays). */
  const fit = useCallback((r: Rect, maxZoom = 1.15) => {
    const i = insRef.current;
    const aw = size.w - i.left - i.right - pad * 2, ah = size.h - i.top - i.bottom - pad * 2;
    const z = Math.max(MINZ, Math.min(maxZoom, Math.min(aw / Math.max(1, r.w), ah / Math.max(1, r.h))));
    const cx = i.left + pad + aw / 2, cy = i.top + pad + ah / 2;
    return { zoom: z, x: r.x + r.w / 2 - cx / z, y: r.y + r.h / 2 - cy / z };
  }, [size, pad]);

  // Camera follows focus requests (only if the target is not already comfortably in view).
  useEffect(() => {
    if (!p.focus || p.camera) return;
    const c = camRef.current, i = insRef.current;
    const v = { x: c.x + i.left / c.zoom, y: c.y + i.top / c.zoom, w: (size.w - i.left - i.right) / c.zoom, h: (size.h - i.top - i.bottom) / c.zoom };
    const r = p.focus.rect;
    const comfy = r.x >= v.x + 16 && r.y >= v.y + 16 && r.x + r.w <= v.x + v.w - 16 && r.y + r.h <= v.y + v.h - 16 && c.zoom > 0.55;
    if (!comfy) animateTo(fit(r));
  }, [p.focus?.nonce, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (p.camera) setCam(p.camera); }, [p.camera]);

  // Keep Sabi in sight: when the pointer goes to something outside the free part of the board, slide
  // the camera just enough (same zoom), building on any camera move already running.
  useEffect(() => {
    if (!p.cursor.visible || p.camera || p.readOnly) return;
    const c = animTarget.current ?? camRef.current, i = insRef.current;
    const sx = (p.cursor.x - c.x) * c.zoom, sy = (p.cursor.y - c.y) * c.zoom;
    const mx = size.w < 640 ? 14 : 60;
    const left = i.left + mx, right = size.w - i.right - mx, top = i.top + 70, bottom = size.h - i.bottom - (size.w < 640 ? 60 : 150);
    if (right <= left || bottom <= top) return;
    const dx = sx < left ? sx - left : sx > right ? sx - right : 0;
    const dy = sy < top ? sy - top : sy > bottom ? sy - bottom : 0;
    if (dx || dy) animateTo({ ...c, x: c.x + dx / c.zoom, y: c.y + dy / c.zoom }, 420);
  }, [p.cursor.x, p.cursor.y, p.cursor.visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const toWorld = (cx: number, cy: number): [number, number] => {
    const b = host.current!.getBoundingClientRect();
    const c = camRef.current;
    return [c.x + (cx - b.left) / c.zoom, c.y + (cy - b.top) / c.zoom];
  };

  const zoomAt = (factor: number, cx?: number, cy?: number, base = camRef.current) => {
    const z = Math.max(MINZ, Math.min(MAXZ, base.zoom * factor));
    const b = host.current!.getBoundingClientRect();
    const px = cx ?? b.left + b.width / 2, py = cy ?? b.top + b.height / 2;
    const wx = base.x + (px - b.left) / base.zoom, wy = base.y + (py - b.top) / base.zoom;
    setCam({ zoom: z, x: wx - (px - b.left) / z, y: wy - (py - b.top) / z });
  };

  useEffect(() => {
    const el = host.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.no-board')) return;
      e.preventDefault();
      if (anim.current) { cancelAnimationFrame(anim.current); anim.current = null; }
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY);
      else { const c = camRef.current; setCam({ ...c, x: c.x + e.deltaX / c.zoom, y: c.y + e.deltaY / c.zoom }); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('input,textarea,select,button,[contenteditable]')) { setSpaceDown(true); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpaceDown(false); };
    addEventListener('keydown', down); addEventListener('keyup', up);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); };
  }, []);

  const hitLearner = (wx: number, wy: number, r = 10) => [...p.objects].reverse().find((o) => {
    if (o.author !== 'learner') return false;
    if (o.kind === 'freehand') return (o.points ?? []).some(([x, y]) => Math.hypot(x - wx, y - wy) < r + (o.tool === 'marker' ? 9 : 3));
    return wx >= o.x - r && wx <= o.x + o.w + r && wy >= o.y - r && wy <= o.y + o.h + r;
  });
  const hitAny = (wx: number, wy: number) => [...p.objects].reverse().find((o) => o.kind !== 'table' && o.block?.type !== 'frame' && wx >= o.x - 6 && wx <= o.x + o.w + 6 && wy >= o.y - 6 && wy <= o.y + o.h + 6);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-board, foreignObject, .quiz-opt')) return;
    p.onInteract?.();
    if (anim.current) { cancelAnimationFrame(anim.current); anim.current = null; }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size === 2) {
      // second finger: pinch to zoom; drop whatever the first finger started
      const [a, b] = [...touches.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam: camRef.current };
      drag.current = null; setDraft(null);
      return;
    }
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const panning = p.tool === 'pan' || spaceDown || e.button === 1 || p.readOnly;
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
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pz = pinch.current;
    if (pz && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const z = Math.max(MINZ, Math.min(MAXZ, pz.cam.zoom * d / Math.max(1, pz.d)));
      const r = host.current!.getBoundingClientRect();
      const wx = pz.cam.x + (pz.mx - r.left) / pz.cam.zoom, wy = pz.cam.y + (pz.my - r.top) / pz.cam.zoom;
      setCam({ zoom: z, x: wx - (mx - r.left) / z, y: wy - (my - r.top) / z });
      return;
    }
    const dr = drag.current; if (!dr) return;
    const c = dr.cam;
    if (dr.kind === 'pan') { setCam({ ...camRef.current, x: c.x - (e.clientX - dr.sx) / c.zoom, y: c.y - (e.clientY - dr.sy) / c.zoom }); return; }
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    if (dr.kind === 'draw') {
      setDraft((o) => {
        if (!o) return o;
        const pts = [...(o.points ?? []), [wx, wy] as [number, number]];
        const now = performance.now();
        if (now - lastSent.current > 80) { lastSent.current = now; p.onStrokeProgress?.(o.id, pts); }
        return { ...o, points: pts };
      });
    } else if (dr.kind === 'erase') { const h = hitLearner(wx, wy, 14); if (h) p.onLearnerRemove?.(h.id); }
    else if (dr.kind === 'move' && dr.id) {
      const dx = (e.clientX - dr.sx) / c.zoom, dy = (e.clientY - dr.sy) / c.zoom;
      dr.moved = true;
      const o = p.objects.find((x) => x.id === dr.id);
      if (o) p.onLearnerUpdate?.(o.id, { x: dr.ox! + dx, y: dr.oy! + dy, ...(o.points ? { points: o.points.map(([x, y]) => [x + dx - (o.x - dr.ox!), y + dy - (o.y - dr.oy!)] as [number, number]) } : {}) });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) { if (touches.current.size < 2) pinch.current = null; drag.current = null; return; }
    const dr = drag.current; drag.current = null;
    if (dr?.kind === 'draw' && draft) {
      const pts = draft.points ?? [];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const done: BoardObject = { ...draft, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(1, Math.max(...xs) - Math.min(...xs)), h: Math.max(1, Math.max(...ys) - Math.min(...ys)) };
      setDraft(null);
      if (pts.length > 1) p.onLearnerAdd?.(done);
    }
  };

  const sel = p.selected ? p.objects.find((o) => o.id === p.selected) : null;
  const toScreenXY = (x: number, y: number) => [(x - cam.x) * cam.zoom, (y - cam.y) * cam.zoom];
  const bounds = union(p.objects.map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h })));
  const v = view();
  const mm = union([bounds, v]);
  const mmScale = Math.min(180 / mm.w, 110 / mm.h);
  const cursorStyle = p.readOnly ? 'grab' : spaceDown || p.tool === 'pan' ? 'grab' : p.tool === 'pen' || p.tool === 'marker' ? 'crosshair' : p.tool === 'eraser' ? 'cell' : p.tool === 'text' ? 'text' : 'default';

  // flat background pattern: a layer moved with transform only, its step doubling as you zoom out
  const bg = p.bg ?? DEFAULT_BOARD_BG;
  const unit = BG_UNIT[bg] ?? null;
  const step = unit ? patternStep(unit, cam.zoom) : 0;
  const off = unit ? patternOffset(cam, step * 4) : { x: 0, y: 0 };

  // the light: an explicit spot, else the block under Sabi's pointer
  const mode = p.cursor.mode ?? (p.cursor.drawing ? 'draw' : 'point');
  const pointer: PointerInput = { x: p.cursor.x, y: p.cursor.y, visible: p.cursor.visible, mode, mood: p.cursor.mood, sweep: mode === 'write' && p.cursor.visible && p.staticT == null ? writeSweep(p.objects, p.cursor.x, p.cursor.y) : null };
  // an explicit light only (for example a note picked in the sidebar): a flat tint, no outline
  const spot = p.spot ? p.objects.find((o) => o.id === p.spot) : null;
  const spotR = spot ? 28 : 0;
  const spotPad = 10;
  const narrow = size.w < 640;

  return (
    <div ref={host} className={`sb-board board-bg-${bg} ${p.readOnly ? 'readonly' : ''}`} data-tool={p.tool} style={{ cursor: cursorStyle }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      {unit && <div className="sb-bg-pattern" aria-hidden style={{ '--s': `${step}px`, width: `calc(100% + ${step * 4}px)`, height: `calc(100% + ${step * 4}px)`, transform: `translate3d(${off.x}px, ${off.y}px, 0)` } as React.CSSProperties} />}
      <svg className="board-svg" width={size.w} height={size.h} role="img" aria-label="Lesson board">
        <g transform={`scale(${cam.zoom}) translate(${-cam.x} ${-cam.y})`}>
          {p.targetRect && !p.readOnly && <rect className="sb-target" x={p.targetRect.x - 10} y={p.targetRect.y - 10} width={p.targetRect.w + 20} height={p.targetRect.h + 20} rx={14} vectorEffect="non-scaling-stroke" />}
          {spot && <rect key={spot.id} className="sb-spot" x={spot.x - spotPad} y={spot.y - spotPad} width={spot.w + spotPad * 2} height={spot.h + spotPad * 2} rx={spotR} />}
          <BoardScene objects={p.objects} mode={p.staticT != null ? 'static' : 'live'} t={p.staticT} selected={p.selected} onQuizPick={p.readOnly ? undefined : p.onQuizPick} renderTable={p.renderTable} renderTableStatic={p.renderTableStatic} />
          {draft && <path d={freehandPath(draft.points ?? [], draft.tool === 'marker' ? 18 : 4, false)} fill={draft.tool === 'marker' ? 'color-mix(in srgb, var(--c-yellow) 40%, transparent)' : 'var(--text)'} />}
          {textAt && <foreignObject x={textAt.x} y={textAt.y - 22} width={300} height={48}>
            <input autoFocus className="sb-text-input" placeholder="Type, then Enter" aria-label="Text on board"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                  const text = e.currentTarget.value.trim().slice(0, 80), id = `l-text-${Date.now()}`;
                  p.onLearnerAdd?.({ id, kind: 'text', x: textAt.x, y: textAt.y - 22, w: Math.max(40, text.length * 11), h: 32, text, lines: [text], fontSize: 22, tone: 'blue', author: 'learner', createdAt: Date.now(), seed: hashSeed(id) });
                  setTextAt(null);
                } else if (e.key === 'Escape') setTextAt(null);
              }} onBlur={() => setTextAt(null)} />
          </foreignObject>}
        </g>
      </svg>
      <SabiPointer pointer={pointer} cam={cam} boardW={size.w} talking={!!p.talking} />

      {sel && !p.readOnly && p.onAskAbout && (() => {
        const [sx, sy] = toScreenXY(sel.x + sel.w / 2, sel.y);
        return <button className="sb-askchip no-board" style={{ left: Math.max(8, Math.min(size.w - 200, sx - 95)), top: Math.max(8, sy - 54) }} onClick={() => p.onAskAbout?.(sel)}>
          <MessageCircleQuestion size={16} aria-hidden /> Ask Sabi about this
        </button>;
      })()}

      {!p.hideChrome && (narrow
        ? <div className="sb-zoom no-board solo" style={{ bottom: ins.bottom + 10, right: ins.right + 10 }}>
            <button onClick={() => animateTo(fit(bounds, 1))} aria-label="Fit board" title="Fit board"><Maximize2 size={15} /></button>
          </div>
        : <div className="sb-zoom no-board" role="group" aria-label="Board controls" style={{ bottom: ins.bottom + 12, right: ins.right + 12 }}>
            {p.controls}{p.controls && <span className="sb-zoom-sep" aria-hidden />}
            <button onClick={() => zoomAt(1.2)} aria-label="Zoom in" title="Zoom in"><Plus size={16} /></button>
            <button className="sb-zoom-val" onClick={() => animateTo(fit(bounds, 1))} aria-label="Fit board" title="Fit board">{Math.round(cam.zoom * 100)}%</button>
            <button onClick={() => zoomAt(1 / 1.2)} aria-label="Zoom out" title="Zoom out"><Minus size={16} /></button>
            <button className={mapOpen ? 'on' : ''} onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen} aria-label="Map" title="Map"><MapIcon size={15} /></button>
          </div>)}
      {!p.hideChrome && mapOpen && !narrow && <svg width={200} height={124} className="sb-map no-board" style={{ bottom: ins.bottom + 12, right: ins.right + 64 }} onPointerDown={(e) => {
        const b = (e.currentTarget as SVGElement).getBoundingClientRect();
        const wx = mm.x + (e.clientX - b.left - 10) / mmScale, wy = mm.y + (e.clientY - b.top - 7) / mmScale;
        animateTo({ ...cam, x: wx - v.w / 2, y: wy - v.h / 2 }, 300);
      }} aria-label="Board map">
        <g transform={`translate(10 7) scale(${mmScale}) translate(${-mm.x} ${-mm.y})`}>
          {p.objects.filter((o) => o.kind !== 'freehand' && o.block?.type !== 'note' && o.block?.type !== 'edge' && o.block?.type !== 'frame').map((o) => <rect key={o.id} x={o.x} y={o.y} width={o.w} height={o.h} rx={8} className={`sb-mm-obj ${o.block?.type ?? o.author}`} />)}
          <rect x={v.x} y={v.y} width={v.w} height={v.h} className="sb-mm-view" rx={12} />
        </g>
      </svg>}
      {p.children}
    </div>
  );
}
