// Keeps settings (voice, theme, level, look, way, the first-time answers…) the same on every device of one account.
// aiOn stays on each device (see DEVICE_ONLY_PREFS). Last change wins, but finished first-time answers always beat unfinished ones,
// so the questions are not asked again on a second device.
// Wire once, where prefs live (src/App.tsx, inside AccountProvider): usePrefsSync(prefs, setPrefs).
import { useEffect, useRef } from 'react';
import { account } from '../lib/account';
import { applyRemotePrefs, pickPrefs, sharedPrefs } from '../lib/syncPlan';
import { cleanProfile } from '../lib/profile';
import { FIELD_IDS } from '../../shared/fields.mjs';
import { useAccount } from './useAccount';

const META = 'sabi.prefs.sync.v1';
const PUSH_MS = 1500;

interface Meta { updatedAt: number; snapshot: string }
function readMeta(): Meta {
  try { const m = JSON.parse(localStorage.getItem(META) ?? '{}'); return { updatedAt: Number(m.updatedAt) || 0, snapshot: typeof m.snapshot === 'string' ? m.snapshot : '' }; }
  catch { return { updatedAt: 0, snapshot: '' }; }
}
function writeMeta(m: Meta) { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } }

type Prefsish = { profile: { done?: boolean } } & object;

export function usePrefsSync<P extends Prefsish>(prefs: P, setPrefs: (f: (p: P) => P) => void) {
  const { user, ready } = useAccount();
  const uid = ready ? user?.id ?? null : null;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  /** The account copy we just applied: it must not count as a change made here. */
  const applying = useRef<string | null>(null);
  const pushTimer = useRef(0);
  const pulled = useRef<string | null>(null);

  /** Send this device's settings. bump: give them a new time first (they must win even if they are older). */
  const push = (id: string, bump = false) => {
    clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(async () => {
      let m = readMeta();
      if (bump || !m.updatedAt) { m = { ...m, updatedAt: Date.now() }; writeMeta(m); }
      const r = await account.putPrefs(sharedPrefs(prefsRef.current), m.updatedAt);
      if (!r.ok || pulled.current !== id) return; // offline: the next pull or change sends it again
      if (!r.applied && r.prefs && r.updatedAt > m.updatedAt) take(r.prefs as Record<string, unknown>, r.updatedAt);
    }, PUSH_MS);
  };

  const take = (remote: Record<string, unknown>, at: number) => {
    setPrefs((p) => {
      const next = applyRemotePrefs(p, remote);
      const withProfile = { ...next, profile: cleanProfile((remote as { profile?: unknown }).profile ?? next.profile, FIELD_IDS) } as P;
      const snap = JSON.stringify(sharedPrefs(withProfile));
      applying.current = snap;
      writeMeta({ updatedAt: at, snapshot: snap });
      return withProfile;
    });
  };

  // Every change made here gets a time, signed in or not, so the newest change wins at the next sign-in.
  useEffect(() => {
    const snap = JSON.stringify(sharedPrefs(prefs));
    const m = readMeta();
    if (snap === m.snapshot) return;
    if (applying.current === snap) { applying.current = null; writeMeta({ ...m, snapshot: snap }); return; }
    // First run on this device: record what is there without calling it a change (a fresh device must not beat the account).
    writeMeta({ updatedAt: m.snapshot ? Date.now() : m.updatedAt, snapshot: snap });
    if (uid && pulled.current === uid && m.snapshot) push(uid);
  }, [prefs]); // eslint-disable-line react-hooks/exhaustive-deps

  // On sign-in and app start: pull, then decide which side wins. Again when the window comes back after a while.
  useEffect(() => {
    if (!uid) { pulled.current = null; return; }
    let alive = true, last = 0;
    const pull = async () => {
      last = Date.now();
      const r = await account.prefs<Record<string, unknown>>();
      if (!alive || !r.ok) return;
      const m = readMeta();
      const local = prefsRef.current as unknown as { profile: { done?: boolean } };
      const remote = r.prefs as { profile?: { done?: boolean } } | null;
      const side = pickPrefs(local, m.updatedAt, remote && typeof remote === 'object' ? remote as { profile: { done?: boolean } } : null, r.updatedAt);
      pulled.current = uid;
      if (side === 'remote' && r.prefs) take(r.prefs, r.updatedAt);
      else if (side === 'local') push(uid, !!local.profile?.done && !remote?.profile?.done && m.updatedAt <= r.updatedAt);
    };
    void pull();
    const onFocus = () => { if (Date.now() - last > 60_000) void pull(); };
    addEventListener('focus', onFocus);
    return () => { alive = false; removeEventListener('focus', onFocus); clearTimeout(pushTimer.current); };
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
}
