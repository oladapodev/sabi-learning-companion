// Keeps saved classes the same on every device signed in to one account.
// Guests stay device-only. Never blocks the page, retries quietly when offline, and never deletes a class on doubt.
// Started and stopped by src/app/useAccount.tsx. Decisions: planClassSync in ./syncPlan.ts. Server: server/accountSync.mjs.
import { useSyncExternalStore } from 'react';
import { account } from './account';
import { planClassSync, type LocalClass, type RemoteEntry } from './syncPlan';
import { LIBRARY_EVENT, deleteSession, getSession, listSessions, saveSession, type LibraryChange, type Session } from '../engine/recorder';

export type SyncState = 'off' | 'syncing' | 'ok' | 'offline' | 'error';
export interface SyncStatus {
  state: SyncState;
  /** When this device and the account last fully agreed. */
  lastAt: number | null;
  /** Changes on this device not yet in the account. */
  pending: number;
  /** A plain message when state is 'error'. */
  message?: string;
}

/* ---------------- small persistent memory (localStorage) ---------------- */
const META = 'sabi.sync.v1';
interface UserMeta { since: number; lastAt: number | null; known: Record<string, number>; skip: Record<string, true> }
interface Meta { owners: Record<string, string>; deletes: Record<string, number>; users: Record<string, UserMeta> }
const emptyUser = (): UserMeta => ({ since: 0, lastAt: null, known: {}, skip: {} });
function readMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META) ?? '{}');
    return { owners: m.owners && typeof m.owners === 'object' ? m.owners : {}, deletes: m.deletes && typeof m.deletes === 'object' ? m.deletes : {}, users: m.users && typeof m.users === 'object' ? m.users : {} };
  } catch { return { owners: {}, deletes: {}, users: {} }; }
}
function writeMeta(m: Meta) { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode or full: sync still works this visit */ } }
function edit(fn: (m: Meta, u: UserMeta) => void) {
  const m = readMeta();
  const u = userId ? (m.users[userId] ||= emptyUser()) : emptyUser();
  fn(m, u);
  writeMeta(m);
}

/* ---------------- status ---------------- */
let status: SyncStatus = { state: 'off', lastAt: null, pending: 0 };
const listeners = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  const next = { ...status, ...p };
  if (next.state !== 'error') delete next.message;
  if (next.state === status.state && next.lastAt === status.lastAt && next.pending === status.pending && next.message === status.message) return;
  status = next;
  for (const f of listeners) f();
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const getSyncStatus = () => status;
/** Live sync status for the interface: { state, lastAt, pending }. */
export function useSync(): SyncStatus { return useSyncExternalStore(subscribe, getSyncStatus, getSyncStatus); }

/* ---------------- engine ---------------- */
let userId: string | null = null;
let generation = 0;
const uploads = new Set<string>();
let fullNext = true;
let running = false, again = false;
let retryTimer = 0, pushTimer = 0, pollTimer = 0, firstPushAt = 0;
let retryMs = 5000;
const PUSH_DEBOUNCE = 4000, PUSH_MAX_WAIT = 30_000, POLL_MS = 2 * 60_000;

/** Same rule as the class list: a class with nothing in it is a failed start and is not kept anywhere. */
const worthKeeping = (s: { events: unknown[] | number; generatedBeats?: unknown[] }) => (typeof s.events === 'number' ? s.events : s.events.length) > 2 || !!s.generatedBeats?.length;
/** Same id rule as the server (server/accountSync.mjs). */
const SYNC_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const versionOf = (s: { updatedAt?: number; createdAt: number }) => s.updatedAt ?? s.createdAt;

const pendingCount = () => {
  const m = readMeta();
  return uploads.size + Object.keys(m.deletes).filter((id) => userId && m.owners[id] === userId).length;
};

/** Begin keeping this account's classes in step. Safe to call again for the same account (it pulls again). */
export function startSync(id: string) {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  if (userId === id) { requestSync(); return; }
  stopSync();
  userId = id; generation++;
  fullNext = true;
  const u = readMeta().users[id];
  setStatus({ state: 'syncing', lastAt: u?.lastAt ?? null, pending: 0 });
  addEventListener(LIBRARY_EVENT, onLibrary as EventListener);
  addEventListener('online', onOnline); addEventListener('focus', onFocus);
  pollTimer = window.setInterval(() => { if (document.visibilityState === 'visible') requestSync(); }, POLL_MS);
  requestSync();
}

/** Stop syncing (signed out). Classes on this device stay where they are. */
export function stopSync() {
  if (typeof window === 'undefined') return;
  generation++;
  userId = null;
  uploads.clear();
  clearTimeout(retryTimer); clearTimeout(pushTimer); clearInterval(pollTimer);
  removeEventListener(LIBRARY_EVENT, onLibrary as EventListener);
  removeEventListener('online', onOnline); removeEventListener('focus', onFocus);
  setStatus({ state: 'off', lastAt: null, pending: 0 });
}

/** Pull changes from the account (and push anything waiting). Never throws. */
export function requestSync(full = false) {
  if (full) fullNext = true;
  void run();
}

let lastFocus = 0;
function onFocus() { if (Date.now() - lastFocus > 30_000) { lastFocus = Date.now(); requestSync(); } }
function onOnline() { retryMs = 5000; requestSync(); }

// Deletes are remembered even when signed out, so the account hears about them at the next sign-in.
if (typeof window !== 'undefined') {
  addEventListener(LIBRARY_EVENT, ((e: CustomEvent<LibraryChange>) => {
    const c = e.detail;
    if (!c || c.from !== 'local' || c.kind !== 'delete') return;
    const m = readMeta();
    if (!m.owners[c.id]) return; // never reached an account
    m.deletes[c.id] = Date.now();
    writeMeta(m);
  }) as EventListener);
}

function onLibrary(e: CustomEvent<LibraryChange>) {
  const c = e.detail;
  if (!c || c.from !== 'local' || !userId) return;
  const m = readMeta();
  const owner = m.owners[c.id];
  if (owner && owner !== userId) return;
  // A class made while signed in belongs to this account, even if it is pushed later.
  if (!owner && c.kind === 'save') { m.owners[c.id] = userId; writeMeta(m); }
  if (c.kind === 'save') uploads.add(c.id); else uploads.delete(c.id);
  setStatus({ pending: pendingCount() });
  // Classes are saved often while they play: wait for a quiet moment, but never longer than PUSH_MAX_WAIT.
  const t = Date.now();
  if (!firstPushAt) firstPushAt = t;
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => { firstPushAt = 0; void run(); }, Math.max(0, Math.min(PUSH_DEBOUNCE, firstPushAt + PUSH_MAX_WAIT - t)));
}

class Offline extends Error {}
class Stale extends Error {}
/** Unwraps an account call; network failures become Offline. */
function must<T>(r: ({ ok: true } & T) | { ok: false; error: string; status?: number }): T {
  if (r.ok) return r;
  if (r.status === undefined) throw new Offline(r.error);
  const e = new Error(r.error) as Error & { status?: number };
  e.status = r.status;
  throw e;
}

async function run() {
  if (!userId) return;
  if (running) { again = true; return; }
  running = true;
  const gen = generation;
  try {
    do {
      again = false;
      await syncOnce(gen);
    } while (again && gen === generation);
    if (gen === generation) { retryMs = 5000; }
  } catch (e) {
    if (gen !== generation || e instanceof Stale) return;
    const status = (e as { status?: number }).status;
    if (status === 401) { setStatus({ state: 'off', pending: pendingCount() }); return; } // signed out elsewhere; useAccount will notice
    const offline = e instanceof Offline || (typeof navigator !== 'undefined' && navigator.onLine === false);
    setStatus(offline ? { state: 'offline', pending: pendingCount() } : { state: 'error', pending: pendingCount(), message: (e as Error).message || 'Your classes could not be saved to your account. Sabi will try again.' });
    again = false;
    clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => requestSync(), retryMs);
    retryMs = Math.min(retryMs * 2, 5 * 60_000);
  } finally {
    running = false;
    // A different account started while this run was busy, or more changes came in.
    if (userId && (again || gen !== generation)) { again = false; void run(); }
  }
}

async function syncOnce(gen: number) {
  const uid = userId!;
  const check = () => { if (gen !== generation || userId !== uid) throw new Stale(); };
  setStatus({ state: 'syncing', pending: pendingCount() });

  let meta = readMeta();
  const u = meta.users[uid] ?? emptyUser();
  const full = fullNext || !u.since;
  const listed = must(await account.classes(full ? 0 : u.since));
  check();

  // Ids the account cannot hold (an odd imported file) stay on this device only.
  const localList = (await listSessions()).filter((x) => worthKeeping(x) && SYNC_ID.test(x.id));
  check();
  const local: LocalClass[] = localList.map((s) => ({ id: s.id, version: versionOf(s) }));
  const remote: RemoteEntry[] = listed.classes.map((c) => ({ id: c.id, updatedAt: c.updatedAt, deletedAt: c.deletedAt }));
  // Pushes waiting from this visit are in the plan already (their version is newer than known); clear the queue.
  uploads.clear();
  meta = readMeta();
  const actions = planClassSync({ userId: uid, local, remote, complete: full, known: u.known, deletes: meta.deletes, owners: meta.owners, skip: u.skip });

  let problem: string | null = null;
  for (const a of actions) {
    check();
    try {
      switch (a.type) {
        case 'agree': edit((m, mu) => { mu.known[a.id] = a.version; m.owners[a.id] = uid; }); break;
        case 'forget': edit((m, mu) => { delete m.deletes[a.id]; delete mu.known[a.id]; }); break;
        case 'upload': await upload(a.id, uid, check); break;
        case 'download': await download(a.id, uid, check); break;
        case 'deleteLocal': {
          await deleteSession(a.id, 'sync');
          edit((m, mu) => { delete mu.known[a.id]; delete m.deletes[a.id]; });
          break;
        }
        case 'deleteRemote': {
          const r = must(await account.deleteClass(a.id, a.at)); check();
          if (r.deleted) edit((m, mu) => { delete m.deletes[a.id]; delete mu.known[a.id]; });
          else { edit((m) => { delete m.deletes[a.id]; }); await download(a.id, uid, check); } // changed elsewhere after the delete: keep it
          break;
        }
        case 'keepBoth': {
          const mine = await getSession(a.id); check();
          if (mine) {
            const copy: Session = { ...mine, id: `${mine.id.slice(0, 100)}-copy-${Math.random().toString(36).slice(2, 8)}`, title: `${mine.title} (copy)` };
            await saveSession(copy, 'sync');
            edit((m) => { m.owners[copy.id] = uid; });
            await upload(copy.id, uid, check);
          }
          await download(a.id, uid, check);
          break;
        }
      }
    } catch (e) {
      if (e instanceof Offline || e instanceof Stale) throw e;
      const st = (e as { status?: number }).status;
      if (st === 401) throw e;
      if (st === 413) { edit((_m, mu) => { mu.skip[a.id] = true; }); continue; } // too big for the account: it stays on this device
      problem = (e as Error).message; // e.g. the account is full; keep going with the rest
    }
  }
  check();
  const now = Date.now();
  edit((_m, mu) => { mu.since = listed.serverTime; if (!problem) mu.lastAt = now; });
  fullNext = false;
  const lastAt = readMeta().users[uid]?.lastAt ?? null;
  setStatus(problem ? { state: 'error', lastAt, pending: pendingCount(), message: problem } : { state: 'ok', lastAt, pending: pendingCount() });
}

async function upload(id: string, uid: string, check: () => void) {
  const s = await getSession(id); check();
  if (!s || !worthKeeping(s)) return;
  const r = must(await account.putClass(s)); check();
  if (r.applied) { edit((m, mu) => { mu.known[id] = r.updatedAt; m.owners[id] = uid; }); return; }
  // The account has the same or a newer copy, or deleted it later than this change.
  if (r.deletedAt !== null && r.deletedAt !== undefined) { await deleteSession(id, 'sync'); edit((_m, mu) => { delete mu.known[id]; }); return; }
  if (r.updatedAt === versionOf(s)) { edit((m, mu) => { mu.known[id] = r.updatedAt; m.owners[id] = uid; }); return; }
  await download(id, uid, check);
}

async function download(id: string, uid: string, check: () => void) {
  const r = must(await account.getClass<Session>(id)); check();
  if (!r.class) return; // deleted meanwhile; the next pull sorts it out
  const s = r.class;
  if (!s || s.id !== id || s.version !== 1 || !Array.isArray(s.events)) return;
  // Do not overwrite a newer copy made here while we were downloading.
  const here = await getSession(id); check();
  if (here && versionOf(here) > r.updatedAt) { uploads.add(id); again = true; return; }
  await saveSession({ ...s, updatedAt: r.updatedAt }, 'sync');
  edit((m, mu) => { mu.known[id] = r.updatedAt; m.owners[id] = uid; delete m.deletes[id]; });
}

/** For tests. */
export const __syncTest = { readMeta, writeMeta, setStatus };
