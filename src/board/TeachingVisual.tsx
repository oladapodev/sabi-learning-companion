import type { ReactNode } from 'react';
import { DiagramIcon } from './DiagramIcon';

/** Composable, vector illustrations. These are entities on the board, not icons in cards.
 * Paths use the same stroke contract as other live pen work and export as plain SVG. */
export function TeachingVisual({name,x,y,w,h,brand,animate,duration=1200}:{name:string;x:number;y:number;w:number;h:number;brand?:string;animate:boolean;duration?:number}) {
 let picture: ReactNode;
 switch(name){
 case 'sun': picture=<><circle cx="100" cy="64" r="33" fill="var(--cb-tint-yellow)"/>{Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;return <path key={i} d={`M${100+46*Math.cos(a)} ${64+46*Math.sin(a)}L${100+59*Math.cos(a)} ${64+59*Math.sin(a)}`}/>;})}</>;break;
 case 'plant':picture=<><path d="M101 123Q98 80 105 28M100 87Q54 88 45 52Q87 43 102 76M102 63Q150 64 160 26Q116 22 102 58" fill="var(--cb-tint-green)"/><path d="M65 124Q101 115 139 124" stroke="#9B7350"/><path d="M60 56L98 81M153 31L107 57"/></>;break;
 case 'server':picture=<>{[15,50,85].map((v,i)=><g key={v}><rect x="35" y={v} width="130" height="29" rx="5" fill={i===1?'var(--cb-tint-green)':'var(--s1)'}/><path d={`M50 ${v+10}h42M50 ${v+18}h30`}/><circle cx="148" cy={v+14} r="3" fill="var(--c-green)"/></g>)}<path d="M100 115v12M65 127h70"/></>;break;
 case 'database':picture=<><path d="M40 30v70c0 25 120 25 120 0V30" fill="var(--cb-tint-blue)"/><ellipse cx="100" cy="30" rx="60" ry="18" fill="var(--cb-tint-blue)"/><path d="M40 65c0 24 120 24 120 0M40 95c0 24 120 24 120 0"/></>;break;
 case 'browser':picture=<><rect x="12" y="12" width="176" height="110" rx="8" fill="var(--s1)"/><path d="M12 37h176M65 25h95"/>{[25,37,49].map(cx=><circle key={cx} cx={cx} cy="25" r="2"/>)}<rect x="28" y="52" width="43" height="52" rx="4" fill="var(--cb-tint-green)"/><path d="M87 58h70M87 72h51M87 86h62"/></>;break;
 case 'terminal':case 'code':picture=<><rect x="12" y="12" width="176" height="110" rx="8" fill="var(--cb-tint-blue)"/><path d="M12 37h176M30 60l12 10-12 10M52 81h42M32 99h98"/></>;break;
 case 'cloud':picture=<path d="M46 104C10 104 10 59 43 56C41 13 107 0 125 42C173 27 206 98 157 104Z" fill="var(--cb-tint-blue)"/>;break;
 case 'file':picture=<><path d="M53 5h65l29 29v92H53Z" fill="var(--cb-tint-blue)"/><path d="M118 5v29h29M69 55h61M69 72h48M69 89h59M69 106h37"/></>;break;
 case 'folder':picture=<path d="M20 34V18h58l16 16h88v88H20ZM20 53h162" fill="var(--cb-tint-yellow)"/>;break;
 case 'person':picture=<><circle cx="100" cy="35" r="22" fill="var(--cb-tint-yellow)"/><path d="M52 121v-17c0-51 96-51 96 0v17" fill="var(--cb-tint-green)"/></>;break;
 case 'water':picture=<path d="M100 5Q40 73 58 106C78 148 150 124 147 89Q144 61 100 5Z" fill="var(--cb-tint-blue)"/>;break;
 case 'earth':picture=<><circle cx="100" cy="66" r="58" fill="var(--cb-tint-blue)"/><path d="M57 31l34 8 5 24-22 17-8 28M117 13l-11 28 24 22 22-7M105 78l24 13-8 27" fill="var(--cb-tint-green)"/></>;break;
 case 'battery':picture=<><rect x="25" y="35" width="142" height="65" rx="8" fill="var(--cb-tint-green)"/><path d="M167 56h12v23h-12M49 52v31M74 52v31M99 52v31"/></>;break;
 default:picture=<><circle cx="100" cy="65" r="22" fill="var(--cb-tint-green)"/>{[[25,25],[175,25],[25,110],[175,110]].map(([cx,cy])=><g key={`${cx}-${cy}`}><path d={`M100 65L${cx} ${cy}`}/><circle cx={cx} cy={cy} r="12" fill="var(--cb-tint-blue)"/></g>)}</>;
 }
 return <svg x={x} y={y} width={w} height={h} viewBox="0 0 200 135" role="img" aria-label={`${name} illustration`} className={`teaching-visual ${animate?'visual-draw':''}`} style={{animationDuration:`${duration}ms`}}><g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{picture}</g>{brand&&<DiagramIcon brand={brand} x={137} y={88}/>}</svg>;
}
