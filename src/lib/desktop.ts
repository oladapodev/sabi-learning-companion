// The Sabi desktop app is this same web app in a window that can also see and control the computer.
// When it runs there, `window.sabi` is the bridge to the engine (desktop/APP_CONTRACT.md). In a normal
// browser the bridge is missing and everything here stays switched off.
import { useEffect, useState } from 'react';

export type Mode = 'auto' | 'step' | 'show' | 'teach';
/** A lesson on an app (mode 'teach', APP_CONTRACT.md v4): a tour of its parts, then practice steps the person does. */
export interface Lesson { title: string; phase: 'tour' | 'practice' | 'done'; parts: Array<{ n: number; kind: 'part' | 'do'; name: string; status: 'todo' | 'now' | 'done' | 'skipped' }>; at: number; say: string; picking: boolean }
export type Perm = 'ok' | 'needed' | 'off' | 'unavailable';
export interface Step { n: number; say: string; kind: string; target: string | null; status: 'doing' | 'done' | 'failed' | 'skipped'; ms: number | null; saw?: 'list' | 'picture' | null }
export interface Task { id: string; text: string; mode: Mode; app: string | null; status: 'starting' | 'looking' | 'thinking' | 'acting' | 'asking' | 'waiting' | 'done' | 'stopped' | 'error'; steps: Step[]; question: { text: string; kind?: 'yesno' | 'text' } | null; error: string | null; startedAt: number; endedAt: number | null; sees?: string | null;
  /** Words Sabi answers with when the task was a question ("What apps do I have?"). May be several lines. */
  answer?: string | null;
  lesson?: Lesson | null }
export interface HistoryItem { id: string; text: string; mode: Mode; app: string | null; result: 'done' | 'stopped' | 'error'; when: number; steps?: Step[]; answer?: string | null; lesson?: Lesson | null }
export interface HelperSettings {
  mode: Mode; speed: 'slow' | 'normal' | 'fast'; theme: 'dark' | 'light'; askWords: string[]; neverApps: string[]; stopKey: string;
  pointer: { color: string; size: 'small' | 'normal' | 'large'; ring: boolean }; voice: boolean; onTop: boolean; startAs: 'app' | 'bar'; useVision: boolean; realInput: 'ask' | 'yes' | 'no';
  hideOnTask?: boolean; windowOnly?: boolean; fitApp?: boolean;
  /** Share usage and error reports from the desktop engine (docs/reference/TELEMETRY.md). */
  telemetry?: boolean;
}
export interface DesktopState { platform: string; version?: string; shape?: 'app' | 'bar'; server?: string; settings: HelperSettings; perms: { see: Perm; control: Perm; point: Perm }; task: Task | null; history: HistoryItem[]; browser: { on: boolean; imported: { signins: number; bookmarks: number } | null } }
/** How the small bar's window is laid out now (desktop/lib/bar-layout.cjs): the pill grows to `side` of Sabi's circle, the bubble goes up or down. */
export interface BarInfo { open: boolean; side: 'left' | 'right'; up: boolean; width: number; bubble: number }
interface Bridge { call: (name: string, payload?: unknown) => Promise<unknown>; on: (event: string, handler: (data: never) => void) => void }

const bridge = (): Bridge | null => (typeof window !== 'undefined' ? ((window as unknown as { sabi?: Bridge }).sabi ?? null) : null);
/** True inside the Sabi desktop app. */
export const isDesktop = () => !!bridge()?.call;

/** A call that never shows an error (window moves, sizes): null when it did not work. */
export const quietCall = async <T = unknown>(name: string, payload?: unknown): Promise<T | null> => { try { return ((await bridge()?.call(name, payload)) as T) ?? null; } catch { return null; } };
/** Listen to one engine event. The bridge has no "off", so the handler is switched off instead. */
export function onDesktop<T>(event: string, handler: (data: T) => void) {
  let alive = true;
  bridge()?.on(event, ((data: T) => { if (alive) handler(data); }) as (data: never) => void);
  return () => { alive = false; };
}

export const running = (t: Task | null | undefined) => !!t && !['done', 'stopped', 'error'].includes(t.status);

/** Live state of the desktop engine, and a `call` that turns a refusal into a plain message instead of throwing. */
export function useDesktop() {
  const [state, setState] = useState<DesktopState | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const b = bridge(); if (!b) return;
    let alive = true;
    b.on('state', (s: DesktopState) => { if (alive) setState(s); });
    b.on('task', (t: Task) => { if (alive) setState((s) => (s ? { ...s, task: t } : s)); });
    b.call('state').then((s) => { if (alive) setState(s as DesktopState); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(''), 6000); return () => clearTimeout(t); }, [error]);
  const call = async <T = unknown>(name: string, payload?: unknown): Promise<T | null> => {
    const b = bridge(); if (!b) return null;
    try { return (await b.call(name, payload)) as T; } catch (e) { setError((e as Error)?.message || 'That did not work. Try again.'); return null; }
  };
  return { on: isDesktop(), state, call, error, clearTask: () => setState((s) => (s ? { ...s, task: null } : s)) };
}

export const MODES: Array<{ id: Mode; name: string; line: string }> = [
  { id: 'auto', name: 'Do it for me', line: 'Sabi does the whole task. You watch and can stop at any time.' },
  { id: 'step', name: 'Do one step', line: 'Sabi shows each step and does it after you say OK.' },
  { id: 'show', name: 'Show me', line: 'Sabi points and tells you. You do the clicks.' },
  { id: 'teach', name: 'Teach me', line: 'Sabi shows you each part of the app, answers what you ask, then you do the steps. Sabi does not click for you.' },
];
export const KIND: Record<string, string> = { open: 'Open', click: 'Click', type: 'Type', key: 'Press', scroll: 'Scroll', wait: 'Wait', look: 'Look', ask: 'Ask', done: 'Done', explain: 'Explain', do: 'You do' };
export const PERMS: Record<'see' | 'control' | 'point', [string, string]> = {
  see: ['See the screen', 'Sabi takes a picture of the screen to find things.'],
  control: ['Use the mouse and keyboard', 'Sabi clicks and types for you.'],
  point: ['Point on the screen', 'Sabi draws a ring on the thing it uses.'],
};
export const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
