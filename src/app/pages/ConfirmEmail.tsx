/** Type the 6-digit code Sabi sent by email. Used after sign-up and on the Account page. */
import { useEffect, useState } from 'react';
import { account } from '../../lib/account';
import { useAccount } from '../useAccount';

/** One input for a 6-digit code: digits only, big, and the phone offers the code from the message. */
export function CodeInput({ id, value, onChange, autoFocus = false }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return <input id={id} className="ui-input ax-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} placeholder="000000" autoFocus={autoFocus}
    value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-describedby={`${id}-hint`} required />;
}

/** Counts down the seconds until another code may be asked for. */
export function useWait(): [number, (seconds: number) => void] {
  const [until, setUntil] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => { if (until <= Date.now()) return; const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, [until]);
  return [Math.max(0, Math.ceil((until - Date.now()) / 1000)), (s) => setUntil(Date.now() + s * 1000)];
}

export function ConfirmEmail({ email, onDone, autoFocus = false, sentAlready = false }: { email: string; onDone: () => void; autoFocus?: boolean; /** a code was just sent (right after sign-up) */ sentAlready?: boolean }) {
  const { refresh } = useAccount();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useWait();
  useEffect(() => { if (sentAlready) setWait(60); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true); setError(''); setNote('');
    const r = await account.verify(code);
    setBusy(false);
    if (!r.ok) { setError(r.error); setCode(''); return; }
    await refresh();
    onDone();
  };
  const again = async () => {
    setError(''); setNote('');
    const r = await account.verifySend();
    if (r.ok) { setWait(r.waitSeconds || 60); setNote(`Sabi sent a new code to ${email}.`); return; }
    setError(r.error);
    if (r.status === 409) { await refresh(); onDone(); }
  };

  return (
    <form className="ax-confirm" onSubmit={confirm} noValidate>
      <div className="ax-field">
        <label className="ui-label" htmlFor="confirm-code">The code from your email</label>
        <CodeInput id="confirm-code" value={code} onChange={(v) => { setCode(v); setError(''); }} autoFocus={autoFocus} />
        <p className="ax-fine" id="confirm-code-hint">6 digits. The code works for 15 minutes.</p>
      </div>
      {error && <p className="ax-error" role="alert">{error}</p>}
      {note && <p className="ax-ok" role="status">{note}</p>}
      <div className="ax-confirm-row">
        <button type="submit" className="ui-btn primary" disabled={busy || code.length !== 6}>{busy ? 'Please wait…' : 'Confirm email'}</button>
        <button type="button" className="ui-btn" onClick={() => { void again(); }} disabled={wait > 0}>{wait > 0 ? `Send again in ${wait} s` : 'Send the code again'}</button>
      </div>
    </form>
  );
}
