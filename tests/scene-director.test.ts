import { describe, it, expect } from 'vitest';
import { validateDiagram } from '../shared/diagram.mjs';
import { diagramObjects } from '../src/board/diagram';
import { directScene, drawingWait, directClassBeat } from '../src/engine/sceneDirector';
import { layoutChapter } from '../src/board/classLayout';
import { stateAt } from '../src/engine/recorder';

const scene = () => validateDiagram({title:'Follow a request',subtitle:'One example',nodes:[{id:'person',label:'Person',detail:'Asks a question',column:0,row:0},{id:'service',label:'Service',detail:'Finds an answer',column:1,row:0}],edges:[{from:'person',to:'service',label:'asks'}],focus:'service',takeaway:'A request connects them.'})!;
describe('incremental scene director', () => {
  it('draws the title, entities, relationships and conclusion in teaching order', () => {
    const next = diagramObjects(scene(), [], 0);
    const cues = directScene(next, []);
    const ids = cues.map(c => c.object.id);
    expect(ids[0]).toBe('diagram-title');
    expect(ids.indexOf('diagram-edge-person-service-0')).toBeGreaterThan(ids.indexOf('diagram-service'));
    expect(ids.at(-1)).toBe('diagram-takeaway');
    expect(cues.every(c => c.holdMs >= 700)).toBe(true);
  });
  it('retains unchanged ink and schedules only the changed content', () => {
    const first = diagramObjects(scene(), [], 0);
    const same = diagramObjects(scene(), first, 500);
    expect(directScene(same, first)).toEqual([]);
    const changed = scene(); changed.nodes[1].detail = 'Returns an answer';
    const next = diagramObjects(changed, first, 1000);
    expect(directScene(next, first).map(c => c.object.id)).toEqual(['diagram-service']);
  });
  it('detects icon changes even when the text stays the same', () => {
    const first = diagramObjects(scene(), [], 0);
    const changed = scene(); changed.nodes[0].icon = 'user';
    expect(directScene(diagramObjects(changed, first, 10), first).map(c => c.object.id)).toContain('diagram-person');
  });
  it('interrupts a hold without waiting for the full drawing duration', async () => {
    expect(await drawingWait(5000, () => true)).toBe(false);
  });
  it('uses the patch event clock for replaying newly written detail', () => {
    const object = diagramObjects(scene(), [], 0)[0];
    const result = stateAt([{t:0,kind:'obj.add',payload:object},{t:3000,kind:'obj.patch',payload:{id:object.id,patch:{text:'Changed',createdAt:99999}}}],3500);
    expect(result.objects[0].createdAt).toBe(3000);
  });
  it('class beats: the heading first (written), then each block (drawn), arrows once both ends are there', () => {
    const node = (id: string, step: number) => ({ id, kind: 'point' as const, label: `Step ${step}`, detail: 'Water rises.', tone: 'blue' as const, step, icon: null, brand: null, visual: null, motion: null });
    const lay = layoutChapter({ index: 0, title: 'How rain forms', heading: 'How *rain* forms', layout: 'steps', origin: { x: 0, y: 0 }, checks: [], notes: [], nodes: [node('a', 1), node('b', 2)], edges: [] }, 'wide');
    // a steps scene is drawn as a numbered flow diagram, then the sentences under it
    const cues = directClassBeat(lay.objects);
    expect(cues.map(c => c.object.id)).toEqual(['c0-head', 'c0-n-_steps', 'c0-n-a', 'c0-n-b']);
    expect(cues[0].pointer.mode).toBe('write');
    expect(cues[1].pointer.mode).toBe('draw');
    // Sabi draws from the block's top-left corner, so he arrives before the block appears
    expect(cues[2].pointer.x).toBeLessThanOrEqual(cues[2].object.x + 6); expect(cues[2].pointer.y).toBeLessThanOrEqual(cues[2].object.y + 6);
  });
});
