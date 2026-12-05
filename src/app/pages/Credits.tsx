import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { account, type LedgerEntry } from '../../lib/account';
import { Sabi, type PersonaState } from '../Sabi';
import { CreditMeter, PageHead } from '../kit';
import { useAccount, CREDITS_EVENT } from '../useAccount';
import { classesWord, levelOf, resetText, untilText } from '../credits';
import { fmtWhen } from '../format';
import type { Nav } from '../Shell';

/** Credits: classes left today, when they come back, the rules, and the history. */
export function CreditsPage({ onNav, look }: { onNav: Nav; look: 'gele' | 'fila' }) {
  const { credits, user } = useAccount();
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null), [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await account.credits();
    if (r.ok) { setLedger(r.ledger); setError(''); } else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
    const on = () => { void load(); };
    addEventListener(CREDITS_EVENT, on); return () => removeEventListener(CREDITS_EVENT, on);
  }, [load, user]);

  const level = credits ? levelOf(credits) : 'ok';
  const face: PersonaState = level === 'full' ? 'proud' : level === 'empty' ? 'oops' : 'idle';
  const line = !credits ? 'Checking your classes…' : level === 'full' ? 'You have every class for today. Ask me anything.'
    : level === 'empty' ? `That is all for today. More come back ${resetText(credits.resetsAt)}.`
    : `You can start ${credits.balance} more ${classesWord(credits.balance)} today.`;

  return (
    <div className="ax-page ax-credits-page">
      <button type="button" className="ui-btn sm quiet ax-back" onClick={() => onNav('#/account')}><ArrowLeft size={15} aria-hidden /> Account</button>
      <PageHead title="Credits" />

      <section className="ax-balance ui-card" data-level={level} aria-label="Classes left today">
        <div className="ax-balance-top">
          <div className="ax-balance-num"><b>{credits?.balance ?? '–'}</b><span>of {credits?.dailyAllowance ?? '–'} classes left today</span></div>
          <div className="ax-balance-sabi"><Sabi state={face} look={look} size={92} /></div>
        </div>
        <CreditMeter credits={credits} big />
        <p className="ax-balance-line" aria-live="polite">{line}</p>
        {credits && <p className="ax-fine">Back to {credits.dailyAllowance} {resetText(credits.resetsAt)} your time ({untilText(credits.resetsAt)}).</p>}
      </section>

      <section className="ax-block" aria-labelledby="rules-h">
        <h2 id="rules-h" className="ax-h2">How it works</h2>
        <ul className="ax-rules">
          <li><b>1</b><span>Each <strong>new class</strong> uses 1.</span></li>
          <li><b>0</b><span>Questions <strong>inside a class</strong> are free.</span></li>
          <li><b>5</b><span>Without an account: 5 new classes a day on this device.</span></li>
          <li><b>20</b><span>With a free account: 20 new classes a day.</span></li>
        </ul>
        {!user && <p className="ax-p"><button type="button" className="ui-btn primary sm" onClick={() => onNav('#/signup')}>Create a free account</button></p>}
        <p className="ax-fine">Buying more classes is not available yet.</p>
      </section>

      <section className="ax-block" aria-labelledby="hist-h">
        <h2 id="hist-h" className="ax-h2">History</h2>
        {error && <p className="ax-error" role="alert">{error}</p>}
        {!ledger ? <p className="ax-fine">Loading…</p> : !ledger.length ? <p className="ax-fine">Nothing yet.</p> : (
          <ul className="ax-ledger">
            {ledger.slice(0, 30).map((e) => (
              <li key={e.id}>
                <span className={`ax-change ${e.change > 0 ? 'up' : 'down'}`}>{e.change > 0 ? `+${e.change}` : e.change}</span>
                <span className="ax-ledger-text"><b>{e.reason}</b><small>{fmtWhen(e.at)}</small></span>
                <span className="ax-ledger-bal">{e.balance} left</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
