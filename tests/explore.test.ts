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
    expect(body).toMatchObject({ topic: 'Email', question: 'What is a subject?', level: 'beginner' });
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
  it('limits streamed beats to eight and rejects empty output rather than substituting a canned lesson', async () => {
    const many = Array.from({ length: 12 }, (_, i) => line({ type: 'beat', say: `Idea ${i}.`, ops: [] })).join('');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(many + line({ type: 'done' }))).mockResolvedValueOnce(new Response(line({ type: 'done' }))));
    const { result } = renderHook(() => useExplore(config));
    await act(async () => { await result.current.request('Any topic'); });
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(1);
    for (let i = 0; i < 8; i++) await finish(i);
    expect(result.current.messages.filter(m => m.from === 'tutor')).toHaveLength(8);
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
