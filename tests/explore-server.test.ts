import { describe,it,expect } from 'vitest';
// @ts-expect-error server runtime JavaScript
import { beatLine,cleanExploreBeat,exploreMessages } from '../server/explore.mjs';
import { validateDiagram } from '../shared/diagram.mjs';
import { diagramObjects } from '../src/board/diagram';
const diagram={title:'Save a snapshot',nodes:[{id:'file',label:'Working file',detail:'Hello Sabi',column:0,row:0},{id:'stage',label:'Staged content',column:1,row:0}],edges:[{from:'file',to:'stage',label:'git add title.txt'}],focus:'stage'};
describe('structured visual teaching',()=>{
 it('asks for definitions, causal explanation and focused follow-ups rather than drawing commentary',()=>{
  const prompt=exploreMessages({topic:'What is an API?',question:'Why do we need one?'}).messages[0].content;
  expect(prompt).toContain('plain-language definition');expect(prompt).toContain('FOLLOW-UP MODE');expect(prompt).toContain('answer that exact question first');expect(prompt).toContain('not the script');
 });
 it('preserves a fuller spoken explanation beyond the old 300-character limit',()=>{
  const say='A useful definition connects the idea to the problem it solves. '.repeat(7);
  expect(cleanExploreBeat({say,diagram}).say).toBe(say.trim());
 });
 it('requests a mental model and worked example without learner gates',()=>{const p=exploreMessages({topic:'Git'});expect(p.messages[0].content).toContain('CANVAS EXPLANATION');expect(p.messages[0].content).toContain('worked example');expect(p.messages[0].content).toContain('without requiring replies');});
 it('rejects the old disconnected note output',()=>{expect(cleanExploreBeat({say:'Git saves work.',ops:[{op:'note',text:'Git'}]})).toBeNull();});
 it('keeps connected scenes and drops arbitrary code',()=>{const b=cleanExploreBeat({say:'Select this content for the next snapshot.',diagram:{...diagram,html:'<script>bad</script>'},chapter:'Worked example'});expect(b.diagram.edges).toHaveLength(1);expect(b.diagram.html).toBeUndefined();expect(b.chapter).toBe('Worked example');});
 it('drops dangling links and resolves duplicate grid cells',()=>{const d=validateDiagram({...diagram,nodes:[...diagram.nodes,{id:'extra',label:'Other',column:0,row:0}],edges:[...diagram.edges,{from:'file',to:'missing'}]})!;expect(d.edges).toHaveLength(1);expect(new Set(d.nodes.map(n=>`${n.column}:${n.row}`)).size).toBe(3);});
 it('preserves stable objects and updates changed worked-example details',()=>{const d=validateDiagram(diagram)!;const a=diagramObjects(d,[],100);const b=diagramObjects(d,a,200);expect(b.find(o=>o.id==='diagram-file')).toBe(a.find(o=>o.id==='diagram-file'));const changed=diagramObjects({...d,nodes:d.nodes.map(n=>({...n,detail:'New content'}))},a,300);expect(changed.find(o=>o.id==='diagram-file')?.detailLines).toEqual(['New content']);});
 it('parses complete JSONL but not malformed output',()=>{expect(beatLine('```json')).toBeNull();expect(beatLine('{bad')).toBeNull();expect(beatLine(JSON.stringify({say:'Select content.',diagram})).diagram.nodes).toHaveLength(2);});
});
