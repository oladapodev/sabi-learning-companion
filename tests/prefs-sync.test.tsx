import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useState } from 'react';

const h = vi.hoisted(() => ({ server: null as null | { prefs: any; updatedAt: number }, puts: [] as any[], user: { id: 'u1' } as { id: string } | null }));

vi.mock('../src/app/useAccount', () => ({ useAccount: () => ({ user: h.user, ready: true }) }));
vi.mock('../src/lib/account', () => ({
  account: {
    prefs: async () => ({ ok: true, prefs: h.server?.prefs ?? null, updatedAt: h.server?.updatedAt ?? 0 }),
    putPrefs: async (prefs: any, updatedAt: number) => {
      h.puts.push({ prefs, updatedAt });
      if (h.server && h.server.updatedAt >= updatedAt) return { ok: true, applied: false, prefs: h.server.prefs, updatedAt: h.server.updatedAt };
      h.server = { prefs, updatedAt };
      return { ok: true, applied: true, prefs, updatedAt };
    },
  },
}));

import { usePrefsSync } from '../src/app/usePrefsSync';

const profile = (done: boolean, name = '') => ({ name, age: '', school: '', reads: '', fields: [], done });
type P = { theme: 'dark' | 'light'; aiOn: boolean; level: string; profile: ReturnType<typeof profile> };
const fresh = (): P => ({ theme: 'dark', aiOn: true, level: 'normal', profile: profile(false) });

function useHarness(start: P) {
  const [prefs, setPrefs] = useState<P>(start);
  usePrefsSync(prefs, setPrefs);
  return { prefs, setPrefs };
}

beforeEach(() => { localStorage.clear(); h.server = null; h.puts = []; h.user = { id: 'u1' }; });

describe('usePrefsSync', () => {
  it('a new device takes the account settings and does not ask the first-time questions again', async () => {
    h.server = { prefs: { theme: 'light', aiOn: false, level: 'easy', profile: profile(true, 'Ada') }, updatedAt: 1000 };
    const { result } = renderHook(() => useHarness(fresh()));
    await waitFor(() => expect(result.current.prefs.theme).toBe('light'));
    expect(result.current.prefs).toMatchObject({ level: 'easy', aiOn: true, profile: { done: true, name: 'Ada' } });
    // taking the account copy is not a change made here
    await new Promise((r) => setTimeout(r, 1700));
    expect(h.puts).toEqual([]);
  });

  it('sends changes made here, without device-only settings, after a short wait', async () => {
    h.server = { prefs: { theme: 'dark', level: 'normal', profile: profile(true) }, updatedAt: 1000 };
    const { result } = renderHook(() => useHarness({ ...fresh(), profile: profile(true) }));
    await waitFor(() => expect(localStorage.getItem('sabi.prefs.sync.v1')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 50));
    act(() => result.current.setPrefs((p) => ({ ...p, theme: 'light' })));
    await waitFor(() => expect(h.puts.length).toBe(1), { timeout: 3000 });
    expect(h.puts[0].prefs.theme).toBe('light');
    expect('aiOn' in h.puts[0].prefs).toBe(false);
    expect(h.server!.prefs.theme).toBe('light');
  });

  it('finished answers here win over an unfinished account copy, even if older', async () => {
    localStorage.setItem('sabi.prefs.sync.v1', JSON.stringify({ updatedAt: 10, snapshot: 'x' }));
    h.server = { prefs: { theme: 'dark', profile: profile(false) }, updatedAt: 5000 };
    renderHook(() => useHarness({ ...fresh(), profile: profile(true, 'Bo') }));
    await waitFor(() => expect(h.server!.prefs.profile.done).toBe(true), { timeout: 3000 });
    expect(h.server!.prefs.profile.name).toBe('Bo');
  });

  it('does nothing for guests', async () => {
    h.user = null;
    const { result } = renderHook(() => useHarness(fresh()));
    act(() => result.current.setPrefs((p) => ({ ...p, theme: 'light' })));
    await new Promise((r) => setTimeout(r, 1700));
    expect(h.puts).toEqual([]);
  });
});
