import { useEffect, useRef, useState } from 'react';
import { track } from '../../lib/telemetry';
import { Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { Sabi, type PersonaState } from '../Sabi';
import { useAccount } from '../useAccount';
import { account } from '../../lib/account';
import { isDesktop } from '../../lib/desktop';
import { CodeInput, ConfirmEmail, useWait } from './ConfirmEmail';

/** A password input with a show/hide button. */
export function PasswordInput({ id, value, onChange, autoComplete, label }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; label: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="ax-pw">
      <input id={id} className="ui-input" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required maxLength={200} />
      <button type="button" className="ax-iconbtn" onClick={() => setShow((s) => !s)} aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={show}>
        {show ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  );
}

type BrowserSignIn = { phase: 'idle' } | { phase: 'starting' } | { phase: 'waiting'; url: string; opened: boolean } | { phase: 'stopped'; message: string };

/**
 * Desktop app only: sign in through the person's normal browser, where they may already be signed in.
 * Gets a one-time code, opens the approve page (#/link/<code>) in the browser, and asks the server every 2 seconds until they answer.
 */
function useBrowserSignIn(onSignedIn: () => void) {
  const { refresh } = useAccount();
  const [state, setState] = useState<BrowserSignIn>({ phase: 'idle' });
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);

  const start = async () => {
    const mine = ++run.current;
    setState({ phase: 'starting' });
    const r = await account.linkStart();
    if (mine !== run.current) return;
    if (!r.ok) { setState({ phase: 'stopped', message: r.error }); return; }
    let opened = false;
    try {
      const bridge = (window as unknown as { sabi?: { call: (name: string, payload?: unknown) => Promise<unknown> } }).sabi;
      if (bridge) { await bridge.call('link.open', { url: r.url }); opened = true; }
    } catch { opened = false; }
    if (mine !== run.current) return;
    setState({ phase: 'waiting', url: r.url, opened });
    const ask = async (): Promise<void> => {
      if (mine !== run.current) return;
      if (Date.now() > r.expiresAt) { setState({ phase: 'stopped', message: 'The sign-in code ended. Try again.' }); return; }
      const c = await account.linkClaim(r.code);
      if (mine !== run.current) return;
      if (c.ok && c.state === 'approved') { track('login', { method: 'browser_link' }); await refresh(); if (mine === run.current) onSignedIn(); return; }
      if (c.ok && c.state === 'refused') { setState({ phase: 'stopped', message: 'You said no in your browser. The app is not signed in.' }); return; }
      if (c.ok && c.state === 'expired') { setState({ phase: 'stopped', message: 'The sign-in code ended. Try again.' }); return; }
      // pending, or the network failed for a moment: ask again.
      setTimeout(() => { void ask(); }, 2000);
    };
    setTimeout(() => { void ask(); }, 2000);
  };
  const cancel = () => { run.current++; setState({ phase: 'idle' }); };
  return { state, start, cancel };
}

/** The "Sign in with your browser" part of the form. Shown only inside the Sabi desktop app. */
function BrowserSignInBox({ onSignedIn, disabled }: { onSignedIn: () => void; disabled: boolean }) {
  const { state, start, cancel } = useBrowserSignIn(onSignedIn);
  if (!isDesktop()) return null;
  if (state.phase === 'waiting') return (
    <div className="ax-field ax-browser-in" role="status" aria-live="polite">
      <p className="ax-p">Waiting for you to say yes in your browser…</p>
      {!state.opened && <p className="ax-fine">Open this page in your browser: <span className="ax-value">{state.url}</span></p>}
      <button type="button" className="ui-btn wide" onClick={cancel}>Cancel</button>
    </div>
  );
  return (
    <div className="ax-field ax-browser-in">
      <button type="button" className="ui-btn wide" onClick={() => { void start(); }} disabled={disabled || state.phase === 'starting'}>
        {state.phase === 'starting' ? 'Please wait…' : 'Sign in with your browser'}
      </button>
      {state.phase === 'stopped' && <p className="ax-error" role="alert">{state.message}</p>}
      {state.phase === 'idle' && <p className="ax-fine">Use the browser where you are already signed in to Sabi.</p>}
    </div>
  );
}

type Step = 'form' | 'confirm' | 'forgot' | 'reset';

/** Sign in and sign up. Sabi listens while you type, looks worried on an error and cheers when it works.
 * Where the server can send email: a new account confirms its address with a code, and a forgotten password is reset with one. */
export function AuthPage({ mode, onDone, onSwitch, onBack, look }: { mode: 'signin' | 'signup'; onDone: () => void; onSwitch: () => void; onBack: () => void; look: 'gele' | 'fila' }) {
  const { signIn, signUp, user, persistent, mail, refresh } = useAccount();
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false), [typing, setTyping] = useState(false);
  const [step, setStep] = useState<Step>('form');
  const [code, setCode] = useState('');
  const [wait, setWait] = useWait();
  const typingTimer = useRef(0);
  const up = mode === 'signup';
  useEffect(() => () => clearTimeout(typingTimer.current), []);
  useEffect(() => { setError(''); setStep('form'); }, [mode]);
  const type = (set: (v: string) => void) => (v: string) => {
    set(v); setError(''); setTyping(true);
    clearTimeout(typingTimer.current); typingTimer.current = window.setTimeout(() => setTyping(false), 900);
  };
  const finish = () => { setDone(true); setTimeout(onDone, 900); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const r = up ? await signUp(name.trim(), email.trim(), password) : await signIn(email.trim(), password);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    // a new account on a server that sends email: the address is confirmed with a code before the welcome
    if (up && r.verified === false) { setStep('confirm'); return; }
    finish();
  };
  const sendReset = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || wait > 0) return;
    setBusy(true); setError('');
    const r = await account.forgotPassword(email.trim());
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setWait(60); setCode(''); setPassword(''); setStep('reset');
  };
  const saveReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const r = await account.resetPassword(email.trim(), code, password);
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    track('login', { method: 'password_reset' });
    await refresh();
    setBusy(false);
    finish();
  };
  const face: PersonaState = done ? 'celebrate' : error ? 'oops' : busy ? 'thinking' : typing ? 'listening' : step === 'confirm' || step === 'reset' ? 'pointing' : up ? 'wink' : 'idle';
  const line = done ? (up ? 'Welcome! Your account is ready.' : 'Welcome back!')
    : error ? 'That did not work. Read the message below the form.'
    : busy ? 'One moment…'
    : step === 'confirm' ? 'I sent a code to your email. Type it here.'
    : step === 'forgot' ? 'I will send a code to your email.'
    : step === 'reset' ? 'Type the code from your email, then a new password.'
    : typing ? 'I am not looking at your password.'
    : up ? 'An account gives you 20 classes a day.' : 'Sign in to see your account on this device.';

  if (user && !done && step === 'form') return (
    <div className="ax-page ax-auth">
      <div className="ui-empty"><Sabi state="proud" look={look} size={96} /><b>You are signed in as {user.name}.</b>
        <button type="button" className="ui-btn primary" onClick={onDone}>Continue</button></div>
    </div>
  );

  return (
    <div className="ax-page ax-auth">
      <button type="button" className="ui-btn sm quiet ax-back" onClick={step === 'forgot' || step === 'reset' ? () => { setStep('form'); setError(''); } : onBack}><ArrowLeft size={15} aria-hidden /> Back</button>
      <div className="ax-auth-grid">
        <div className="ax-auth-sabi">
          <Sabi state={face} look={look} size={132} />
          <p className="ax-bubble" aria-live="polite">{line}</p>
        </div>

        {step === 'confirm' && <div className="ax-auth-form">
          <h1 className="ui-display">Confirm your email</h1>
          <p className="ax-sub">Sabi sent a 6-digit code to <b>{user?.email ?? email}</b>. Type it here to get 20 classes a day.</p>
          <ConfirmEmail email={user?.email ?? email} autoFocus sentAlready onDone={finish} />
          <p className="ax-switch-line">No email yet? Look in your spam folder. <button type="button" className="ax-linkbtn" onClick={onDone}>Do this later</button></p>
        </div>}

        {step === 'forgot' && <form className="ax-auth-form" onSubmit={sendReset} noValidate>
          <h1 className="ui-display">Reset your password</h1>
          <p className="ax-sub">Type the email of your account. Sabi sends a code to it.</p>
          <div className="ax-field"><label className="ui-label" htmlFor="forgot-email">Email</label>
            <input id="forgot-email" className="ui-input" type="email" inputMode="email" value={email} onChange={(e) => type(setEmail)(e.target.value)} autoComplete="email" autoFocus required /></div>
          {error && <p className="ax-error" role="alert">{error}</p>}
          <button type="submit" className="ui-btn primary lg wide" disabled={busy || wait > 0 || !email.trim()}>{busy ? 'Please wait…' : wait > 0 ? `Send again in ${wait} s` : 'Send me a code'}</button>
        </form>}

        {step === 'reset' && <form className="ax-auth-form" onSubmit={saveReset} noValidate>
          <h1 className="ui-display">Choose a new password</h1>
          <p className="ax-sub">If <b>{email.trim()}</b> has an account, Sabi sent a 6-digit code to it. The code works for 15 minutes.</p>
          <div className="ax-field"><label className="ui-label" htmlFor="reset-code">The code from your email</label>
            <CodeInput id="reset-code" value={code} onChange={(v) => { setCode(v); setError(''); }} autoFocus />
            <p className="ax-fine" id="reset-code-hint">6 digits.</p></div>
          <div className="ax-field"><label className="ui-label" htmlFor="reset-password">New password</label>
            <PasswordInput id="reset-password" label="New password" value={password} onChange={type(setPassword)} autoComplete="new-password" />
            <p className="ax-fine">At least 8 characters. Your other devices are signed out.</p></div>
          {error && <p className="ax-error" role="alert">{error}</p>}
          <button type="submit" className="ui-btn primary lg wide" disabled={busy || done || code.length !== 6 || !password}>{busy ? 'Please wait…' : 'Save new password'}</button>
          <p className="ax-switch-line">No email? <button type="button" className="ax-linkbtn" onClick={() => { void sendReset(); }} disabled={wait > 0}>{wait > 0 ? `Send again in ${wait} s` : 'Send the code again'}</button></p>
        </form>}

        {step === 'form' && <form className="ax-auth-form" onSubmit={submit} noValidate>
          <h1 className="ui-display">{up ? 'Create an account' : 'Sign in'}</h1>
          <p className="ax-sub">{up ? 'Free. 20 new classes a day instead of 5.' : 'Use the email and password you signed up with.'}</p>
          {up && <div className="ax-field"><label className="ui-label" htmlFor="auth-name">Your name</label>
            <input id="auth-name" className="ui-input" value={name} onChange={(e) => type(setName)(e.target.value)} autoComplete="name" required maxLength={60} /></div>}
          <div className="ax-field"><label className="ui-label" htmlFor="auth-email">Email</label>
            <input id="auth-email" className="ui-input" type="email" inputMode="email" value={email} onChange={(e) => type(setEmail)(e.target.value)} autoComplete="email" required /></div>
          <div className="ax-field"><label className="ui-label" htmlFor="auth-password">Password</label>
            <PasswordInput id="auth-password" label="Password" value={password} onChange={type(setPassword)} autoComplete={up ? 'new-password' : 'current-password'} />
            {up && <p className="ax-fine">At least 8 characters.</p>}
            {!up && mail && <button type="button" className="ax-linkbtn ax-forgot" onClick={() => { setStep('forgot'); setError(''); }}>Forgot your password?</button>}</div>
          {error && <p className="ax-error" role="alert">{error}</p>}
          {!persistent && <p className="ax-fine warn">Accounts on this server are temporary. They may be lost when the server restarts.</p>}
          <button type="submit" className="ui-btn primary lg wide" disabled={busy || done}>{busy ? 'Please wait…' : up ? 'Create account' : 'Sign in'}</button>
          <BrowserSignInBox disabled={busy || done} onSignedIn={finish} />
          <p className="ax-switch-line">{up ? 'Already have an account?' : 'New to Sabi?'} <button type="button" className="ax-linkbtn" onClick={onSwitch}>{up ? 'Sign in' : 'Create an account'}</button></p>
        </form>}
      </div>
    </div>
  );
}
