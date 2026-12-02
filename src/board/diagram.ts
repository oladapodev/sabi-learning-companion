import type { Diagram } from '../../shared/diagram.mjs';
import { hashSeed, union, type BoardObject } from './types';
import { edgePoints, wrapText } from './layout';

/** Fixed compositional grid: stable node positions, labelled relationships, one coherent scene. */
export function diagramObjects(scene: Diagram, previous: BoardObject[], now: number): BoardObject[] {
  const old = new Map(previous.map(o=>[o.id,o]));
  const make = (id:string, data:Partial<BoardObject>):BoardObject => {
    const value = {id,kind:'note' as const,x:0,y:0,w:250,h:150,author:'sabi' as const,locked:true,createdAt:now,seed:hashSeed(id),drawMs:650,...data};
    const prior=old.get(id);
    if(prior && prior.text===value.text && JSON.stringify(prior.lines)===JSON.stringify(value.lines) && JSON.stringify(prior.detailLines)===JSON.stringify(value.detailLines) && prior.x===value.x && prior.y===value.y && prior.tone===value.tone) return prior;
    return value;
  };
  const maxColumn=Math.max(...scene.nodes.map(n=>n.column));
  const objects:BoardObject[]=[make('diagram-title',{kind:'title',x:60,y:28,w:Math.max(600,maxColumn*390+250),h:100,text:scene.title,lines:[scene.subtitle],drawMs:350})];
  for(const n of scene.nodes){
    const label=wrapText(n.label,210,25),detail=wrapText(n.detail,210,19);
    objects.push(make(`diagram-${n.id}`,{kind:n.shape==='circle'||n.shape==='commit'?'ellipse':'note',x:60+n.column*390,y:185+n.row*230,w:250,h:150,tone:n.tone,text:n.label,lines:label,fontSize:25,detailLines:detail,shape:n.shape,icon:n.icon??undefined,brand:n.brand??undefined,stepNumber:n.step??undefined}));
  }
  for(const g of scene.groups??[]){
    const members=objects.filter(o=>g.members.some(id=>o.id===`diagram-${id}`));
    if(members.length){const r=union(members);objects.unshift(make(`diagram-group-${g.id}`,{kind:'box',x:r.x-22,y:r.y-44,w:r.w+44,h:r.h+66,text:g.label,boundary:true,tone:'muted',drawMs:450}));}
  }
  for(const [i,e]of scene.edges.entries()){
    const a=objects.find(o=>o.id===`diagram-${e.from}`)!,b=objects.find(o=>o.id===`diagram-${e.to}`)!;
    const points=edgePoints(a,b);const r=union(points.map(([x,y])=>({x,y,w:1,h:1})));
    objects.push(make(`diagram-edge-${e.from}-${e.to}-${i}`,{kind:'arrow',...r,points,text:e.label,tone:e.tone,drawMs:650}));
  }
  if(scene.focus){const target=objects.find(o=>o.id===`diagram-${scene.focus}`);if(target)objects.push(make('diagram-focus',{kind:'box',x:target.x-8,y:target.y-8,w:target.w+16,h:target.h+16,tone:'primary',drawMs:350}));}
  const rows=Math.max(...scene.nodes.map(n=>n.row));
  if(scene.takeaway)objects.push(make('diagram-takeaway',{kind:'text',x:60,y:390+rows*230,w:Math.max(600,maxColumn*390+250),h:65,text:scene.takeaway,lines:wrapText(scene.takeaway,1050,26),fontSize:26,tone:'primary',drawMs:400}));
  return objects;
}
