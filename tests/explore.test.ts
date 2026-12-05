import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useExplore } from '../src/engine/useExplore';
import { saveSession } from '../src/engine/recorder';

const audio = vi.hoisted(() => ({ clips: [] as Array<{ text: string; finish: (ok: boolean) => void }>, stops: 0 }));
vi.mock('../src/engine/voice', () => ({ Voice: class {
  current: ((ok: boolean) => void) | null = null;
  constructor(public cfg: any) {}
  prefetch() {} flush() {}
  stop() { audio.stops++; this.current?.(false); this.current = null; }
  speak(text: string, events: any = {}) {
    this.stop();
    let finish!: (ok: boolean) => void;
    const done = new Promise<boolean>(resolve => { finish = resolve; });
    this.current = finish;
    audio.clips.push({ text, finish });
    queueMicrotask(() => events.onStart?.(1));
    return { rid: `audio-${audio.clips.length}`, done };
  }
} }));
vi.mock('../src/engine/recorder', async importOriginal => ({ ...await importOriginal<typeof import('../src/engine/recorder')>(), saveSession: vi.fn(async () => undefined) }));
const config = { provider: 'primary' as const, gender: 'female' as const, rate: 1 };
const line = (event: unknown) => `${JSON.stringify(event)}\n`;
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  return { response: new Response(body), send: (event: unknown) => controller.enqueue(new TextEncoder().encode(line(event))), close: () => controller.close() };
}
async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
async function finish(index: number) { await act(async () => { audio.clips[index].finish(true); await Promise.resolve(); await vi.advanceTimersByTimeAsync(700); }); }
/** Play the class: finish each new clip and let drawing holds pass, until `until()` or nothing new happens. */
async function playUntil(until: () => boolean, max = 60) {
  const done = new Set<number>();
  for (let k = 0; k < max && !until(); k++) {
    await act(async () => { audio.clips.forEach((c, i) => { if (!done.has(i)) { done.add(i); c.finish(true); } }); await Promise.resolve(); await vi.advanceTimersByTimeAsync(1500); });
  }
}

beforeEach(() => { vi.useFakeTimers(); audio.clips = []; audio.stops = 0; vi.mocked(saveSession).mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('continuous open-topic teaching', () => {
  it('plays transcript and every beat in order without revealing future teaching', async () => {
    const live = stream(); vi.stubGlobal('fetch', vi.fn(async () => live.response));
    const { result } = renderHook(() => useExplore(config));
    let request!: Promise<void>;
    act(() => { request = result.current.request('How to use Excel'); });
    await flush();
    await act(async () => {
      live.send({ type: 'provider', name: 'Real AI', model: 'test-model' });
      live.send({ type: 'beat', say: 'A cell holds one value.', ops: [{ op: 'note', text: 'A1: a cell' }] });
      live.send({ type: 'beat', say: 'A row runs across.', ops: [{ op: 'text', text: 'Rows →' }] });
      live.send({ type: 'done' }); live.close(); await request;
    });
    expect(result.current.provider).toBe('Real AI · test-model');
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(1);
    expect(result.current.caption).toBe('A cell holds one value.');
    expect(result.current.objects).toHaveLength(1);
    await finish(0);
    expect(result.current.caption).toBe('A row runs across.');
    expect(result.current.objects).toHaveLength(2);
    await finish(1);
    expect(result.current.busy).toBe(false);
    expect(result.current.status).toContain('Explanation complete');
    const saved = vi.mocked(saveSession).mock.calls.at(-1)![0];
    expect(saved.events.filter(e => e.kind === 'audio')).toHaveLength(2);
    expect(saved.events.filter(e => e.kind === 'audio.end')).toHaveLength(2);
    expect(saved.lessonId).toBe('explore');
  });
  it('pauses explicitly, resumes the same beat without duplicate drawing, and then continues', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(line({ type: 'beat', say: 'First idea.', ops: [{ op: 'note', text: 'First idea' }] }) + line({ type: 'beat', say: 'Second idea.', ops: [] }) + line({ type: 'done' }))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Photosynthesis'); });
    act(() => result.current.pause()); await flush();
    expect(result.current.paused).toBe(true);
    expect(audio.clips).toHaveLength(1);
    act(() => result.current.resume()); await flush();
    expect(audio.clips[1].text).toBe('First idea.');
    expect(result.current.objects).toHaveLength(1);
    await finish(1); expect(audio.clips[2].text).toBe('Second idea.');
    await finish(2); expect(result.current.busy).toBe(false);
  });
  it('aborts old topics and unmount, ignores stale bytes, and keeps board interaction non-interrupting', async () => {
    const old = stream(); const next = stream(); const calls: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => { calls.push(init.signal as AbortSignal); return Promise.resolve(calls.length === 1 ? old.response : next.response); }));
    const { result, unmount } = renderHook(() => useExplore(config));
    act(() => { void result.current.request('Old topic'); }); await flush();
    act(() => { void result.current.request('How to send an email'); }); await flush();
    expect(calls[0].aborted).toBe(true);
    await act(async () => { old.send({ type: 'beat', say: 'Stale!', ops: [] }); old.close(); next.send({ type: 'beat', say: 'Open your inbox.', ops: [{ op: 'note', text: 'Inbox' }] }); });
    expect(result.current.messages.some(m => m.text === 'Stale!')).toBe(false);
    const stops = audio.stops;
    act(() => { result.current.onView({ x: 10, y: 20, w: 600, h: 400 }, { x: 10, y: 20, zoom: 1 }); });
    expect(audio.stops).toBe(stops);
    unmount(); expect(calls[1].aborted).toBe(true); next.close(); await flush();
  });
  it('reports API failures honestly, retries the same topic and sends follow-up history', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValue(new Response(line({ type: 'beat', say: 'Email is a digital message.', ops: [] }) + line({ type: 'done' })));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Email'); });
    expect(result.current.error).toContain('unavailable'); expect(result.current.busy).toBe(false);
    await act(async () => { await result.current.retry(); });
    expect(result.current.error).toBe('');
    await act(async () => { await result.current.request('Email', 'What is a subject?'); });
    const body = JSON.parse(fetcher.mock.calls[2][1].body);
    expect(body).toMatchObject({ topic: 'Email', question: 'What is a subject?', level: 'normal' });
    expect(body.log.some((m: any) => m.text === 'Email is a digital message.')).toBe(true);
  });
  it('records audio end synchronously on Stop so replays never contain an open cancelled clip', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(line({ type: 'beat', say: 'Still speaking.', ops: [] }) + line({ type: 'done' }))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Sound'); });
    act(() => result.current.stop());
    const saved = vi.mocked(saveSession).mock.calls.at(-1)![0];
    expect(saved.events.filter(e => e.kind === 'audio')).toHaveLength(1);
    expect(saved.events.filter(e => e.kind === 'audio.end')).toHaveLength(1);
    expect(result.current.busy).toBe(false);
    expect(result.current.status).toContain('Stopped');
  });
  it('limits streamed beats to fourteen and rejects empty output rather than substituting a canned lesson', async () => {
    const many = Array.from({ length: 18 }, (_, i) => line({ type: 'beat', say: `Idea ${i}.`, ops: [] })).join('');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(many + line({ type: 'done' }))).mockResolvedValueOnce(new Response(line({ type: 'done' }))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Any topic'); });
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(1);
    for (let i = 0; i < 14; i++) await finish(i);
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(14);
    await act(async () => { await result.current.request('Empty topic'); });
    expect(result.current.error).toContain('no explanation');
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(0);
  });
  it('accepts a final NDJSON event without newline and rejects incomplete streams', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(line({ type: 'beat', say: 'One idea.', ops: [] }) + JSON.stringify({ type: 'done' }))).mockResolvedValueOnce(new Response(line({ type: 'provider', name: 'AI' })));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('One'); }); expect(result.current.error).toBe('');
    await act(async () => { await result.current.request('Two'); }); expect(result.current.error).toContain('ended early');
  });

});

const cb = (chapter: string, say: string, nodes: any[], extra: Record<string, unknown> = {}) => ({ type: 'beat', chapter, say, add: { nodes, edges: [] }, ...extra });
const loanClass = [
  { type: 'provider', name: 'AI', model: 'm' },
  { type: 'plan', chapters: ['What is a *loan*?', 'Check'], approach: 'story', look: 'visual', way: 'auto', variety: ['chart', 'pie', 'cycle'] },
  { type: 'sources', sources: [{ title: 'Wikipedia: Loan', url: 'https://en.wikipedia.org/wiki/Loan' }, { title: 'bad', url: 'javascript:alert(1)' }] },
  cb('What is a *loan*?', 'A loan is money you borrow now. You pay it back later.', [{ id: 'loan', kind: 'point', label: 'A loan', detail: 'Money you borrow now and pay back later.' }], { field: 'business' }),
  cb('What is a *loan*?', 'Let us use an example. This is Tunde. Tunde drives a keke.', [{ id: 'tunde', kind: 'person', label: 'Tunde', detail: 'Drives a keke.', look: 'man' }, { id: 'fee', kind: 'stat', label: 'Interest', value: '18%' }]),
  cb('Your *turn*', 'Now it is your turn. What happens to total interest over a longer time? Pick one.', [], { check: { question: 'Longer time, total interest…', options: ['Goes up', 'Goes down', 'Same'], answer: 0, explain: 'More months of balance means more interest.' } }),
  cb('Your *turn*', 'Remember these things.', [{ id: 'r', kind: 'recap', items: ['A loan is paid back.', 'Interest is the extra.'] }]),
  { type: 'done' },
];

describe('open board: scenes, written points, Sabi and the check', () => {
  it('writes each scene heading on the canvas, keeps earlier scenes, and derives notes from the written points', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(loanClass.map(line).join(''))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('How does a loan work?'); });
    expect(result.current.field).toBe('business');
    expect(result.current.approach).toBe('story');
    expect(result.current.plan).toEqual(['What is a loan?', 'Check']);
    expect(result.current.planStyle).toEqual({ look: 'visual', way: 'auto', variety: ['chart', 'pie', 'cycle'] });
    expect(result.current.sources).toEqual([{ title: 'Wikipedia: Loan', url: 'https://en.wikipedia.org/wiki/Loan' }]);
    await playUntil(() => result.current.check?.state === 'waiting');
    expect(result.current.chapters.map(c => c.title)).toEqual(['What is a loan?', 'Your turn']);
    expect(result.current.notes.map(n => [n.chapter, n.text, n.ref])).toEqual([[0, 'Money you borrow now and pay back later.', 'c0-n-loan'], [0, 'Tunde: Drives a keke.', 'c0-n-tunde'], [0, 'Interest: 18%', 'c0-n-fee']]);
    const [first, second] = result.current.chapters.map(c => c.rect);
    expect(second.y).toBeGreaterThan(first.y + first.h + 100);
    const head = result.current.objects.find(o => o.id === 'c0-head')!;
    expect(head.block?.type === 'heading' && head.block.title.lines.join(' ')).toContain('*loan*');
    expect(result.current.objects.some(o => o.block?.type === 'frame' || o.block?.type === 'note')).toBe(false);
  });
  it('Sabi travels to a block before it appears, then points at it; he stays on the board and shows his mood', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(loanClass.map(line).join(''))));
    const { result } = renderHook(() => useExplore(config));
    act(() => { result.current.onView({ x: 0, y: 0, w: 1200, h: 800 }, { x: 0, y: 0, zoom: 1 }); });
    await act(async () => { await result.current.request('Loans'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    // the heading is first: Sabi goes there to write it
    expect(result.current.pointer).toMatchObject({ visible: true, mode: 'write' });
    // first sentence done: now he is on his way to the first block, which is not drawn until he arrives
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); audio.clips[0].finish(true); await Promise.resolve(); await vi.advanceTimersByTimeAsync(20); });
    expect(result.current.pointer.mode).toBe('draw');
    const target = { x: result.current.pointer.x, y: result.current.pointer.y };
    expect(result.current.objects.some(o => o.id === 'c0-n-loan')).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(820); });
    const block = result.current.objects.find(o => o.id === 'c0-n-loan')!;
    expect(block).toBeTruthy();
    expect(Math.abs(target.x - block.x)).toBeLessThan(10); expect(Math.abs(target.y - block.y)).toBeLessThan(10);
    expect(result.current.mood).toBe('drawing');
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    expect(result.current.pointer.mode).toBe('point');
    expect(result.current.pointer.x).toBeGreaterThan(block.x + block.w - 1);
    act(() => result.current.stop());
    expect(result.current.pointer.visible).toBe(true); // he rests beside the scene
    expect(result.current.mood).toBe('idle');
  });
  it('waits for the learner on a check, celebrates or says oops, then explains without calling the model again', async () => {
    const fetcher = vi.fn(async () => new Response(loanClass.map(line).join('')));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('How does a loan work?'); });
    await playUntil(() => result.current.check?.state === 'waiting');
    expect(result.current.check).toMatchObject({ question: 'Longer time, total interest…', state: 'waiting', options: ['Goes up', 'Goes down', 'Same'] });
    expect(result.current.status).toBe('Your turn'); expect(result.current.mood).toBe('yourTurn');
    const clips = audio.clips.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(audio.clips.length).toBe(clips);
    act(() => result.current.answerCheck(1));
    expect(result.current.check).toMatchObject({ picked: 1, state: 'answered' });
    expect(result.current.mood).toBe('oops');
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(audio.clips.at(-1)!.text).toContain('Not quite.');
    const card = result.current.objects.find(o => o.id === result.current.check!.objectId)!;
    expect(card.block?.type === 'check' && card.block.explain?.lines.join(' ')).toContain('More months');
    await playUntil(() => !result.current.busy);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.current.objects.some(o => o.id === 'c1-n-r')).toBe(true); // the recap comes after the check
    expect(result.current.notes.map(n => n.text)).toContain('Interest is the extra.');
    const saved = vi.mocked(saveSession).mock.calls.at(-1)![0];
    expect(saved.field).toBe('business');
    expect(saved.generatedBeats!.find(b => b.beat?.check)?.picked).toBe(1);
  });
  it('celebrates a right answer and lets the learner skip', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(loanClass.map(line).join(''))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Loans'); });
    await playUntil(() => result.current.check?.state === 'waiting');
    act(() => result.current.answerCheck(0));
    expect(result.current.mood).toBe('celebrate');
    const { result: r2 } = renderHook(() => useExplore(config));
    await act(async () => { await r2.current.request('Loans'); });
    await playUntil(() => r2.current.check?.state === 'waiting');
    act(() => r2.current.skipCheck());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(r2.current.check?.state).toBe('skipped');
    expect(audio.clips.at(-1)!.text).toContain('The answer is A');
  });
  it('sends the level and puts a follow-up answer in a new scene, leaving earlier scenes exactly as they were', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(loanClass.slice(0, 5).map(line).join('') + line({ type: 'done' })))
      .mockResolvedValueOnce(new Response([cb('What is a *loan*?', 'Collateral is something you promise.', [{ id: 'loan', kind: 'point', label: 'Collateral', detail: 'Something you promise to give if you cannot pay.' }]), { type: 'done' }].map(line).join('')));
    vi.stubGlobal('fetch', fetcher);
    const { result } = renderHook(() => useExplore(config, { level: 'easy', look: 'visual', way: 'sum', learner: { name: 'Ada', age: '10-13' } }));
    await act(async () => { await result.current.request('Loans', undefined, false, { outline: ['What is a loan', 'Your turn'], note: 'Use a market example' }); });
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ level: 'easy', look: 'visual', way: 'sum', learner: { name: 'Ada', age: '10-13' }, outline: ['What is a loan', 'Your turn'], note: 'Use a market example' });
    await playUntil(() => !result.current.busy);
    const before = result.current.objects.filter(o => o.chapter === 0).map(o => JSON.stringify({ ...o, createdAt: 0 }));
    await act(async () => { await result.current.request('Loans', 'What is collateral?'); });
    await playUntil(() => !result.current.busy);
    expect(result.current.chapters).toHaveLength(2);
    expect(result.current.objects.filter(o => o.chapter === 0).map(o => JSON.stringify({ ...o, createdAt: 0 }))).toEqual(before);
    expect(result.current.objects.some(o => o.id === 'c1-n-loan')).toBe(true);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).chapters).toEqual(['What is a loan?']);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).outline).toBeUndefined(); // a follow-up does not resend the plan
  });
  it('moves the camera with goToChapter', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(loanClass.map(line).join(''))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Loans'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    act(() => result.current.goToChapter(0));
    const r = result.current.chapters[0].rect;
    expect(result.current.focus!.rect.x).toBeLessThanOrEqual(r.x); expect(result.current.focus!.rect.y).toBeLessThanOrEqual(r.y);
  });
  it('builds a diagram tile by tile as Sabi talks, and shows it whole when the class ends', async () => {
    const d = { id: 'how', kind: 'diagram', shape: 'flow', nodes: [{ id: 'a', label: 'Buy' }, { id: 'b', label: 'Sell' }, { id: 'c', label: 'Save' }] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response([cb('How a *shop* works', 'First you buy.', [d], { show: ['a'] }), cb('How a *shop* works', 'Then you sell.', [], { show: ['b'] }), { type: 'done' }].map(line).join(''))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Shop'); });
    const shown = () => { const o = result.current.objects.find(x => x.id === 'c0-n-how'); return o && o.block?.type === 'node' ? o.block.graph!.shown : null; };
    await playUntil(() => !!shown());
    expect(shown()).toEqual(['a']);
    await playUntil(() => (shown()?.length ?? 0) >= 2);
    expect(shown()).toEqual(['a', 'b']);
    await playUntil(() => !result.current.busy);
    expect(shown()).toEqual(['a', 'b', 'c']);
  });
});
