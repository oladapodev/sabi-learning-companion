/** Session recorder: append-only event log + pure state reconstruction for replay and export. */
import type { BoardObject, Camera, Rect } from '../board/types';
import type { Diagram } from '../../shared/diagram.mjs';

export type EventKind =
  | 'obj.add' | 'obj.patch' | 'obj.remove' | 'stroke'
  | 'chat' | 'caption' | 'status' | 'cursor' | 'focus' | 'camera'
  | 'audio' | 'audio.end' | 'step' | 'quiz' | 'end';

export interface RecEvent { t: number; kind: EventKind; payload: any }
export interface ChatMsg { id: string; from: 'tutor' | 'learner'; text: string; kind?: string; t: number }
export interface SavedBeat { say: string; chapter?: string; diagram: Diagram }
export interface Session { id: string; title: string; lessonId: string; createdAt: number; duration: number; events: RecEvent[]; version: 1; generatedBeats?: SavedBeat[]; updatedAt?: number }

export class Recorder {
  readonly t0: number;
  events: RecEvent[] = [];
  private lastStroke = new Map<string, number>();
  constructor(t0 = performance.now(), public onChange?: () => void) { this.t0 = t0; }
  now() { return Math.round(performance.now() - this.t0); }
  push(kind: EventKind, payload: any, t = this.now()) {
    this.events.push({ t, kind, payload: JSON.parse(JSON.stringify(payload ?? null)) });
    this.onChange?.();
  }
  /** In-progress pen points, throttled to ~8 per second per stroke. */
  stroke(id: string, points: Array<[number, number]>) {
    const t = this.now();
    if (t - (this.lastStroke.get(id) ?? -1e9) < 120) return;
    this.lastStroke.set(id, t);
    this.push('stroke', { id, points: points.map(([x, y]) => [Math.round(x), Math.round(y)]) }, t);
  }
  duration() { return this.events.length ? this.events[this.events.length - 1].t : 0; }
}

export function serialize(s: Session): string { return JSON.stringify(s); }
export function restore(json: string): Session {
  const s = JSON.parse(json);
  if (!s || s.version !== 1 || !Array.isArray(s.events)) throw new Error('Not a Sabi replay');
  s.events = s.events.filter((e: any) => e && typeof e.t === 'number' && typeof e.kind === 'string').sort((a: RecEvent, b: RecEvent) => a.t - b.t);
  return s as Session;
}

export interface ReplayState {
  objects: BoardObject[];
  chat: ChatMsg[];
  caption: string;
  status: string;
  cursor: { x: number; y: number; visible: boolean } | null;
  focus: Rect | null;
  camera: Camera | null;
  /** Audio clips that should be sounding at time t, with offset into the clip. */
  audio: Array<{ rid: string; start: number; offset: number }>;
  step: { index: number; label: string } | null;
}

/** Board/chat state at replay time t (ms). Objects keep their recorded createdAt shifted onto the replay clock. */
export function stateAt(events: RecEvent[], t: number): ReplayState {
  const objs = new Map<string, BoardObject>();
  const st: ReplayState = { objects: [], chat: [], caption: '', status: 'Ready', cursor: null, focus: null, camera: null, audio: [], step: null };
  const open = new Map<string, number>();
  for (const e of events) {
    if (e.t > t) break;
    const p = e.payload;
    switch (e.kind) {
      case 'obj.add': objs.set(p.id, { ...p, createdAt: e.t }); break;
      case 'obj.patch': { const o = objs.get(p.id); if (o) objs.set(p.id, { ...o, ...p.patch, createdAt: p.patch?.drawMs === 0 ? o.createdAt - (o.drawMs ?? 0) : p.patch?.createdAt !== undefined ? e.t : o.createdAt }); break; }
      case 'obj.remove': for (const id of [].concat(p.ids ?? p.id)) objs.delete(id); break;
      case 'stroke': objs.set(`draft-${p.id}`, { id: `draft-${p.id}`, kind: 'freehand', x: 0, y: 0, w: 1, h: 1, points: p.points, author: 'learner', createdAt: e.t, seed: 1, tone: 'ink', tool: 'pen' }); break;
      case 'chat': st.chat.push({ ...p, t: e.t }); break;
      case 'caption': st.caption = p.text ?? ''; break;
      case 'status': st.status = p.status; break;
      case 'cursor': st.cursor = p; break;
      case 'focus': st.focus = p.rect; break;
      case 'camera': st.camera = p; break;
      case 'audio': open.set(p.rid, e.t); break;
      case 'audio.end': open.delete(p.rid); break;
      case 'step': st.step = p; break;
      case 'quiz': { const o = objs.get(p.quizId); if (o) objs.set(o.id, { ...o, picked: p.option, correct: p.correct }); break; }
    }
    if (e.kind === 'obj.add' && String(p.id).startsWith('l-ink')) objs.delete(`draft-${p.id}`);
  }
  st.objects = [...objs.values()];
  st.audio = [...open.entries()].map(([rid, start]) => ({ rid, start, offset: t - start }));
  return st;
}

export const chapters = (events: RecEvent[]) => events.filter((e) => e.kind === 'step').map((e) => ({ t: e.t, label: e.payload.label as string, index: e.payload.index as number }));

/* ---------------- IndexedDB persistence ---------------- */
const DB = 'sabi-replays', STORE = 'sessions';
function db(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, bad) => {
    const transaction = d.transaction(STORE, mode);
    const r = fn(transaction.objectStore(STORE));
    transaction.oncomplete = () => { const value = r.result; d.close(); ok(value); };
    transaction.onerror = () => { d.close(); bad(transaction.error); };
    transaction.onabort = () => { d.close(); bad(transaction.error ?? new Error('Replay storage transaction aborted')); };
  });
}
export const saveSession = (s: Session) => tx('readwrite', (st) => st.put(s));
export const deleteSession = (id: string) => tx('readwrite', (st) => st.delete(id));
export const getSession = (id: string) => tx<Session | undefined>('readonly', (st) => st.get(id));
export async function listSessions(): Promise<Array<Omit<Session, 'events'> & { events: number }>> {
  const all = await tx<Session[]>('readonly', (st) => st.getAll());
  return all.filter((s) => s.events.length > 2 || s.generatedBeats?.length).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)).map((s) => ({ ...s, events: s.events.length }));
}
