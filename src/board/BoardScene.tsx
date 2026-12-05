/** Pure SVG rendering of board objects. Used live (CSS draw-in animation) and for replay/export
 *  (static mode: progress computed from the replay clock, no CSS animation, no foreignObject). */
import { memo, useSyncExternalStore, type ReactNode } from 'react';
import { getStroke } from 'perfect-freehand';
import type { BoardObject } from './types';
import { DiagramIcon } from './DiagramIcon';
import { TeachingVisual } from './TeachingVisual';
import { MOTION_ASSETS } from '../../shared/assets.mjs';
import { roughPaths, TONE } from './rough';
import { ClassBlockView, ClassDefs } from './ClassBlock';
import './diagram.css';

export function freehandPath(points: Array<[number, number]>, size: number, last = true): string {
  const s = getStroke(points, { size, thinning: 0.55, smoothing: 0.6, streamline: 0.45, last, simulatePressure: true });
  if (!s.length) return '';
  const d = s.reduce<(string | number)[]>((acc, [x0, y0], i, arr) => {
    const [x1, y1] = arr[(i + 1) % arr.length];
    acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    return acc;
  }, ['M', ...s[0], 'Q']);
  d.push('Z');
  return d.map((v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)).join(' ');
}

export interface SceneProps {
  objects: BoardObject[];
  /** static: render the drawing progress for time `t` (ms, same clock as createdAt). */
  mode: 'live' | 'static';
  t?: number;
  selected?: string | null;
  focusId?: string | null;
  onQuizPick?: (quizId: string, optionId: string) => void;
  /** Live renderer for the interactive sales-book table. */
  renderTable?: (o: BoardObject) => ReactNode;
  /** Static renderer for the table (replay/export). */
  renderTableStatic?: (o: BoardObject) => ReactNode;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const reducedMotion = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');
const subscribeMotion = (notify: () => void) => { reducedMotion?.addEventListener('change',notify); return () => reducedMotion?.removeEventListener('change',notify); };
const motionSnapshot = () => reducedMotion?.matches ?? false;

function progressOf(o: BoardObject, mode: 'live' | 'static', t?: number): number {
  if (!o.drawMs) return 1;
  if (mode === 'live') return 1;
  return clamp01(((t ?? Infinity) - o.createdAt) / o.drawMs);
}

const TextLines = ({ o, x, y, size, color, anchor = 'start', weight = 400 }: { o: BoardObject; x: number; y: number; size: number; color: string; anchor?: 'start' | 'middle'; weight?: number }) => (
  <text className="hand" x={x} y={y} fontSize={size} fill={color} textAnchor={anchor} fontWeight={weight}>
    {(o.lines ?? [o.text ?? '']).map((l, i) => <tspan key={i} x={x} dy={i === 0 ? 0 : size * 1.3}>{l}</tspan>)}
  </text>
);

function ObjectView({ o, mode, t, selected, onQuizPick, renderTable, renderTableStatic }: { o: BoardObject } & Omit<SceneProps, 'objects'>) {
  const reduced = useSyncExternalStore(subscribeMotion,motionSnapshot,() => true);
  const p = progressOf(o, mode, t);
  if (p <= 0) return null;
  if (o.kind === 'block' && o.block) return <ClassBlockView o={o} mode={mode} p={p} onQuizPick={onQuizPick} reduced={reduced} />;
  const animating = mode === 'live' && !!o.drawMs;
  const dur = `${o.drawMs ?? 0}ms`;
  const paths = roughPaths(o);
  const color = TONE[o.tone ?? 'ink'];
  const strokeStyle = mode === 'static' && p < 1 ? { strokeDasharray: 1, strokeDashoffset: 1 - p } : undefined;
  const reveal = mode === 'static' ? (p < 1 ? { clipPath: `inset(0 ${Math.round((1 - p) * 100)}% 0 0)` } : undefined) : undefined;

  const outline = paths.map((r, i) => (
    <path key={i} d={r.d} stroke={r.stroke} strokeWidth={r.width} fill={r.fill ?? 'none'}
      pathLength={r.kind === 'stroke' ? 1 : undefined}
      className={r.kind === 'stroke' ? (animating ? 'rs draw' : 'rs') : animating ? 'rf fade' : 'rf'}
      style={{ ...(animating ? { animationDuration: dur } : {}), ...(r.kind === 'stroke' ? strokeStyle : mode === 'static' && p < 1 ? { opacity: p } : undefined) }}
      strokeLinecap="round" strokeLinejoin="round" />
  ));
  const textAnim = animating ? { animationDuration: dur, animationDelay: `${Math.round((o.drawMs ?? 0) * 0.3)}ms` } : undefined;
  const sel = selected === o.id ? <rect className="sel-ring" x={o.x - 6} y={o.y - 6} width={o.w + 12} height={o.h + 12} rx={8} /> : null;

  if(o.boundary)return <g data-id={o.id}><rect x={o.x} y={o.y} width={o.w} height={o.h} rx={18} fill="none" stroke="var(--muted)" strokeDasharray="7 6" strokeWidth={1.5}/><text className="hand" x={o.x+16} y={o.y+28} fontSize={20} fill="var(--muted)">{o.text}</text></g>;
  if (o.detailLines && (o.visual || o.brand || o.code || o.motion)) {
    const motion = o.motion ? MOTION_ASSETS[o.motion] : null;
    const headingY = o.code ? o.y + 30 : o.y + 175;
    return <g data-id={o.id} data-author={o.author} className="diagram-entity illustrated-entity" color={color}>
      {sel}
      {o.code ? <>
        <rect x={o.x} y={o.y} width={o.w} height={o.h} rx={10} fill="var(--surface)" stroke="var(--line)"/>
        <path d={`M${o.x} ${o.y+46}h${o.w}`} stroke="var(--line)"/>
        <text className="hand" x={o.x+18} y={headingY} fontSize={22} fill="var(--ink)">{o.text}</text>
        <g className={animating?'diagram-ink':''} style={{...textAnim,...reveal}}>
          {o.code.split('\n').map((line,i)=><text key={i} x={o.x+16} y={o.y+74+i*23} fontSize={Math.min(16,(o.w-32)/Math.max(1,line.length)/0.61)} fontFamily="ui-monospace, monospace" fill={line.startsWith('+')?'var(--primary)':line.startsWith('-')?'var(--red)':'var(--ink)'} xmlSpace="preserve">{line}</text>)}
        </g>
        <text x={o.x+16} y={o.y+o.h-14} fontSize={13} fill="var(--muted)">Example only · not executed</text>
      </> : motion ? <>
        <image className="lesson-motion" href={mode==='static'||reduced?motion.poster:motion.src} x={o.x} y={o.y} width={o.w} height={163} role="img" aria-label={motion.label}/>
        {mode==='live'&&<image className="lesson-motion-poster" href={motion.poster} x={o.x} y={o.y} width={o.w} height={163}/>}
        <text className="hand" x={o.x+o.w/2} y={o.y+192} fontSize={23} textAnchor="middle" fill="var(--ink)">{o.text}</text>
        <text x={o.x+o.w/2} y={o.y+219} fontSize={16} textAnchor="middle" fill="var(--muted)">{o.detailLines[0]}</text>
        <text x={o.x+o.w/2} y={o.y+247} fontSize={10} textAnchor="middle" fill="var(--muted)">{motion.credit}</text>
      </> : <>
        {o.visual ? <TeachingVisual name={o.visual} x={o.x+45} y={o.y} w={o.w-90} h={142} brand={o.brand} animate={animating} duration={o.drawMs}/>:<DiagramIcon brand={o.brand} x={o.x+o.w/2-43} y={o.y+25} size={86}/>}
        <g className={animating?'diagram-ink':''} style={{...textAnim,...reveal}}>
          <TextLines o={o} x={o.x+o.w/2} y={headingY} size={25} color="var(--ink)" weight={700} anchor="middle"/>
          <text className="diagram-detail" x={o.x+o.w/2} y={headingY+(o.lines?.length??1)*32} fontSize={17} textAnchor="middle" fill="var(--muted)">{o.detailLines.map((line,i)=><tspan key={i} x={o.x+o.w/2} dy={i?23:0}>{line}</tspan>)}</text>
        </g>
      </>}
    </g>;
  }
  if (o.detailLines) {
    const headingSize = 23;
    const headingLines = o.lines?.length ?? 1;
    const detailY = o.y + 66 + headingLines * 29;
    return <g data-id={o.id} data-author={o.author} className="diagram-entity">{sel}{outline}
      <g className={animating ? 'diagram-ink' : ''} style={{ ...textAnim, ...reveal }}>
        <DiagramIcon brand={o.brand} icon={o.icon??(o.shape==='file'?'file':undefined)} x={o.x+18} y={o.y+14}/>
        {o.stepNumber && <g><circle cx={o.x+o.w-20} cy={o.y+20} r={15} fill="var(--surface)" stroke={color}/><text x={o.x+o.w-20} y={o.y+25} fontSize={15} textAnchor="middle" fill={color}>{o.stepNumber}</text></g>}
        <TextLines o={o} x={o.x+20} y={o.y+65} size={headingSize} color="var(--ink)" weight={700}/>
        <text className="diagram-detail" x={o.x+20} y={detailY} fontSize={17} fill="var(--muted)">{o.detailLines.map((line,i)=><tspan key={i} x={o.x+20} dy={i?23:0}>{line}</tspan>)}</text>
      </g></g>;
  }
  switch (o.kind) {
    case 'freehand': {
      const size = o.tool === 'marker' ? 18 : 4;
      return <g data-id={o.id} data-author={o.author}>{sel}<path d={freehandPath(o.points ?? [], size)} fill={o.tool === 'marker' ? 'color-mix(in srgb, var(--amber) 38%, transparent)' : color} className="ink" /></g>;
    }
    case 'title':
      return <g data-id={o.id}>
        <text className={`hand title ${animating ? 'write' : ''}`} style={{ ...textAnim, ...reveal }} x={o.x} y={o.y + 40} fontSize={42} fontWeight={700} fill="var(--ink)">{o.text}</text>
        {o.lines?.[0] && <text className={`hand ${animating ? 'write' : ''}`} style={{ ...textAnim, ...reveal }} x={o.x + 2} y={o.y + 72} fontSize={19} fill="var(--muted)">{o.lines[0]}</text>}
      </g>;
    case 'text':
      return <g data-id={o.id}>{sel}<g className={animating ? 'write' : ''} style={{ ...textAnim, ...reveal }}><TextLines o={o} x={o.x + 4} y={o.y + (o.fontSize ?? 22)} size={o.fontSize ?? 22} color={color} /></g></g>;
    case 'note': case 'tag':
      return <g data-id={o.id}>{sel}{outline}<g className={animating ? 'write' : ''} style={{ ...textAnim, ...reveal }}>
        <TextLines o={o} x={o.x + (o.kind === 'tag' ? o.w / 2 : 20)} y={o.y + 16 + (o.fontSize ?? 22) * 0.95} size={o.fontSize ?? 22} color={o.kind === 'tag' ? 'var(--ink)' : 'var(--ink)'} anchor={o.kind === 'tag' ? 'middle' : 'start'} weight={o.kind === 'tag' ? 700 : 400} />
      </g></g>;
    case 'badge':
      return <g data-id={o.id}>{outline}<text className={`badge-n ${animating ? 'fade' : ''}`} style={textAnim} x={o.x + o.w / 2} y={o.y + o.h / 2 + 6} textAnchor="middle" fontSize={17} fontWeight={600} fill="var(--on-primary)">{o.n}</text></g>;
    case 'ellipse':
      return <g data-id={o.id}>{sel}{outline}{o.text && <g className={animating ? 'write' : ''} style={{ ...textAnim, ...reveal }}><TextLines o={o} x={o.x + o.w / 2} y={o.y + o.h / 2 + 7} size={o.fontSize ?? 20} color="var(--ink)" anchor="middle" /></g>}</g>;
    case 'arrow':
      return <g data-id={o.id}>{outline}{o.text && o.points && <text className={`hand diagram-link-label ${animating ? 'diagram-ink' : ''}`} style={{ ...textAnim, ...reveal }} x={(o.points[0][0] + o.points[1][0]) / 2} y={(o.points[0][1] + o.points[1][1]) / 2 - 14} fontSize={17} textAnchor="middle" fill={color}>{o.text}</text>}</g>;
    case 'quiz': {
      const qSize = 22, top = o.y + 26 + qSize;
      const optTop = top + (o.lines?.length ?? 1) * qSize * 1.3 + 4;
      return <g data-id={o.id} className="quiz">
        {outline}
        <g className={animating ? 'write' : ''} style={{ ...textAnim, ...reveal }}>
          <TextLines o={o} x={o.x + 20} y={top} size={qSize} color="var(--ink)" weight={700} />
        </g>
        {(o.options ?? []).map((opt, i) => {
          const y = optTop + i * 52, picked = o.picked === opt.id;
          const state = picked ? (o.correct ? (opt.id === o.correct ? 'right' : 'wrong') : 'picked') : '';
          const interactive = mode === 'live' && !o.picked && onQuizPick;
          return <g key={opt.id} className={`quiz-opt ${state} ${animating ? 'fade' : ''}`} style={animating ? { animationDuration: '300ms', animationDelay: `${(o.drawMs ?? 0) * 0.5 + i * 120}ms` } : undefined}
            role={interactive ? 'button' : undefined} tabIndex={interactive ? 0 : undefined} aria-label={interactive ? `Answer: ${opt.label}` : undefined}
            onClick={interactive ? () => onQuizPick!(o.id, opt.id) : undefined}
            onKeyDown={interactive ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onQuizPick!(o.id, opt.id); } } : undefined}>
            <rect x={o.x + 16} y={y} width={o.w - 32} height={42} rx={10} />
            <circle cx={o.x + 38} cy={y + 21} r={11} className="quiz-dot" />
            <text x={o.x + 38} y={y + 26} textAnchor="middle" fontSize={13} fontWeight={600} className="quiz-letter">{String.fromCharCode(65 + i)}</text>
            <text className="hand" x={o.x + 60} y={y + 28} fontSize={20} fill="var(--ink)">{opt.label}</text>
          </g>;
        })}
      </g>;
    }
    case 'table':
      return <g data-id={o.id}>{mode === 'live' && renderTable ? renderTable(o) : renderTableStatic?.(o)}</g>;
    default:
      return <g data-id={o.id}>{sel}{outline}</g>;
  }
}

const MemoObject = memo(ObjectView);

export function BoardScene(props: SceneProps) {
  const { objects, ...rest } = props;
  // Class board objects carry a paint layer (frames, panels, connectors, nodes, notes); others paint last.
  const ordered = objects.some((o) => o.layer !== undefined) ? [...objects].sort((a, b) => (a.layer ?? 9) - (b.layer ?? 9)) : objects;
  return <>{ordered.some((o) => o.kind === 'block') && <ClassDefs />}{ordered.map((o) => <MemoObject key={`${o.id}-${o.createdAt}`} o={o} {...rest} />)}</>;
}
