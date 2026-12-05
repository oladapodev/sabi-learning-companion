import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Monitor, Smartphone } from 'lucide-react';
import { account, type LoginSession } from '../../lib/account';
import { Sabi } from '../Sabi';
import { PageHead } from '../kit';
import { useAccount } from '../useAccount';
import { fmtAgo, fmtWhen } from '../format';
import type { Nav } from '../Shell';

const PHONE = /iPhone|iPad|Android/;

/** Sessions: every device signed in to this account. Sign out one, or all others. */
export function SessionsPage({ onNav, look }: { onNav: Nav; look: 'gele' | 'fila' }) {
  const { user, ready, refresh: refreshMe } = useAccount();
  const [list, setList] = useState<LoginSession[] | null>(null);
  const [error, setError] = useState(''), [said, setSaid] = useState(''), [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    const r = await account.sessions();
    if (r.ok) { setList([...r.sessions].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt)); setError(''); }
    else setError(r.error);
  }, []);
  useEffect(() => { if (user) void load(); }, [user, load]);

  const out = async (s: LoginSession) => {
    setBusy(s.id); setSaid('');
    const r = await account.revokeSession(s.id); setBusy('');
    if (!r.ok) { setError(r.error); return; }
    if (r.current) { await refreshMe(); onNav('#/signin'); return; }
    setSaid(`${s.device} is signed out.`); void load();
  };
  const others = async () => {
    setBusy('others'); setSaid('');
    const r = await account.revokeOtherSessions(); setBusy('');
    if (!r.ok) { setError(r.error); return; }
    setSaid(r.signedOut ? `${r.signedOut} other ${r.signedOut === 1 ? 'device is' : 'devices are'} signed out.` : 'No other devices were signed in.');
    void load();
  };

  const back = <button type="button" className="ui-btn sm quiet ax-back" onClick={() => onNav('#/account')}><ArrowLeft size={15} aria-hidden /> Account</button>;
  if (ready && !user) return (
    <div className="ax-page">{back}<PageHead title="Sessions" />
      <div className="ui-empty"><Sabi state="curious" look={look} size={88} /><b>Sign in to see your devices.</b><p>Guests have no sessions to manage.</p>
        <button type="button" className="ui-btn primary" onClick={() => onNav('#/signin')}>Sign in</button></div></div>
  );
  const count = list?.filter((s) => !s.current).length ?? 0;
  return (
    <div className="ax-page ax-sessions">
      {back}
      <PageHead title="Sessions" sub="Devices signed in to your account. Sign out any you do not know.">
        {count > 0 && <button type="button" className="ui-btn" onClick={others} disabled={busy === 'others'}>Sign out all other devices</button>}
      </PageHead>
      {error && <p className="ax-error" role="alert">{error}</p>}
      {said && <p className="ax-ok" role="status">{said}</p>}
      {!list ? <p className="ax-fine">Loading your devices…</p> : (
        <ul className="ax-rows ax-devices">
          {list.map((s) => {
            const I = PHONE.test(s.device) ? Smartphone : Monitor;
            return (
              <li key={s.id} className={`ax-device ${s.current ? 'current' : ''}`}>
                <span className="ax-device-ic" aria-hidden><I size={20} /></span>
                <div className="ax-device-text">
                  <b>{s.device}{s.current && <span className="ui-badge" style={{ '--tone': 'var(--c-green)' } as React.CSSProperties}>This device</span>}</b>
                  <span>Signed in {fmtWhen(s.createdAt)} · active {fmtAgo(s.lastSeenAt)}</span>
                </div>
                <button type="button" className="ui-btn sm" onClick={() => out(s)} disabled={busy === s.id} aria-label={s.current ? 'Sign out this device' : `Sign out ${s.device}`}>Sign out</button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
