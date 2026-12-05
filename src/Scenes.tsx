import type { ReactNode } from 'react';
import type { SceneId } from './lib/lesson';

/**
 * Predesigned SVG illustrations. Each element is revealed when narration progress
 * passes its beat (0..1). Paths use pathLength=1 so CSS can "draw" each stroke.
 */
interface P { p: number }
const on = (p: number, t: number) => (p >= t ? 'beat on' : 'beat');

function B({ p, t, children }: { p: number; t: number; children: ReactNode }) {
  return <g className={on(p, t)}>{children}</g>;
}
/** Handwriting-like left-to-right reveal of text. */
function Write({ p, t, x, y, children, size = 22, color = 'var(--ink)', anchor = 'start', weight = 600 }: { p: number; t: number; x: number; y: number; children: ReactNode; size?: number; color?: string; anchor?: 'start' | 'middle' | 'end'; weight?: number }) {
  return (
    <g className={`write ${on(p, t)}`}>
      <text x={x} y={y} fontSize={size} fill={color} textAnchor={anchor} fontWeight={weight} className="hand">{children}</text>
    </g>
  );
}

function Yam({ x, y, s = 1, rot = -12 }: { x: number; y: number; s?: number; rot?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`}>
      <path className="draw fill-yam" pathLength={1} d="M-34 4 C-38 -10 -20 -18 0 -16 C22 -15 38 -10 36 2 C34 14 16 16 -2 15 C-20 14 -31 13 -34 4 Z" />
      <path className="draw thin" pathLength={1} d="M-18 -6 l3 3 M2 -9 l3 4 M18 -4 l2 4 M-8 6 l3 3 M12 8 l2 3" />
    </g>
  );
}
function Tomato({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <circle className="draw fill-tomato" pathLength={1} r={11} />
      <path className="draw leaf" pathLength={1} d="M-5 -10 L0 -6 L5 -10 M0 -6 L0 -13" />
    </g>
  );
}
function Basket({ x, y, children }: { x: number; y: number; children?: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {children}
      <path className="draw fill-basket" pathLength={1} d="M-30 0 L30 0 L22 26 L-22 26 Z" />
      <path className="draw thin" pathLength={1} d="M-26 9 L26 9 M-23 18 L23 18 M-10 0 L-8 26 M10 0 L8 26" />
    </g>
  );
}
function Tag({ x, y, text, color, sub }: { x: number; y: number; text: string; color: string; sub?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className="draw" pathLength={1} style={{ fill: color, stroke: 'var(--ink)' }} d="M0 0 L16 -16 L104 -16 L104 16 L16 16 Z" />
      <circle cx={12} cy={0} r={3} fill="var(--paper)" stroke="var(--ink)" />
      <text x={60} y={6} textAnchor="middle" fontSize={16} fontWeight={700} fill="var(--ink)">{text}</text>
      {sub && <text x={60} y={34} textAnchor="middle" fontSize={12} fill="var(--ink-soft)">{sub}</text>}
    </g>
  );
}
function Coin({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <ellipse className="draw fill-coin" pathLength={1} rx={16} ry={6} />
      <path className="draw thin" pathLength={1} d="M-16 0 v5 a16 6 0 0 0 32 0 v-5" />
    </g>
  );
}
function Arrow({ d }: { d: string }) {
  return <path className="draw arrow" pathLength={1} d={d} markerEnd="url(#arrowhead)" />;
}
function Defs() {
  return (
    <defs>
      <marker id="arrowhead" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10 z" fill="var(--ink)" />
      </marker>
    </defs>
  );
}

/* ----------------------------- scenes ----------------------------- */
function Welcome({ p }: P) {
  return (<>
    <B p={p} t={0}><path className="draw awning" pathLength={1} d="M60 70 L340 70 L320 40 L80 40 Z" /></B>
    <B p={p} t={0.05}><path className="draw thin" pathLength={1} d="M110 40 L100 70 M150 40 L145 70 M200 40 L200 70 M250 40 L255 70 M290 40 L300 70" /></B>
    <B p={p} t={0.1}><path className="draw thin" pathLength={1} d="M80 70 L80 230 M320 70 L320 230 M60 230 L340 230" /></B>
    <B p={p} t={0.2}><Basket x={150} y={190}><Yam x={-10} y={-6} s={0.7} /><Yam x={12} y={-10} s={0.7} rot={10} /></Basket></B>
    <B p={p} t={0.3}><Basket x={250} y={190}><Tomato x={-12} y={-6} /><Tomato x={8} y={-8} /><Tomato x={-2} y={-18} /></Basket></B>
    <Write p={p} t={0.45} x={200} y={270} anchor="middle" size={24}>Record your sales</Write>
  </>);
}

function YamsCount({ p }: P) {
  const xs = [70, 135, 200, 265, 330];
  return (<>
    {xs.map((x, i) => (
      <B key={i} p={p} t={0.05 + i * 0.1}><Yam x={x} y={110} s={0.95} rot={-10 + i * 4} /><text className="count" x={x} y={160} textAnchor="middle">{i + 1}</text></B>
    ))}
    <B p={p} t={0.6}><path className="draw underline" pathLength={1} d="M40 182 C140 176 260 188 360 180" /></B>
    <Write p={p} t={0.65} x={200} y={220} anchor="middle" size={26}>Quantity = 5</Write>
    <Write p={p} t={0.8} x={200} y={256} anchor="middle" size={18} color="var(--ink-soft)" weight={500}>₦2,000 for each yam</Write>
  </>);
}

function PriceTag({ p }: P) {
  return (<>
    <B p={p} t={0}><Yam x={110} y={130} s={1.8} /></B>
    <B p={p} t={0.2}><Arrow d="M170 110 C190 90 200 85 215 85" /><Tag x={220} y={85} text="₦2,000" color="var(--orange)" sub="selling price of ONE" /></B>
    <B p={p} t={0.45}><Arrow d="M170 150 C190 170 200 175 215 175" /><Tag x={220} y={175} text="₦1,200" color="var(--green-l)" sub="she paid for ONE" /></B>
    <Write p={p} t={0.7} x={200} y={262} anchor="middle" size={20}>One box = one yam's price</Write>
  </>);
}

function Equation({ p, parts, y = 230 }: { p: number; parts: Array<[number, string, string?]>; y?: number }) {
  let x = 30;
  return (<>{parts.map(([t, s, c], i) => { const el = <Write key={i} p={p} t={t} x={x} y={y} size={26} color={c}>{s}</Write>; x += s.length * 15 + 16; return el; })}</>);
}

function RevenueMultiply({ p }: P) {
  return (<>
    {[0, 1, 2, 3, 4].map((i) => <B key={i} p={p} t={0.02 + i * 0.04}><Yam x={50 + i * 50} y={70} s={0.7} /></B>)}
    {[0, 1, 2, 3, 4].map((i) => (
      <g key={i} className={`travel ${p >= 0.35 + i * 0.06 ? 'on' : ''}`} style={{ ['--dx' as any]: `${270 - i * 50}px`, ['--dy' as any]: `${70 - i * 8}px` }}>
        <Coin x={50 + i * 50} y={105} />
      </g>
    ))}
    <Equation p={p} parts={[[0.2, '5'], [0.25, '×'], [0.3, '₦2,000'], [0.6, '='], [0.7, '₦10,000', 'var(--green)']]} />
    <Write p={p} t={0.85} x={30} y={270} size={16} color="var(--ink-soft)" weight={500}>Revenue = all money that came in</Write>
  </>);
}

function CostMultiply({ p }: P) {
  return (<>
    <B p={p} t={0}><path className="draw fill-paper" pathLength={1} d="M260 30 L360 30 L360 170 L350 162 L340 170 L330 162 L320 170 L310 162 L300 170 L290 162 L280 170 L270 162 L260 170 Z" /></B>
    <Write p={p} t={0.1} x={272} y={58} size={14}>Farmer</Write>
    <Write p={p} t={0.2} x={272} y={86} size={13} weight={500}>5 yams</Write>
    <Write p={p} t={0.3} x={272} y={110} size={13} weight={500}>@ ₦1,200</Write>
    {[0, 1, 2, 3, 4].map((i) => <B key={i} p={p} t={0.05 + i * 0.04}><Yam x={50 + (i % 3) * 65} y={70 + Math.floor(i / 3) * 50} s={0.7} /></B>)}
    <Equation p={p} parts={[[0.35, '5'], [0.4, '×'], [0.45, '₦1,200'], [0.6, '='], [0.7, '₦6,000', 'var(--red)']]} />
    <Write p={p} t={0.85} x={30} y={270} size={16} color="var(--ink-soft)" weight={500}>Total cost = what you paid for all</Write>
  </>);
}

function Bars({ p, rev, cost, extra, labels }: { p: number; rev: number; cost: number; extra?: number; labels: { rev: string; cost: string; left: string; extra?: string } }) {
  const W = 320; const x0 = 40; const sc = W / rev;
  return (<>
    <B p={p} t={0.02}><rect className="grow" x={x0} y={60} width={W} height={40} rx={6} fill="var(--green-l)" stroke="var(--ink)" /><text x={x0 + 8} y={86} fontSize={15} fontWeight={700}>{labels.rev}</text></B>
    <B p={p} t={0.3}><rect className="grow" x={x0} y={115} width={cost * sc} height={40} rx={6} fill="var(--red-l)" stroke="var(--ink)" /><text x={x0 + 8} y={141} fontSize={15} fontWeight={700}>{labels.cost}</text></B>
    {extra != null && <B p={p} t={0.6}><rect className="grow" x={x0 + cost * sc} y={115} width={extra * sc} height={40} rx={6} fill="var(--orange)" stroke="var(--ink)" /><text x={x0 + cost * sc + 4} y={174} fontSize={12}>{labels.extra}</text></B>}
    <B p={p} t={extra != null ? 0.75 : 0.55}><rect className="grow pulse" x={x0 + (cost + (extra ?? 0)) * sc} y={115} width={(rev - cost - (extra ?? 0)) * sc} height={40} rx={6} fill="var(--green)" stroke="var(--ink)" /></B>
    <Write p={p} t={extra != null ? 0.8 : 0.65} x={200} y={215} anchor="middle" size={22}>{labels.left}</Write>
  </>);
}

function ProfitSubtract({ p }: P) {
  return (<>
    <Bars p={p} rev={10000} cost={6000} labels={{ rev: 'Revenue ₦10,000', cost: 'Cost ₦6,000', left: '₦10,000 − ₦6,000 = ₦4,000' }} />
    <Write p={p} t={0.8} x={200} y={255} anchor="middle" size={16} color="var(--ink-soft)" weight={500}>Gross profit, before other expenses</Write>
  </>);
}
function Transport({ p }: P) {
  return (<>
    <Bars p={p} rev={10000} cost={6000} extra={500} labels={{ rev: 'Revenue ₦10,000', cost: 'Cost ₦6,000', extra: 'Transport ₦500', left: '₦4,000 − ₦500 = ₦3,500 left' }} />
    <Write p={p} t={0.88} x={200} y={255} anchor="middle" size={14} color="var(--ink-soft)" weight={500}>Rent, levies and your time are not counted here</Write>
  </>);
}

function PracticeTomatoes({ p }: P) {
  return (<>
    {Array.from({ length: 8 }, (_, i) => (
      <B key={i} p={p} t={0.02 + i * 0.05}>
        <Basket x={55 + (i % 4) * 75} y={60 + Math.floor(i / 4) * 70}><Tomato x={-10} y={-6} s={0.8} /><Tomato x={8} y={-7} s={0.8} /><Tomato x={-1} y={-16} s={0.8} /></Basket>
      </B>
    ))}
    <B p={p} t={0.5}><Tag x={30} y={225} text="₦3,500" color="var(--green-l)" sub="paid per basket" /></B>
    <B p={p} t={0.6}><Tag x={200} y={225} text="₦5,000" color="var(--orange)" sub="sold per basket" /></B>
    <Write p={p} t={0.75} x={360} y={232} anchor="middle" size={34} color="var(--green)">?</Write>
  </>);
}

function Celebrate({ p }: P) {
  return (<>
    <B p={p} t={0}><circle className="draw" pathLength={1} cx={200} cy={110} r={60} fill="var(--green-l)" stroke="var(--ink)" strokeWidth={3} /></B>
    <B p={p} t={0.15}><path className="draw check" pathLength={1} d="M170 112 L192 134 L234 88" /></B>
    {[0, 1, 2, 3, 4, 5].map((i) => <B key={i} p={p} t={0.25 + i * 0.05}><Coin x={90 + i * 44} y={210 - (i % 2) * 10} /></B>)}
    <Write p={p} t={0.5} x={200} y={262} anchor="middle" size={22}>You did it yourself!</Write>
  </>);
}

function Cell({ x, y, w = 120, label, value, cross, good }: { x: number; y: number; w?: number; label: string; value: string; cross?: boolean; good?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <text x={0} y={-8} fontSize={12} fill="var(--ink-soft)">{label}</text>
      <rect width={w} height={36} rx={4} fill={good ? 'var(--green-l)' : 'var(--paper)'} stroke="var(--ink)" />
      <text x={10} y={24} fontSize={17} fontWeight={700}>{value}</text>
      {cross && <path className="draw cross" pathLength={1} d={`M4 32 L${w - 4} 4`} />}
    </g>
  );
}

function HintTotalInPrice({ p }: P) {
  return (<>
    <B p={p} t={0}><Cell x={30} y={50} label="Unit selling price" value="₦10,000" /></B>
    <B p={p} t={0.15}><path className="draw cross" pathLength={1} d="M34 82 L146 54" /></B>
    <B p={p} t={0.25}><Yam x={70} y={150} s={0.8} /><Write p={p} t={0.3} x={100} y={157} size={15}>1 yam = ₦2,000</Write></B>
    <B p={p} t={0.35}><Cell x={30} y={200} label="Unit selling price" value="₦2,000" good /></B>
    <B p={p} t={0.5}>{[0, 1, 2, 3, 4].map((i) => <Yam key={i} x={262 + (i % 3) * 38} y={60 + Math.floor(i / 3) * 28} s={0.5} />)}</B>
    <Write p={p} t={0.55} x={300} y={128} anchor="middle" size={15}>5 yams = ₦10,000</Write>
    <B p={p} t={0.65}><Arrow d="M300 140 L300 180" /><Cell x={230} y={200} w={140} label="Revenue" value="₦10,000" good /></B>
  </>);
}

function HintForgotMultiply({ p }: P) {
  return (<>
    <B p={p} t={0}><rect x={40} y={60} width={60} height={60} rx={8} fill="var(--orange)" stroke="var(--ink)" /><text x={70} y={97} textAnchor="middle" fontSize={16} fontWeight={700}>1</text></B>
    <Write p={p} t={0.15} x={40} y={150} size={14} weight={500}>price of one</Write>
    <Write p={p} t={0.3} x={125} y={100} size={30}>×</Write>
    <B p={p} t={0.35}>{[0, 1, 2, 3, 4].map((i) => <rect key={i} x={170 + i * 38} y={60} width={30} height={60} rx={6} fill="var(--orange)" stroke="var(--ink)" />)}</B>
    <Write p={p} t={0.45} x={170} y={150} size={14} weight={500}>how many you sold</Write>
    <Write p={p} t={0.6} x={200} y={215} anchor="middle" size={20}>Total = price × quantity</Write>
  </>);
}

function HintRevenueNotProfit({ p }: P) {
  return (<>
    <B p={p} t={0}><Arrow d="M60 60 L160 120" /><Write p={p} t={0.05} x={30} y={50} size={16}>Money in (revenue)</Write></B>
    <B p={p} t={0.25}><path className="draw fill-coin" pathLength={1} d="M150 120 L250 120 L240 200 L160 200 Z" /></B>
    <B p={p} t={0.4}><Arrow d="M240 160 L340 100" /><Write p={p} t={0.45} x={270} y={80} size={16} color="var(--red)">Money out (cost)</Write></B>
    <Write p={p} t={0.65} x={200} y={250} anchor="middle" size={20} color="var(--green)">Profit = what stays</Write>
  </>);
}

function HintGeneric({ p }: P) {
  return (<>
    <Write p={p} t={0} x={200} y={70} anchor="middle" size={18}>Revenue = Quantity × Unit selling price</Write>
    <Write p={p} t={0.25} x={200} y={130} anchor="middle" size={18}>Total cost = Quantity × Unit cost</Write>
    <Write p={p} t={0.5} x={200} y={190} anchor="middle" size={18}>Gross profit = Revenue − Total cost</Write>
  </>);
}

const SCENES: Record<SceneId, (p: P) => ReactNode> = {
  welcome: Welcome, 'yams-count': YamsCount, 'price-tag': PriceTag, 'revenue-multiply': RevenueMultiply,
  'cost-multiply': CostMultiply, 'profit-subtract': ProfitSubtract, transport: Transport,
  'practice-tomatoes': PracticeTomatoes, celebrate: Celebrate, 'hint-total-in-price': HintTotalInPrice,
  'hint-forgot-multiply': HintForgotMultiply, 'hint-revenue-not-profit': HintRevenueNotProfit, 'hint-generic': HintGeneric,
};

export function Scene({ id, progress, halted, title }: { id: SceneId; progress: number; halted: boolean; title: string }) {
  const S = SCENES[id];
  return (
    <svg className={`scene ${halted ? 'halted' : ''}`} viewBox="0 0 400 290" role="img" aria-label={title}>
      <Defs />
      <S p={progress} />
    </svg>
  );
}
