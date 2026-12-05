/** Renders class blocks on the open board as plain SVG, in the flat-ink style of the landing lesson card:
 * flat tinted or solid fills, no outlines, no shadows, no gradients; big bold display type; solid number
 * dots; one picture on a light tile; solid connector lines. Live mode: the fill wipes in, then the text
 * (headings are written left to right). Static mode (replay, export) shows the same progress from the clock. */
import type { CSSProperties, ReactNode } from 'react';
import type { Block, BoardObject, FlatFill, TextRun } from './types';
import { DiagramIcon } from './DiagramIcon';
import { TeachingVisual } from './TeachingVisual';
import { DrawIcon } from './DrawIcon';
import './classBoard.css';

const TONE_VAR: Record<string, string> = { blue: 'var(--c-blue)', green: 'var(--c-green)', yellow: 'var(--c-yellow)', red: 'var(--c-red)', violet: 'var(--c-violet)', pink: 'var(--c-pink)', cyan: 'var(--c-cyan)', orange: 'var(--c-orange)', gray: 'var(--cb-gray)' };
export const toneVar = (t: string) => TONE_VAR[t] ?? TONE_VAR.gray;
const INK = 'var(--board-ink, var(--text))';
const DARK = '#0A0A0B';
const COLOR: Record<string, string> = { text: INK, text2: `color-mix(in srgb, ${INK} 66%, transparent)`, text3: `color-mix(in srgb, ${INK} 46%, transparent)`, dark: DARK, dark2: 'rgba(10,10,11,.74)', light: '#F4F4F5' };
const FONT: Record<string, string> = { display: 'var(--font-display)', text: 'var(--font-text)', mono: "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, monospace" };
const fillOf = (f: FlatFill['fill'], tone: string) => f === 'solid' ? toneVar(tone) : f === 'tile' ? `color-mix(in srgb, ${toneVar(tone)} 14%, #FFFFFF)` : f === 'dark' ? '#141418' : `color-mix(in srgb, ${toneVar(tone)} 17%, var(--board, var(--bg)))`;

/** A pre-wrapped text run. `*word*` in a line is drawn in the tone colour (scene headings). */
export function Txt({ r, tone, className }: { r: TextRun; tone?: string; className?: string }) {
  const fill = r.color === 'tone' || r.color === 'field' ? toneVar(tone ?? 'gray') : COLOR[r.color ?? 'text'];
  const style: CSSProperties = { fontFamily: FONT[r.font ?? 'text'], letterSpacing: r.font === 'display' && r.size >= 26 ? '-0.02em' : undefined, fontVariantNumeric: r.tabular ? 'tabular-nums' : undefined };
  return <text className={className} x={r.x} y={r.y} fontSize={r.size} fontWeight={r.weight ?? 400} fill={fill} textAnchor={r.anchor ?? 'start'} style={style}>
    {r.lines.map((l, i) => <tspan key={i} x={r.x} dy={i === 0 ? 0 : r.lh}>{r.marks && l.includes('*')
      ? l.split(/(\*[^*]+\*)/).filter(Boolean).map((part, k) => part.startsWith('*') && part.endsWith('*') && part.length > 2 ? <tspan key={k} fill={toneVar(tone ?? 'blue')}>{part.slice(1, -1)}</tspan> : <tspan key={k}>{part.replace(/\*/g, '')}</tspan>)
      : l}</tspan>)}
  </text>;
}

/** A person in the example: lazy-drawn, flat shapes, one round dark line (Sabi's drawing language). */
export function PersonFace({ x, y, size, look }: { x: number; y: number; size: number; look: string }) {
  const k = size / 100;
  const line = { stroke: DARK, strokeWidth: 2.5 / k, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const kid = look === 'girl' || look === 'boy';
  const hy = kid ? 44 : 40, hr = kid ? 19 : 21;
  return <g transform={`translate(${x} ${y}) scale(${k})`} className="cb-person">
    <circle cx={50} cy={50} r={48} fill="rgba(255,255,255,.28)" />
    <path d={`M${kid ? 24 : 20} 98 C${kid ? 24 : 20} ${kid ? 74 : 70} 36 ${kid ? 66 : 62} 50 ${kid ? 66 : 62} C64 ${kid ? 66 : 62} ${kid ? 76 : 80} ${kid ? 74 : 70} ${kid ? 76 : 80} 98`} fill={look === 'elder' ? '#F4F4F5' : look === 'man' || look === 'boy' ? '#2B2F36' : '#FFFFFF'} {...line} />
    {look === 'woman' && <path d="M30 34 C30 14 70 14 70 34 C62 28 38 28 30 34 Z M64 22 C74 14 82 20 78 28" fill="#1FD67A" {...line} />}
    {look === 'girl' && <><circle cx={30} cy={30} r={9} fill="#1E1B18" {...line} /><circle cx={70} cy={30} r={9} fill="#1E1B18" {...line} /></>}
    <circle cx={50} cy={hy} r={hr} fill="#8D5A3B" {...line} />
    {look === 'man' && <path d={`M30 ${hy - 6} C32 ${hy - 26} 68 ${hy - 26} 70 ${hy - 6} C60 ${hy - 14} 40 ${hy - 14} 30 ${hy - 6} Z`} fill="#1E1B18" {...line} />}
    {look === 'boy' && <path d={`M32 ${hy - 6} C34 ${hy - 22} 66 ${hy - 22} 68 ${hy - 6} Z`} fill="#1E1B18" {...line} />}
    {look === 'elder' && <path d={`M30 ${hy - 8} C34 ${hy - 26} 66 ${hy - 26} 70 ${hy - 8} C60 ${hy - 16} 40 ${hy - 16} 30 ${hy - 8} Z`} fill="#E9E9EC" {...line} />}
    {look === 'elder'
      ? <><circle cx={42} cy={hy + 1} r={6} fill="none" {...line} /><circle cx={58} cy={hy + 1} r={6} fill="none" {...line} /><path d={`M48 ${hy + 1} H52`} {...line} /></>
      : <><circle cx={43} cy={hy + 1} r={2.2} fill={DARK} /><circle cx={57} cy={hy + 1} r={2.2} fill={DARK} /></>}
    <path d={`M43 ${hy + 9} Q50 ${hy + 14} 57 ${hy + 9}`} fill="none" {...line} />
  </g>;
}

function NodeBody({ b, still, clipId }: { b: Extract<Block, { type: 'node' }>; still: boolean; clipId: string }) {
  const tone = b.tone;
  const parts: ReactNode[] = [];
  if (b.tile) parts.push(<rect key="tile" x={b.tile.x} y={b.tile.y} width={b.tile.w} height={b.tile.h} rx={18} fill={fillOf('tile', tone)} />);
  if (b.icon) parts.push(<g key="ic" color={DARK}><DiagramIcon icon={b.icon.icon} brand={b.icon.brand} x={b.icon.x} y={b.icon.y} size={b.icon.size} /></g>);
  if (b.visual) parts.push(<g key="vi" color={DARK}><TeachingVisual name={b.visual.name} x={b.visual.x} y={b.visual.y} w={b.visual.w} h={b.visual.h} brand={b.visual.brand} animate={false} /></g>);
  if (b.person) parts.push(<PersonFace key="pp" {...b.person} />);
  if (b.graph) {
    const gr = b.graph, on = new Set(gr.shown);
    // arrows first (only when both ends are drawn), then the tiles; a newly shown tile or arrow animates as it mounts
    gr.arrows.filter((a) => on.has(a.from) && on.has(a.to)).forEach((a) => {
      const pts = a.points, d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
      const [x1, y1] = pts[pts.length - 2], [x2, y2] = pts[pts.length - 1];
      const ang = Math.atan2(y2 - y1, x2 - x1), L = 20, sp = 0.5;
      parts.push(<g key={`ga-${a.from}-${a.to}`} className="cb-garrow">
        <path d={d} fill="none" stroke="var(--cb-arrow)" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="cb-draw" />
        <path d={`M${x2 + 2 * Math.cos(ang)} ${y2 + 2 * Math.sin(ang)} L${x2 - L * Math.cos(ang - sp)} ${y2 - L * Math.sin(ang - sp)} L${x2 - L * Math.cos(ang + sp)} ${y2 - L * Math.sin(ang + sp)} Z`} fill="var(--cb-arrow)" className="cb-pop" style={{ animationDelay: '450ms' }} />
        {a.label && <g className="cb-pop" style={{ animationDelay: '300ms' }}><rect x={a.label.box.x} y={a.label.box.y} width={a.label.box.w} height={a.label.box.h} rx={a.label.box.h / 2} fill="var(--board, var(--bg))" /><Txt r={a.label} /></g>}
      </g>);
    });
    gr.tiles.filter((t) => on.has(t.id)).forEach((t) => parts.push(<g key={`gt-${t.id}`} className="cb-gtile cb-wipe" style={{ animationDuration: '520ms' }}>
      <rect x={t.x} y={t.y} width={t.w} height={t.h} rx={t.band ? 18 : 22} fill={toneVar(t.tone)} />
      {t.draw && <DrawIcon id={t.draw.id} x={t.draw.x} y={t.draw.y} size={t.draw.size} weight={t.draw.size < 60 ? 2 : 1.6} />}
      {t.num !== null && <g><circle cx={t.x + 24} cy={t.y + 24} r={14} fill={DARK} /><text x={t.x + 24} y={t.y + 29} textAnchor="middle" fontSize={15} fontWeight={800} fill="#F4F4F5" style={{ fontFamily: FONT.display }}>{t.num}</text></g>}
      <Txt r={t.label} />
    </g>));
  }
  if (b.marker) {
    const mk = b.marker;
    if (mk.kind === 'num') parts.push(<g key="mk"><circle cx={mk.x} cy={mk.y} r={14} fill={toneVar(tone)} /><text x={mk.x} y={mk.y + 5} textAnchor="middle" fontSize={15} fontWeight={800} fill={DARK} style={{ fontFamily: FONT.display }}>{mk.n}</text></g>);
    else if (mk.kind === 'draw' && mk.draw) parts.push(<g key="mk"><rect x={mk.x} y={mk.y} width={30} height={30} rx={9} fill={toneVar(tone)} /><DrawIcon id={mk.draw} x={mk.x + 5} y={mk.y + 5} size={20} weight={2.2} /></g>);
    else parts.push(<circle key="mk" cx={mk.x} cy={mk.y} r={7} fill={toneVar(tone)} />);
  }
  b.drawings?.forEach((d, i) => parts.push(<DrawIcon key={`dr${i}`} id={d.id} x={d.x} y={d.y} size={d.size} weight={d.size < 60 ? 2 : 1.6} />));
  b.parts?.forEach((pt, i) => parts.push(<g key={`pt${i}`}>
    <path d={`M${pt.from[0]} ${pt.from[1]} L${pt.to[0]} ${pt.to[1]}`} stroke="var(--cb-line)" strokeWidth={3} strokeLinecap="round" fill="none" />
    <circle cx={pt.from[0]} cy={pt.from[1]} r={5} fill={DARK} />
    <Txt r={pt.text} />
  </g>));
  b.bars?.forEach((bar, i) => parts.push(<g key={`bar${i}`}>
    <rect x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={Math.min(12, bar.w / 4)} fill={bar.hi ? toneVar(tone) : `color-mix(in srgb, ${INK} 20%, transparent)`} />
    <Txt r={bar.value} /><Txt r={bar.label} />
  </g>));
  if (b.pie) parts.push(<g key="pie">
    {b.pie.slices.map((sl, i) => <path key={i} d={sl.d} fill={toneVar(sl.tone)} stroke="var(--board, var(--bg))" strokeWidth={3} strokeLinejoin="round" />)}
    {b.pie.legend.map((l, i) => <g key={`lg${i}`}><circle cx={l.x + 9} cy={l.y} r={9} fill={toneVar(l.tone)} /><Txt r={l.text} /></g>)}
  </g>);
  if (b.numberLine) { const nl = b.numberLine; parts.push(<g key="nl">
    <path d={`M${nl.x1} ${nl.y} H${nl.x2}`} stroke={INK} strokeWidth={4} strokeLinecap="round" />
    {nl.ticks.map((t, i) => <g key={i}>
      {t.mark ? <circle cx={t.x} cy={nl.y} r={11} fill={toneVar(tone)} /> : <path d={`M${t.x} ${nl.y - 10} V${nl.y + 10}`} stroke={INK} strokeWidth={4} strokeLinecap="round" />}
      {t.label && <Txt r={t.label} tone={tone} />}<Txt r={t.value} />
    </g>)}
  </g>); }
  if (b.picture) {
    const p = b.picture;
    parts.push(<g key="pic">
      <clipPath id={clipId}><rect x={p.x} y={p.y} width={p.w} height={p.h} rx={14} /></clipPath>
      {p.curated
        ? <>{!still && <image className="lesson-motion" href={p.url} x={p.x} y={p.y} width={p.w} height={p.h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} role="img" aria-label={p.title} />}
            <image className={still ? '' : 'lesson-motion-poster'} href={p.poster} x={p.x} y={p.y} width={p.w} height={p.h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} /></>
        : <image className="cb-photo" href={p.url} x={p.x} y={p.y} width={p.w} height={p.h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clipId})`} role="img" aria-label={p.title} crossOrigin="anonymous" />}
    </g>);
  }
  if (b.table) {
    const t = b.table, W = t.colW.reduce((a, c) => a + c, 0);
    const xs = t.colW.reduce<number[]>((acc, c) => [...acc, acc[acc.length - 1] + c], [0]);
    const rows = (t.header ? 1 : 0) + t.rows.length;
    parts.push(<g key="tb" transform={`translate(${t.x} ${t.y})`}>
      {Array.from({ length: rows }, (_, i) => (t.header ? i > 0 && i % 2 === 1 : i % 2 === 0) ? <rect key={`z${i}`} x={-8} y={i * t.rowH} width={W + 16} height={t.rowH} rx={10} fill={`color-mix(in srgb, ${toneVar(tone)} 12%, transparent)`} /> : null)}
      {t.header?.map((h, c) => <text key={`h${c}`} x={t.numeric[c] ? xs[c + 1] - 10 : xs[c] + 10} y={t.rowH / 2 + 5.5} textAnchor={t.numeric[c] ? 'end' : 'start'} fontSize={16} fontWeight={750} fill={toneVar(tone)} style={{ fontFamily: FONT.text }}>{h}</text>)}
      {t.rows.map((r, ri) => r.map((cell, c) => <text key={`${ri}-${c}`} x={t.numeric[c] ? xs[c + 1] - 10 : xs[c] + 10} y={(ri + (t.header ? 1 : 0)) * t.rowH + t.rowH / 2 + 6} textAnchor={t.numeric[c] ? 'end' : 'start'} fontSize={18} fontWeight={c === 0 ? 650 : 500} fill={INK} style={{ fontFamily: FONT.text, fontVariantNumeric: 'tabular-nums' }}>{cell}</text>))}
    </g>);
  }
  if (b.list) b.list.items.forEach((it, i) => {
    const cy = it.text.y - it.text.size * 0.32;
    parts.push(<g key={`li${i}`}>
      {b.list!.style === 'files'
        ? it.folder ? <path d={`M${it.x} ${cy - 7}h7l2.5 3h10.5v12h-20z`} fill="var(--c-yellow)" /> : <path d={`M${it.x + 2} ${cy - 9}h10l5 5v13h-15z`} fill={`color-mix(in srgb, ${INK} 40%, transparent)`} />
        : <circle cx={it.x + 8} cy={cy} r={6} fill={toneVar(tone)} />}
      <Txt r={it.text} />
    </g>);
  });
  if (b.code) {
    const c = b.code;
    parts.push(<g key="code">{c.lines.map((l, i) => <text key={i} x={28} y={c.y + 22 + i * c.lh} fontSize={c.size} xmlSpace="preserve" fill={l.startsWith('+') ? '#4BE59A' : l.startsWith('-') ? '#FF8A7E' : l.startsWith('#') || l.startsWith('//') ? '#8A8A93' : '#E4E4E7'} style={{ fontFamily: FONT.mono }}>{l}</text>)}</g>);
  }
  if (b.pill) parts.push(<rect key="pill" x={b.pill.x} y={b.pill.y} width={b.pill.w} height={b.pill.h} rx={b.pill.h / 2} fill={toneVar(tone)} />);
  b.dots?.forEach((d, i) => parts.push(<circle key={`d${i}`} cx={d.x} cy={d.y} r={6} fill={DARK} />));
  return <>{parts}{b.texts.map((t, i) => <Txt key={`t${i}`} r={t} tone={tone} />)}</>;
}

export function ClassBlockView({ o, mode, p, onQuizPick, reduced }: { o: BoardObject; mode: 'live' | 'static'; p: number; onQuizPick?: (id: string, option: string) => void; reduced: boolean }) {
  const b = o.block!;
  const animating = mode === 'live' && !!o.drawMs && !reduced;
  const d = o.drawMs ?? 900;
  const staticClip = (k: number): CSSProperties | undefined => mode === 'static' && k < 1 ? { clipPath: `inset(-30px ${Math.round((1 - Math.max(0, k)) * 100)}% -30px -30px)` } : undefined;
  const fillAnim: CSSProperties | undefined = animating ? { animationDuration: `${Math.round(d * 0.55)}ms` } : staticClip(p * 1.6);
  const textAnim: CSSProperties | undefined = animating ? { animationDuration: `${Math.round(d * 0.55)}ms`, animationDelay: `${Math.round(d * 0.4)}ms` } : staticClip(p * 1.6 - 0.6);
  const pos: CSSProperties = { transform: `translate(${o.x}px, ${o.y}px)` };
  const still = mode === 'static' || reduced;
  const common = { 'data-id': o.id, 'data-author': o.author, 'data-kind': b.type, className: `cb cb-${b.type}${b.type === 'node' ? ` cb-${b.kind}` : ''}`, style: pos } as const;
  switch (b.type) {
    case 'heading':
      return <g {...common}><g className={animating ? 'cb-write' : undefined} style={animating ? { animationDuration: `${d}ms` } : staticClip(p)}><Txt r={b.title} tone={b.tone} /></g></g>;
    case 'node': {
      return <g {...common}>
        <g className={animating ? 'cb-wipe' : undefined} style={fillAnim}>
          {(b.fills ?? []).map((f, i) => <rect key={i} x={f.x} y={f.y} width={f.w} height={f.h} rx={f.r} fill={fillOf(f.fill, b.tone)} />)}
          {b.dot && <g><circle cx={b.dot.x} cy={b.dot.y} r={b.dot.r} fill={toneVar(b.tone)} /><text x={b.dot.x} y={b.dot.y + b.dot.r * 0.36} textAnchor="middle" fontSize={b.dot.r} fontWeight={800} fill={DARK} style={{ fontFamily: FONT.display }}>{b.dot.n}</text></g>}
        </g>
        <g className={animating ? 'cb-wipe' : undefined} style={textAnim}><NodeBody b={b} still={still} clipId={`clip-${o.id}`} /></g>
      </g>;
    }
    case 'edge': {
      const pts = b.points;
      const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
      const [x1, y1] = pts[pts.length - 2], [x2, y2] = pts[pts.length - 1];
      const a = Math.atan2(y2 - y1, x2 - x1), L = b.bold ? 20 : 15, s = 0.5;
      const head = `M${x2 + 3 * Math.cos(a)} ${y2 + 3 * Math.sin(a)} L${x2 - L * Math.cos(a - s)} ${y2 - L * Math.sin(a - s)} L${x2 - L * Math.cos(a + s)} ${y2 - L * Math.sin(a + s)} Z`;
      const color = b.tone === 'gray' ? 'var(--cb-line)' : toneVar(b.tone);
      return <g {...common}>
        <path d={path} fill="none" stroke={color} strokeWidth={b.bold ? 5 : 3} strokeLinecap="round" strokeLinejoin="round" pathLength={1} className={animating ? 'cb-draw' : undefined} style={animating ? { animationDuration: `${d}ms` } : mode === 'static' && p < 1 ? { strokeDasharray: 1, strokeDashoffset: 1 - p } : undefined} />
        {b.arrow !== false && <path d={head} fill={color} className={animating ? 'cb-pop' : undefined} style={animating ? { animationDelay: `${d}ms` } : mode === 'static' && p < 1 ? { opacity: 0 } : undefined} />}
        {b.dots?.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={10} fill={toneVar('blue')} className={animating ? 'cb-pop' : undefined} style={{ fill: 'var(--field)', ...(animating ? { animationDelay: `${Math.round(d * (i + 1) / (b.dots!.length + 1))}ms` } : {}) }} />)}
        {b.label && <g className={animating ? 'cb-pop' : undefined} style={animating ? { animationDelay: `${Math.round(d * 0.5)}ms` } : mode === 'static' && p < 0.6 ? { opacity: 0 } : undefined}>
          <rect x={b.label.box.x} y={b.label.box.y} width={b.label.box.w} height={b.label.box.h} rx={8} fill="var(--board, var(--bg))" />
          <Txt r={b.label} />
        </g>}
      </g>;
    }
    case 'check': {
      const live = mode === 'live' && b.state === 'waiting' && onQuizPick;
      return <g {...common}>
        <g className={animating ? 'cb-wipe' : undefined} style={fillAnim}><rect width={o.w} height={o.h} rx={26} fill="var(--c-yellow)" /></g>
        <g className={animating ? 'cb-wipe' : undefined} style={textAnim}>
          <Txt r={b.head} /><Txt r={b.question} />
          {b.options.map((opt, i) => {
            const right = b.state !== 'waiting' && i === b.answer, wrong = b.state !== 'waiting' && b.picked === i && i !== b.answer;
            const bg = right ? 'var(--c-green)' : wrong ? 'var(--c-red)' : DARK;
            const ink = right || wrong ? DARK : '#F4F4F5';
            return <g key={i} className={`cb-opt quiz-opt ${live ? 'live' : ''}`} role={live ? 'button' : undefined} tabIndex={live ? 0 : undefined} aria-label={live ? `Answer ${String.fromCharCode(65 + i)}: ${opt.text.lines.join(' ')}` : undefined}
              onClick={live ? () => onQuizPick!(o.id, String(i)) : undefined}
              onKeyDown={live ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onQuizPick!(o.id, String(i)); } } : undefined}>
              <rect x={b.head.x} y={opt.y} width={o.w - 2 * b.head.x} height={opt.h} rx={opt.h / 2} style={{ fill: bg, stroke: "none" }} className="cb-opt-bg" />
              <circle cx={b.head.x + 30} cy={opt.y + opt.h / 2} r={15} fill={right || wrong ? 'rgba(10,10,11,.14)' : 'rgba(255,255,255,.14)'} />
              <text x={b.head.x + 30} y={opt.y + opt.h / 2 + 5.5} textAnchor="middle" fontSize={15} fontWeight={800} fill={ink} style={{ fontFamily: FONT.display }}>{right ? '✓' : wrong ? '✕' : String.fromCharCode(65 + i)}</text>
              <Txt r={{ ...opt.text, x: b.head.x + opt.text.x, color: right || wrong ? 'dark' : 'light' }} />
            </g>;
          })}
          {b.verdict && <Txt r={b.verdict} />}
          {b.explain && <Txt r={b.explain} />}
        </g>
      </g>;
    }
    case 'frame': // boards recorded before the open board: the old chapter title only
      return <g {...common}><Txt r={b.title} /></g>;
    case 'note':
      return <g {...common}><circle cx={14} cy={15} r={13} fill="var(--field)" /><text x={14} y={20} textAnchor="middle" fontSize={13} fontWeight={800} fill={DARK}>{b.n}</text><Txt r={b.text} /></g>;
  }
}

/** Shared SVG definitions for class blocks (none needed now: everything is flat). */
export const ClassDefs = () => null;
