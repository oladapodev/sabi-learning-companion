/** Sabi asks once whether it may send usage and error reports from this device.
 * Until there is an answer nothing is kept on the device and no person can be told apart (src/lib/telemetry.ts).
 * It shows no Sabi of its own: there is only ever one Sabi on a screen. */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { DrawIcon } from '../board/DrawIcon';
import { consent } from '../lib/telemetry';
import { useAccount } from './useAccount';
import './consent.css';

type Step = 'wait' | 'ask' | 'thanks' | 'gone';

export function ConsentCard({ accounts = true }: { /** false where accounts are closed: the line about signing in is left out */ accounts?: boolean }) {
  const [step, setStep] = useState<Step>(() => (consent() === 'unset' ? 'wait' : 'gone'));
  const [more, setMore] = useState(false);
  const { setReports, reportsBonus, reportsIdentity } = useAccount();
  // not in the first seconds: the person came to do something, and that comes first
  useEffect(() => { if (step !== 'wait') return; const id = setTimeout(() => setStep(consent() === 'unset' ? 'ask' : 'gone'), 2500); return () => clearTimeout(id); }, [step]);
  useEffect(() => { if (step !== 'thanks') return; const id = setTimeout(() => setStep('gone'), 2600); return () => clearTimeout(id); }, [step]);
  if (step === 'wait' || step === 'gone') return null;

  const answer = (yes: boolean) => { void setReports(yes); setStep(yes ? 'thanks' : 'gone'); };

  if (step === 'thanks') return (
    <aside className="consent thanks" role="status">
      <span className="consent-art" aria-hidden><Check size={26} strokeWidth={3} /></span>
      <p><b>Thank you.</b>{reportsBonus > 0 ? ` You now have ${reportsBonus} more classes every day.` : ''} You can change this at any time in Account.</p>
    </aside>
  );
  return (
    <aside className="consent" role="dialog" aria-labelledby="consent-h" aria-describedby="consent-p">
      <span className="consent-art" aria-hidden><svg viewBox="0 0 48 48" width="44" height="44"><DrawIcon id="heart" x={4} y={4} size={40} color="#0A0A0B" weight={2.2} /></svg></span>
      <div className="consent-main">
        <h2 id="consent-h">Can Sabi learn from how you use it?</h2>
        <p id="consent-p">Sabi sends short reports: what gets used, how long things take, and what breaks. Never your questions, and never anything you type or say.{accounts ? (reportsIdentity === 'email' ? ' If you sign in, the reports carry your name and email, so we can help you when something breaks.' : ' If you sign in, the reports are linked to your account.') : ''}</p>
        {reportsBonus > 0 && <p className="consent-gift">Say yes and get <b>{reportsBonus} more classes every day</b>.</p>}
        {more && <ul>
          <li>Which screens and buttons are used.</li>
          <li>How long a class takes to start, and whether it finished.</li>
          <li>What broke, on which system and which version of Sabi.</li>
          <li>Not sent: your questions and topics, your voice, your files, pictures of your screen.</li>
        </ul>}
        <div className="consent-row">
          <button type="button" className="consent-yes" onClick={() => answer(true)}>Yes, help Sabi</button>
          <button type="button" className="consent-no" onClick={() => answer(false)}>No, thank you</button>
          {!more && <button type="button" className="consent-more" onClick={() => setMore(true)}>What is sent?</button>}
        </div>
      </div>
    </aside>
  );
}
