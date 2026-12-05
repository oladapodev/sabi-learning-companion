import { useEffect, useState } from 'react';
import { account } from '../../lib/account';
import { Sabi } from '../Sabi';
import { useAccount } from '../useAccount';
import type { Nav } from '../Shell';

type Step = 'loading' | 'ask' | 'busy' | 'yes' | 'no' | 'ended' | 'error';

/**
 * Opened in the person's normal browser from the Sabi desktop app ("Sign in with your browser").
 * Route: #/link/<code>. Signed in: asks "Sign in to the Sabi app on this computer?". Not signed in: sends them to sign in, then back here.
 */
export function LinkPage({ code, onNav, look }: { code: string; onNav: Nav; look: 'gele' | 'fila' }) {
  const { user, ready } = useAccount();
  const [step, setStep] = useState<Step>('loading');
  const [device, setDevice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!ready || !user) return;
    let alive = true;
    setStep('loading');
    account.linkInfo(code).then((r) => {
      if (!alive) return;
      if (!r.ok) { setError(r.error); setStep(r.status === 410 ? 'ended' : 'error'); return; }
      if (r.state !== 'pending') { setError('This sign-in code was already used. Start again in the Sabi app.'); setStep('ended'); return; }
      setDevice(r.device); setStep('ask');
    });
    return () => { alive = false; };
  }, [code, ready, user]);

  const answer = async (yes: boolean) => {
    setStep('busy'); setError('');
    const r = yes ? await account.linkApprove(code) : await account.linkRefuse(code);
    if (!r.ok) { setError(r.error); setStep(r.status === 410 || r.status === 409 ? 'ended' : 'error'); return; }
    setStep(yes ? 'yes' : 'no');
  };

  if (!ready) return <div className="ax-page lk"><p className="ax-fine">One moment…</p></div>;

  if (!user) return (
    <div className="ax-page lk">
      <div className="lk-in">
        <Sabi state="curious" look={look} size={96} />
        <h1 className="ax-hero-h">Sign in to the Sabi <span className="ax-key">app</span> on this computer?</h1>
        <p className="ax-p">First sign in here, in your browser. Then come back to this page and say yes.</p>
        <div className="ax-actions">
          <button type="button" className="ui-btn primary" onClick={() => onNav('#/signin')}>Sign in</button>
          <button type="button" className="ui-btn" onClick={() => onNav('#/signup')}>Create an account</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="ax-page lk">
      <div className="lk-in">
        {step === 'yes' ? <>
          <Sabi state="celebrate" look={look} size={96} />
          <h1 className="ax-hero-h"><span className="ax-key">Done.</span></h1>
          <p className="ax-p">The Sabi app is now signed in as {user.name}. You can close this page and go back to the app.</p>
        </> : step === 'no' ? <>
          <Sabi state="idle" look={look} size={96} />
          <h1 className="ax-hero-h">The app was not signed in.</h1>
          <p className="ax-p">You can close this page.</p>
        </> : step === 'ended' ? <>
          <Sabi state="oops" look={look} size={96} />
          <h1 className="ax-hero-h">This link has ended.</h1>
          <p className="ax-p">{error || 'This sign-in code has ended. Start again in the Sabi app.'}</p>
        </> : <>
          <Sabi state={step === 'busy' || step === 'loading' ? 'thinking' : 'curious'} look={look} size={96} />
          <h1 className="ax-hero-h">Sign in to the Sabi <span className="ax-key">app</span> on this computer?</h1>
          <p className="ax-p">You are signed in here as <b>{user.name}</b> ({user.email}).{device ? ` The app asking is: ${device}.` : ''}</p>
          <p className="ax-fine">Say yes only if you just pressed “Sign in with your browser” in the Sabi app yourself. If someone sent you this link, say no.</p>
          {error && <p className="ax-error" role="alert">{error}</p>}
          <div className="ax-actions">
            <button type="button" className="ui-btn primary" onClick={() => answer(true)} disabled={step !== 'ask' && step !== 'error'}>Yes, sign in</button>
            <button type="button" className="ui-btn" onClick={() => answer(false)} disabled={step !== 'ask' && step !== 'error'}>No</button>
          </div>
        </>}
      </div>
    </div>
  );
}
