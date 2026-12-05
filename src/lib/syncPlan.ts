// Pure decisions for keeping classes and settings the same on every device. No storage, no network: unit tested.
// The engine that acts on these is src/lib/sync.ts.

/** A class saved on this device. version = its updatedAt (or createdAt for old replays). */
export interface LocalClass { id: string; version: number }
/** A class as the account lists it. deletedAt is set when it was deleted on some device (a tombstone). */
export interface RemoteEntry { id: string; updatedAt: number; deletedAt: number | null }

export interface PlanInput {
  userId: string;
  local: LocalClass[];
  /** Account classes: the whole list, or only the changes since the last pull (complete: false). */
  remote: RemoteEntry[];
  complete: boolean;
  /** Version this device and the account last agreed on, per class id. */
  known: Record<string, number>;
  /** Classes deleted on this device that the account may still have: id → when. */
  deletes: Record<string, number>;
  /** Which account each class on this device came from or went to. A class with no owner was made as a guest. */
  owners: Record<string, string>;
  /** Classes the account refused as too big: never sent again from this device. */
  skip?: Record<string, true>;
}

export type SyncAction =
  | { type: 'upload'; id: string }
  | { type: 'download'; id: string }
  /** The account deleted it after this device's last change. */
  | { type: 'deleteLocal'; id: string }
  | { type: 'deleteRemote'; id: string; at: number }
  /** Both sides changed since they last agreed: keep the device copy under a new id and take the account copy. */
  | { type: 'keepBoth'; id: string }
  /** Both sides already agree on this version. */
  | { type: 'agree'; id: string; version: number }
  /** Nothing to do any more for this id: drop the pending delete and the known version. */
  | { type: 'forget'; id: string };

/**
 * Decide what to do for every class. Rules:
 * - Never upload a class this device got from a different account.
 * - Last write wins by updatedAt; a delete is a write at its deletedAt.
 * - When both sides changed since they last agreed, keep both.
 * - On any doubt, keep the class.
 */
export function planClassSync(input: PlanInput): SyncAction[] {
  const { userId, known, deletes, owners, complete } = input;
  const skip = input.skip ?? {};
  const local = new Map(input.local.map((c) => [c.id, c.version]));
  const remote = new Map(input.remote.map((r) => [r.id, r]));
  const ids = new Set<string>([...local.keys(), ...remote.keys(), ...Object.keys(deletes).filter((id) => owners[id] === userId)]);
  if (!complete) for (const id of Object.keys(known)) ids.add(id);
  const out: SyncAction[] = [];

  for (const id of ids) {
    const owner = owners[id];
    const L = local.get(id);
    const D = owner === userId ? deletes[id] : undefined;
    const K = known[id];
    // In a partial list, a class that did not change still has the version both sides agreed on.
    const R: RemoteEntry | undefined = remote.get(id) ?? (!complete && K !== undefined ? { id, updatedAt: K, deletedAt: null } : undefined);

    if (L !== undefined && owner !== undefined && owner !== userId) continue; // another account's class on this device

    if (L === undefined) {
      if (D !== undefined) {
        if (!R) { out.push(K === undefined ? { type: 'forget', id } : { type: 'deleteRemote', id, at: D }); continue; }
        if (R.deletedAt !== null) { out.push({ type: 'forget', id }); continue; }
        out.push(R.updatedAt > D ? { type: 'download', id } : { type: 'deleteRemote', id, at: D });
        continue;
      }
      if (!R || R.deletedAt !== null) { if (K !== undefined) out.push({ type: 'forget', id }); continue; }
      // Missing here but in the account: bring it back rather than lose it.
      if (owner === undefined || owner === userId) out.push({ type: 'download', id });
      continue;
    }

    if (skip[id]) continue;
    if (!R) { out.push({ type: 'upload', id }); continue; }
    if (R.deletedAt !== null) {
      out.push(L > R.deletedAt ? { type: 'upload', id } : { type: 'deleteLocal', id });
      continue;
    }
    if (L === R.updatedAt) { if (K !== L) out.push({ type: 'agree', id, version: L }); continue; }
    if (K !== undefined && L !== K && R.updatedAt !== K && L > K && R.updatedAt > K) { out.push({ type: 'keepBoth', id }); continue; }
    out.push(L > R.updatedAt ? { type: 'upload', id } : { type: 'download', id });
  }
  return out;
}

/* ---------------- settings ---------------- */

/** Settings that belong to one device only and are never sent to the account. */
export const DEVICE_ONLY_PREFS = ['aiOn'] as const;

interface WithProfile { profile?: { done?: boolean } | null }

/**
 * Which settings win when this device and the account differ.
 * The first-time questions are never asked twice: a finished set of answers beats an unfinished one, whatever the time.
 * Otherwise the newer change wins. 'none' means they agree (or both are empty).
 */
export function pickPrefs<P extends WithProfile>(local: P, localAt: number, remote: P | null, remoteAt: number): 'local' | 'remote' | 'none' {
  if (!remote) return 'local';
  const ld = !!local.profile?.done, rd = !!remote.profile?.done;
  if (rd && !ld) return 'remote';
  if (ld && !rd) return 'local';
  if (remoteAt > localAt) return 'remote';
  if (localAt > remoteAt) return 'local';
  return 'none';
}

/** The settings to send: everything except device-only keys. */
export function sharedPrefs<P extends object>(p: P): Partial<P> {
  const out: Record<string, unknown> = { ...(p as Record<string, unknown>) };
  for (const k of DEVICE_ONLY_PREFS) delete out[k];
  return out as Partial<P>;
}

/**
 * Settings from the account laid over this device's settings. Only keys this device knows, with the same kind of value,
 * are taken (so an old or odd server copy cannot break the app); device-only keys stay as they are.
 */
export function applyRemotePrefs<P extends object>(current: P, remote: Record<string, unknown>): P {
  const out: Record<string, unknown> = { ...(current as Record<string, unknown>) };
  for (const [k, v] of Object.entries(remote)) {
    if (!(k in out) || (DEVICE_ONLY_PREFS as readonly string[]).includes(k)) continue;
    const cur = out[k];
    if (v === null || cur === null) continue;
    if (typeof v !== typeof cur || Array.isArray(v) !== Array.isArray(cur)) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  return out as P;
}
