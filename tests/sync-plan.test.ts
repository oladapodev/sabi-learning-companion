import { describe, it, expect } from 'vitest';
import { planClassSync, pickPrefs, applyRemotePrefs, sharedPrefs, type PlanInput } from '../src/lib/syncPlan';
import { syncWords } from '../src/app/SyncLine';

const U = 'user-1';
const plan = (p: Partial<PlanInput>) => planClassSync({ userId: U, local: [], remote: [], complete: true, known: {}, deletes: {}, owners: {}, ...p });
const live = (id: string, updatedAt: number) => ({ id, updatedAt, deletedAt: null });

describe('planClassSync', () => {
  it('uploads classes the account does not have, including ones made as a guest', () => {
    expect(plan({ local: [{ id: 'a', version: 5 }] })).toEqual([{ type: 'upload', id: 'a' }]);
    expect(plan({ local: [{ id: 'a', version: 5 }], owners: { a: U } })).toEqual([{ type: 'upload', id: 'a' }]);
  });

  it('never uploads a class this device got from another account', () => {
    expect(plan({ local: [{ id: 'a', version: 5 }], owners: { a: 'someone-else' } })).toEqual([]);
  });

  it('downloads classes missing here, and the newer copy wins', () => {
    expect(plan({ remote: [live('a', 5)] })).toEqual([{ type: 'download', id: 'a' }]);
    expect(plan({ local: [{ id: 'a', version: 3 }], remote: [live('a', 5)], known: { a: 3 } })).toEqual([{ type: 'download', id: 'a' }]);
    expect(plan({ local: [{ id: 'a', version: 7 }], remote: [live('a', 5)], known: { a: 5 } })).toEqual([{ type: 'upload', id: 'a' }]);
  });

  it('marks equal versions as agreed once, then does nothing', () => {
    expect(plan({ local: [{ id: 'a', version: 5 }], remote: [live('a', 5)] })).toEqual([{ type: 'agree', id: 'a', version: 5 }]);
    expect(plan({ local: [{ id: 'a', version: 5 }], remote: [live('a', 5)], known: { a: 5 } })).toEqual([]);
  });

  it('keeps both copies when both sides changed since they last agreed', () => {
    expect(plan({ local: [{ id: 'a', version: 8 }], remote: [live('a', 9)], known: { a: 5 } })).toEqual([{ type: 'keepBoth', id: 'a' }]);
  });

  it('applies tombstones: deletes here only when the delete is newer than the change here', () => {
    expect(plan({ local: [{ id: 'a', version: 5 }], remote: [{ id: 'a', updatedAt: 6, deletedAt: 6 }], known: { a: 5 } })).toEqual([{ type: 'deleteLocal', id: 'a' }]);
    expect(plan({ local: [{ id: 'a', version: 9 }], remote: [{ id: 'a', updatedAt: 6, deletedAt: 6 }], known: { a: 5 } })).toEqual([{ type: 'upload', id: 'a' }]);
    expect(plan({ remote: [{ id: 'a', updatedAt: 6, deletedAt: 6 }], known: { a: 5 } })).toEqual([{ type: 'forget', id: 'a' }]);
    expect(plan({ remote: [{ id: 'a', updatedAt: 6, deletedAt: 6 }] })).toEqual([]);
  });

  it('sends deletes made here, but a newer change elsewhere wins over the delete', () => {
    expect(plan({ remote: [live('a', 5)], known: { a: 5 }, deletes: { a: 7 }, owners: { a: U } })).toEqual([{ type: 'deleteRemote', id: 'a', at: 7 }]);
    expect(plan({ remote: [live('a', 9)], known: { a: 5 }, deletes: { a: 7 }, owners: { a: U } })).toEqual([{ type: 'download', id: 'a' }]);
    expect(plan({ remote: [{ id: 'a', updatedAt: 7, deletedAt: 7 }], deletes: { a: 7 }, owners: { a: U } })).toEqual([{ type: 'forget', id: 'a' }]);
    // a delete of another account's class is not sent with this account
    expect(plan({ remote: [], deletes: { a: 7 }, owners: { a: 'other' } })).toEqual([]);
  });

  it('a class missing here with no delete recorded is brought back, not deleted', () => {
    expect(plan({ remote: [live('a', 5)], known: { a: 5 }, owners: { a: U } })).toEqual([{ type: 'download', id: 'a' }]);
  });

  it('with a partial list, unchanged classes keep the agreed version', () => {
    // nothing changed: nothing to do
    expect(plan({ complete: false, local: [{ id: 'a', version: 5 }], known: { a: 5 }, owners: { a: U } })).toEqual([]);
    // changed here: upload
    expect(plan({ complete: false, local: [{ id: 'a', version: 6 }], known: { a: 5 }, owners: { a: U } })).toEqual([{ type: 'upload', id: 'a' }]);
    // new here: upload
    expect(plan({ complete: false, local: [{ id: 'b', version: 1 }] })).toEqual([{ type: 'upload', id: 'b' }]);
    // deleted here: send the delete
    expect(plan({ complete: false, known: { a: 5 }, deletes: { a: 8 }, owners: { a: U } })).toEqual([{ type: 'deleteRemote', id: 'a', at: 8 }]);
  });

  it('does not send classes the account refused as too big', () => {
    expect(plan({ local: [{ id: 'a', version: 5 }], skip: { a: true } })).toEqual([]);
  });
});

describe('settings merge', () => {
  const p = (done: boolean, theme = 'dark') => ({ theme, aiOn: true, profile: { done } });
  it('a finished set of first-time answers always wins', () => {
    expect(pickPrefs(p(false), 100, p(true), 1)).toBe('remote');
    expect(pickPrefs(p(true), 1, p(false), 100)).toBe('local');
  });
  it('otherwise the newer change wins; no account copy means send ours', () => {
    expect(pickPrefs(p(true), 1, p(true), 2)).toBe('remote');
    expect(pickPrefs(p(true), 3, p(true), 2)).toBe('local');
    expect(pickPrefs(p(true), 2, p(true), 2)).toBe('none');
    expect(pickPrefs(p(false), 0, null, 0)).toBe('local');
  });
  it('never sends or takes device-only settings, and ignores odd values', () => {
    expect(sharedPrefs({ theme: 'dark', aiOn: false })).toEqual({ theme: 'dark' });
    const cur = { theme: 'dark', aiOn: false, rate: 1, level: 'easy', profile: { done: false } };
    expect(applyRemotePrefs(cur, { theme: 'light', aiOn: true, rate: 'fast', level: 'deep', extra: 1, profile: { done: true } }))
      .toEqual({ theme: 'light', aiOn: false, rate: 1, level: 'deep', profile: { done: true } });
    expect(applyRemotePrefs(cur, { rate: Number.NaN, theme: null })).toEqual(cur);
  });
});

describe('sync line words', () => {
  const now = Date.UTC(2026, 11, 3, 12);
  it('says plainly where the classes are', () => {
    expect(syncWords({ state: 'off', lastAt: null, pending: 0 }, false)).toBe('Sign in to keep your classes on every device.');
    expect(syncWords({ state: 'ok', lastAt: now - 2 * 60_000, pending: 0 }, true, now)).toBe('Saved to your account. 2 minutes ago.');
    expect(syncWords({ state: 'ok', lastAt: now, pending: 0 }, true, now)).toBe('Saved to your account. Just now.');
    expect(syncWords({ state: 'syncing', lastAt: null, pending: 0 }, true, now)).toBe('Getting your classes from your account…');
    expect(syncWords({ state: 'offline', lastAt: now, pending: 2 }, true, now)).toMatch(/^You are offline\..* 2 changes are waiting\.$/);
    expect(syncWords({ state: 'error', lastAt: now, pending: 0, message: 'Your account is full.' }, true, now)).toBe('Your account is full.');
    expect(syncWords({ state: 'ok', lastAt: now, pending: 0 }, null, now)).toBe('');
  });
});
