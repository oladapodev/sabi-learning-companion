import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { track, linkAccount, unlinkAccount, onConsent } from '../lib/telemetry';
import { account, type AccountUser, type Credits, type Me } from '../lib/account';
import { startSync, stopSync } from '../lib/sync';

export type AuthResult = { ok: true; /** after sign-up: false when the address still has to be confirmed with the code Sabi sent */ verified?: boolean } | { ok: false; error: string };
export interface AccountApi {
  /** false until the first answer from the server (or a failure). */
  ready: boolean;
  user: AccountUser | null;
  credits: Credits | null;
  /** false when this server cannot keep accounts (temporary disk). */
  persistent: boolean;
  /** true when this server can send email: an address can be confirmed and a password reset. */
  mail: boolean;
  /** Set when the server could not be reached. */
  error: string;
  refresh: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (name: string, email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<AuthResult>;
  /** After a profile change, show the new name everywhere. */
  setUser: (u: AccountUser | null) => void;
}

const Ctx = createContext<AccountApi | null>(null);
/** Event the class screen dispatches after it spends a credit. */
export const CREDITS_EVENT = 'sabi:credits-changed';

/** Loads `account.me()` once and keeps it fresh: on `sabi:credits-changed`, and when the window gets focus. */
export function AccountProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0), lastFocus = useRef(0);

  const take = useCallback((m: Me) => { setMe({ user: m.user, credits: m.credits, persistent: m.persistent, mail: m.mail }); setError(''); setReady(true); }, []);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    const r = await account.me();
    if (n !== seq.current) return; // a newer request already answered
    if (r.ok) take(r); else { setError(r.error); setReady(true); }
  }, [take]);

  useEffect(() => {
    void refresh();
    const onCredits = () => { void refresh(); };
    const onFocus = () => { if (Date.now() - lastFocus.current > 4000) { lastFocus.current = Date.now(); void refresh(); } };
    addEventListener(CREDITS_EVENT, onCredits); addEventListener('focus', onFocus);
    return () => { removeEventListener(CREDITS_EVENT, onCredits); removeEventListener('focus', onFocus); };
  }, [refresh]);

  // Signed in: keep this account's classes the same on every device. Signed out: stop; classes here stay here.
  const userId = me?.user?.id ?? null;
  useEffect(() => {
    if (!ready) return;
    if (userId) startSync(userId); else stopSync();
  }, [ready, userId]);
  useEffect(() => () => stopSync(), []);
  // Someone who said yes to reports and is signed in: their reports are linked to the account (and again right after a yes).
  useEffect(() => { if (!userId) { unlinkAccount(); return; } linkAccount(); return onConsent(linkAccount); }, [userId]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const r = await account.signIn(email, password);
    if (!r.ok) return { ok: false, error: r.error };
    track('login', { method: 'password' });
    seq.current++; take(r); return { ok: true };
  }, [take]);
  const signUp = useCallback(async (name: string, email: string, password: string): Promise<AuthResult> => {
    const r = await account.signUp(name, email, password);
    if (!r.ok) return { ok: false, error: r.error };
    track('signup');
    seq.current++; take(r); return { ok: true, verified: r.user?.verified !== false };
  }, [take]);
  const signOut = useCallback(async (): Promise<AuthResult> => {
    const r = await account.signOut();
    if (!r.ok) return { ok: false, error: r.error };
    track('logout');
    setMe((m) => (m ? { ...m, user: null } : m));
    await refresh();
    return { ok: true };
  }, [refresh]);
  const setUser = useCallback((u: AccountUser | null) => setMe((m) => (m ? { ...m, user: u } : m)), []);

  const value = useMemo<AccountApi>(() => ({
    ready, error, user: me?.user ?? null, credits: me?.credits ?? null, persistent: me?.persistent ?? true, mail: me?.mail ?? false,
    refresh, signIn, signUp, signOut, setUser,
  }), [ready, error, me, refresh, signIn, signUp, signOut, setUser]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAccount(): AccountApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAccount must be used inside <AccountProvider>');
  return v;
}

/** First letter of the name for the avatar. */
export const initialOf = (u: AccountUser | null) => (u?.name.trim()[0] ?? '?').toUpperCase();
