import { useEffect, useState } from 'react';
import { useSync, type SyncStatus } from '../lib/sync';
import { useAccount } from './useAccount';
import { fmtAgo } from './format';

/** The words for a sync status. Pure, so it is unit tested. signedIn null = not known yet. */
export function syncWords(s: SyncStatus, signedIn: boolean | null, now = Date.now()): string {
  if (signedIn === false) return 'Sign in to keep your classes on every device.';
  if (signedIn === null) return '';
  const ago = s.lastAt ? fmtAgo(s.lastAt, now) : '';
  const when = ago ? ` ${ago[0].toUpperCase()}${ago.slice(1)}.` : '';
  const waiting = s.pending > 0 ? ` ${s.pending} ${s.pending === 1 ? 'change is' : 'changes are'} waiting.` : '';
  switch (s.state) {
    case 'ok': return `Saved to your account.${when}${waiting}`;
    // A pull every few minutes should not make the line flicker: keep the last good answer while it runs.
    case 'syncing': return s.lastAt ? `Saved to your account.${when}${waiting}` : 'Getting your classes from your account…';
    case 'offline': return `You are offline. Your classes are safe on this device and go to your account when you are back online.${waiting}`;
    case 'error': return s.message || 'Your classes could not be saved to your account. Sabi will try again.';
    default: return '';
  }
}

/** One quiet line: is this device in step with the account? */
export function SyncLine() {
  const { user, ready } = useAccount();
  const s = useSync();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const words = syncWords(s, ready ? !!user : null);
  if (!words) return null;
  return <p className="ax-fine ax-sync" data-sync={user ? s.state : 'guest'} role="status" aria-live="polite">{words}</p>;
}
