/** Sabi's pointer: a small Sabi holding the pointing stick. The lit tip sits exactly on the world point
 * (or the pencil nib, while drawing or writing). Constant size at any zoom, glides between targets by
 * transform only, and turns around when it would leave the board. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sabi } from '../app/Sabi';
import type { Camera } from './types';
import { anchorOf, pointerFlip, pointerSize, toScreen, travelMs, type PointerMood, type PointerPose } from './pointer';
import type { PersonaState } from '../app/Sabi';

export interface PointerInput { x: number; y: number; visible: boolean; mode: PointerPose; mood?: PointerMood;
  /** While writing: after arriving, the pencil follows the line being written (world units, ms). */
  sweep?: { dx: number; ms: number; delay: number } | null }

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function SabiPointer({ pointer, cam, boardW, talking }: { pointer: PointerInput; cam: Camera; boardW: number; talking: boolean }) {
  const outer = useRef<HTMLDivElement>(null);
  const world = useRef({ x: pointer.x, y: pointer.y });
  const camRef = useRef(cam); camRef.current = cam;
  const raf = useRef(0);
  const shown = useRef(false);
  const size = pointerSize(boardW);
  const [flip, setFlip] = useState(false);
  const flipRef = useRef(flip); flipRef.current = flip;
  const mode = pointer.mode;
  const modeRef = useRef(mode); modeRef.current = mode;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Write the screen position for the current world point and camera. No layout reads. */
  const place = () => {
    const el = outer.current; if (!el) return;
    const s = toScreen(world.current.x, world.current.y, camRef.current);
    el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
    const f = pointerFlip(s.x, modeRef.current, size, boardW);
    if (f !== flipRef.current) { flipRef.current = f; setFlip(f); }
  };

  // glide to a new target (jump if it was hidden, so it never flies in from an old place)
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    const to = { x: pointer.x, y: pointer.y };
    const sweep = pointer.sweep && pointer.visible && !reduced ? pointer.sweep : null;
    // after arriving: follow the line being written, at the speed it is written
    const follow = (t0: number) => {
      if (!sweep) return;
      const tick = (now: number) => {
        const k = Math.min(1, Math.max(0, (now - t0 - sweep.delay) / Math.max(1, sweep.ms)));
        world.current = { x: to.x + sweep.dx * k, y: to.y };
        place();
        if (k < 1) raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    };
    if (!pointer.visible || !shown.current || reduced) { world.current = to; shown.current = pointer.visible; place(); follow(performance.now()); return () => cancelAnimationFrame(raf.current); }
    const from = { ...world.current };
    const dist = Math.hypot(to.x - from.x, to.y - from.y) * camRef.current.zoom;
    const ms = travelMs(dist);
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = easeInOut(Math.min(1, (now - t0) / ms));
      world.current = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      place();
      if (k < 1) raf.current = requestAnimationFrame(tick); else follow(t0);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [pointer.x, pointer.y, pointer.visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sabi's mouth moves while it talks and points (persona.css reads data-talking)
  useEffect(() => { const el = outer.current?.querySelector('.sabi-persona'); if (el) el.toggleAttribute('data-talking', talking); }, [talking, mode]);
  // follow the camera
  useLayoutEffect(place, [cam.x, cam.y, cam.zoom, boardW, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // drawing and writing hold the pencil; pointing holds the stick; other moods show the face of the moment
  const mood = pointer.mood;
  const face: PersonaState = mode !== 'point' ? 'drawing' : mood === 'yourTurn' || mood === 'celebrate' || mood === 'oops' || mood === 'thinking' ? mood : 'pointing';
  const a = anchorOf(mode);
  const ax = a.x * size, ay = a.y * size;
  return <div ref={outer} className={`sb-ptr ${pointer.visible ? 'on' : ''}`} aria-hidden data-mode={mode} data-mood={mood ?? ''} data-tx={Math.round(pointer.x)} data-ty={Math.round(pointer.y)}>
    <div className="sb-ptr-show">
      <div className="sb-ptr-rig" style={{ left: -ax, top: -ay, width: size, height: size, transformOrigin: `${ax}px ${ay}px`, transform: flip ? 'scaleX(-1)' : undefined }}>
        <Sabi state={face} size={size} />
      </div>
    </div>
  </div>;
}
