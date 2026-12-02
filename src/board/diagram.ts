import type { Diagram } from '../../shared/diagram.mjs';
import { hashSeed, union, type BoardObject } from './types';
import { edgePoints, wrapText } from './layout';

/** Fixed compositional grid: stable node positions, labelled relationships, one coherent scene. */
export function diagramObjects(scene: Diagram, previous: BoardObject[], now: number): BoardObject[] {
  const old = new Map(previous.map(o=>[o.id,o]));
  const make = (id:string, data:Partial<BoardObject>):BoardObject => {
    const value = {id,kind:'note' as const,x:0,y:0,w:250,h:150,author:'sabi' as const,locked:true,createdAt:now,seed:hashSeed(id),drawMs:1000,...data};
    const prior=old.get(id);
    if (prior) {
      const { createdAt: _a, ...before } = prior;
      const { createdAt: _b, ...after } = value;
      if (JSON.stringify(before) === JSON.stringify(after)) return prior;
    }
    return value;
  };
  const maxColumn=Math.max(...scene.nodes.map(n=>n.column));
  const objects:BoardObject[]=[make('diagram-title',{kind:'title',x:60,y:28,w:Math.max(600,maxColumn*390+250),h:100,text:scene.title,lines:[scene.subtitle],drawMs:800})];
  for(const n of scene.nodes){
    const label=wrapText(n.label,210,25),detail=wrapText(n.detail,210,19);
    const height = Math.max(150, 92 + label.length * 29 + Math.max(0, detail.length - 1) * 23);
    objects.push(make(`diagram-${n.id}`,{kind:n.shape==='circle'||n.shape==='commit'?'ellipse':'note',x:60+n.column*390,y:185+n.row*270,w:250,h:height,tone:n.tone,text:n.label,lines:label,fontSize:25,detailLines:detail,shape:n.shape,icon:n.icon??undefined,brand:n.brand??undefined,stepNumber:n.step??undefined}));
  }
  for(const g of scene.groups??[]){
    const members=objects.filter(o=>g.members.some(id=>o.id===`diagram-${id}`));
    if(members.length){const r=union(members);objects.unshift(make(`diagram-group-${g.id}`,{kind:'box',x:r.x-22,y:r.y-44,w:r.w+44,h:r.h+66,text:g.label,boundary:true,tone:'muted',drawMs:450}));}
  }
  for(const [i,e]of scene.edges.entries()){
    const a=objects.find(o=>o.id===`diagram-${e.from}`)!,b=objects.find(o=>o.id===`diagram-${e.to}`)!;
    const points=edgePoints(a,b);const r=union(points.map(([x,y])=>({x,y,w:1,h:1})));
    objects.push(make(`diagram-edge-${e.from}-${e.to}-${i}`,{kind:'arrow',...r,points,from:a.id,to:b.id,text:e.label,tone:e.tone,drawMs:900}));
  }
  if(scene.focus){const target=objects.find(o=>o.id===`diagram-${scene.focus}`);if(target)objects.push(make('diagram-focus',{kind:'box',x:target.x-8,y:target.y-8,w:target.w+16,h:target.h+16,tone:'primary',drawMs:800}));}
  const rows=Math.max(...scene.nodes.map(n=>n.row));
  if(scene.takeaway)objects.push(make('diagram-takeaway',{kind:'text',x:60,y:440+rows*270,w:Math.max(600,maxColumn*390+250),h:90,text:scene.takeaway,lines:wrapText(scene.takeaway,Math.max(600,maxColumn*390+250)-20,26),fontSize:26,tone:'primary',drawMs:1100}));
  return objects;
}
