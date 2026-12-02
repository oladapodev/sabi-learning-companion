/** Declarative teaching scenes, never executable model HTML or arbitrary pixel coordinates. */
import { BRAND_IDS, VISUAL_IDS, MOTION_IDS } from './assets.mjs';
const text = (v, n = 120) => typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '';
const id = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,28}$/.test(v);
export function validateDiagram(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) return null;
  const nodes = []; const seen = new Set(); const cells = new Set();
  for (const n of raw.nodes.slice(0, 12)) {
    if (!n || !id(n.id) || seen.has(n.id) || !text(n.label, 55)) continue;
    let column = Math.min(3, Math.max(0, Math.floor(Number(n.column) || 0)));
    let row = Math.min(2, Math.max(0, Math.floor(Number(n.row) || 0)));
    if (cells.has(`${column}:${row}`)) {
      const free = Array.from({length:12},(_,i)=>({column:i%4,row:Math.floor(i/4)})).find(p=>!cells.has(`${p.column}:${p.row}`));
      if (!free) break; column=free.column;row=free.row;
    }
    cells.add(`${column}:${row}`);seen.add(n.id);
    const code = typeof n.code === 'string' ? n.code.replace(/[\u0000-\u0008\u000b-\u001f]/g,'').slice(0,420).split('\n').slice(0,7).map(line=>line.slice(0,46)).join('\n') : '';
    nodes.push({id:n.id,label:text(n.label,55),detail:text(n.detail,100),column,row,shape:['card','circle','file','commit'].includes(n.shape)?n.shape:'card',tone:['primary','blue','amber','red','brown'].includes(n.tone)?n.tone:'blue',icon:['file','folder','database','server','cloud','browser','user','code','mail','image','layers','cpu','git','leaf','sun','book','shield'].includes(n.icon)?n.icon:null,brand:BRAND_IDS.includes(n.brand)?n.brand:null,visual:VISUAL_IDS.includes(n.visual)?n.visual:null,motion:MOTION_IDS.includes(n.motion)?n.motion:null,code,step:Number.isInteger(n.step)&&n.step>0&&n.step<=12?n.step:null});
  }
  if (!nodes.length) return null;
  const edges = (Array.isArray(raw.edges)?raw.edges:[]).slice(0,16).filter(e=>e&&seen.has(e.from)&&seen.has(e.to)&&e.from!==e.to).map(e=>({from:e.from,to:e.to,label:text(e.label,36),tone:['primary','blue','red','amber'].includes(e.tone)?e.tone:'ink'}));
  const groups=(Array.isArray(raw.groups)?raw.groups:[]).slice(0,4).filter(g=>g&&id(g.id)&&text(g.label)&&Array.isArray(g.members)).map(g=>({id:g.id,label:text(g.label,50),members:g.members.filter(m=>seen.has(m)).slice(0,12)})).filter(g=>g.members.length);
  return {title:text(raw.title,75),subtitle:text(raw.subtitle,110),nodes,edges,groups,focus:seen.has(raw.focus)?raw.focus:null,takeaway:text(raw.takeaway,120)};
}
