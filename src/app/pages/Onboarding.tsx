import { useEffect, useRef, useState } from 'react';
import { track } from '../../lib/telemetry';
import { ArrowLeft, ArrowRight, Check, Play, Square, Baby, Backpack, School, GraduationCap, Briefcase, Sprout, BookOpen, BookText, Eye } from 'lucide-react';
import type { Prefs, ServerStatus } from '../../App';
import { FIELDS, type FieldId } from '../../../shared/fields.mjs';
import { AGES, SCHOOLS, READS, suggestedLevel, suggestedLook, type Profile } from '../../lib/profile';
import { account } from '../../lib/account';
import { Voice } from '../../engine/voice';
import { Sabi, type PersonaState } from '../Sabi';
import { FieldArt } from '../FieldArt';
import { useAccount } from '../useAccount';

type SetPrefs = (f: (p: Prefs) => Prefs) => void;
/** Steps: 0 name, 1 age, 2 school, 3 how you like to learn, 4 fields, 5 voice, 6 done. */
export const LAST_QUESTION = 5;
const COLOURS = ['var(--c-blue)', 'var(--c-orange)', 'var(--c-green)', 'var(--c-pink)', 'var(--c-violet)', 'var(--c-yellow)', 'var(--c-green)'];
const TILE_TONES = ['var(--c-blue)', 'var(--c-green)', 'var(--c-yellow)', 'var(--c-violet)', 'var(--c-pink)', 'var(--c-orange)'];
const AGE_ICON = [Baby, Backpack, School, GraduationCap, Briefcase, Sprout];
const SCHOOL_ICON = [Backpack, School, School, GraduationCap, Briefcase, Sprout];
const READS_ICON = [BookOpen, BookText, Eye];

/**
 * First-time questions, one per screen (#/start). Every step can be skipped.
 * `only`: open one step to change it (from Account); answering it saves and leaves.
 */
export function Onboarding({ prefs, setPrefs, server, only, onExit }: { prefs: Prefs; setPrefs: SetPrefs; server: ServerStatus | null; only?: number; onExit: () => void }) {
  const { user } = useAccount();
  const [step, setStep] = useState(only ?? 0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [p, setP] = useState<Profile>(() => ({ ...prefs.profile, name: prefs.profile.name || user?.name.split(' ')[0] || '' }));
  const [picked, setPicked] = useState(false);
  const [typing, setTyping] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { if (!p.name && user?.name) setP((x) => ({ ...x, name: user.name.split(' ')[0] })); }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (next: Profile, finished: boolean) => setPrefs((x) => ({
    ...x, profile: { ...next, done: true },
    ...(finished ? { level: suggestedLevel(next), look: suggestedLook(next) } : {}),
  }));
  const go = (to: number) => { setDir(to > step ? 1 : -1); setPicked(false); setStep(to); };
  const next = (np: Profile = p) => {
    if (only !== undefined) { save(np, true); onExit(); return; }
    track('onboarding_step', { step, skipped: false });
    go(step + 1);
  };
  const choose = (patch: Partial<Profile>) => {
    const np = { ...p, ...patch }; setP(np); setPicked(true);
    clearTimeout(timer.current); timer.current = window.setTimeout(() => next(np), 380);
  };
  const skip = () => {
    if (only !== undefined || prefs.profile.done) { onExit(); return; }
    track('onboarding_step', { step, skipped: true }); track('onboarding_done', { skippedAll: true });
    setPrefs((x) => ({ ...x, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } }));
    onExit();
  };
  const finish = () => {
    track('onboarding_done', { skippedAll: false });
    save(p, true);
    if (user && !user.name.trim() && p.name.trim()) void account.updateProfile(p.name.trim());
    onExit();
  };

  const done = step > LAST_QUESTION;
  const face: PersonaState = done ? 'celebrate' : picked ? 'wink' : typing ? 'listening' : step === 5 ? 'speaking' : 'curious';
  const name = p.name.trim();
  const titles: Array<[string, string, string]> = [
    ['What should I ', 'call', ' you?'],
    ['How ', 'old', ' are you?'],
    ['Are you in ', 'school', '?'],
    ['How do you like to ', 'learn', '?'],
    ['What do you want to learn ', 'about', '?'],
    ['Which ', 'voice', ' do you like?'],
    ['You are ', 'ready', name ? `, ${name}.` : '.'],
  ];
  const [a, key, b] = titles[Math.min(step, 6)];

  const Tile = ({ on, onClick, tone, icon, children, wide }: { on: boolean; onClick: () => void; tone: string; icon?: React.ReactNode; children: React.ReactNode; wide?: boolean }) => (
    <button type="button" className={`ob-tile ${wide ? 'wide' : ''}`} aria-pressed={on} onClick={onClick} style={{ '--tone': tone } as React.CSSProperties}>
      {icon}<span>{children}</span>{on && <i className="ob-tick" aria-hidden><Check size={16} strokeWidth={3} /></i>}
    </button>
  );

  return (
    <div className="ob" style={{ '--ob': COLOURS[Math.min(step, 6)] } as React.CSSProperties}>
      <header className="ob-top">
        {step > 0 && only === undefined && !done
          ? <button type="button" className="ob-nav" onClick={() => go(step - 1)}><ArrowLeft size={18} aria-hidden /> Back</button>
          // Someone who answered these on another device signs in instead: their answers come with the account.
          : step === 0 && only === undefined && !user ? <button type="button" className="ob-nav" onClick={() => { location.hash = '#/signin'; }}>I have an account</button>
            : <span className="ob-nav-gap" />}
        {only === undefined && (
          <div className="ob-progress" role="progressbar" aria-label="Questions" aria-valuemin={1} aria-valuemax={LAST_QUESTION + 1} aria-valuenow={Math.min(step + 1, LAST_QUESTION + 1)}>
            {Array.from({ length: LAST_QUESTION + 1 }, (_, i) => <i key={i} className={i < step ? 'done' : i === step ? 'on' : ''} />)}
          </div>
        )}
        {!done ? <button type="button" className="ob-nav" onClick={skip}>Skip</button> : <span className="ob-nav-gap" />}
      </header>

      <main className={`ob-main ${step === 5 ? 'voice' : ''}`}>
        <div className="ob-sabi" aria-hidden><span className="ob-disc" /><Sabi state={face} look={prefs.gender === 'male' ? 'fila' : 'gele'} size={240} /></div>
        <section key={step} className={`ob-q ${dir < 0 ? 'back' : ''}`} aria-labelledby="ob-h">
          <h1 id="ob-h" className="ob-h">{a}<span className="ob-key">{key}</span>{b}</h1>

          {step === 0 && (
            <form className="ob-name" onSubmit={(e) => { e.preventDefault(); next(); }}>
              <label className="sr-only" htmlFor="ob-name">Your first name</label>
              <input id="ob-name" className="ob-input" value={p.name} maxLength={40} placeholder="Your first name" autoComplete="given-name" autoFocus
                onChange={(e) => { setP({ ...p, name: e.target.value }); setTyping(true); clearTimeout(timer.current); timer.current = window.setTimeout(() => setTyping(false), 800); }} />
              <button type="submit" className="ui-btn primary lg ob-go">{name ? 'Continue' : 'Continue without a name'} <ArrowRight size={18} aria-hidden /></button>
            </form>
          )}
          {step === 1 && <div className="ob-tiles">{AGES.map((x, i) => { const I = AGE_ICON[i]; return <Tile key={x.id} on={p.age === x.id} onClick={() => choose({ age: x.id })} tone={TILE_TONES[i]} icon={<I size={30} strokeWidth={2.1} aria-hidden />}>{x.name}</Tile>; })}</div>}
          {step === 2 && <div className="ob-tiles">{SCHOOLS.map((x, i) => { const I = SCHOOL_ICON[i]; return <Tile key={x.id} on={p.school === x.id} onClick={() => choose({ school: x.id })} tone={TILE_TONES[i]} icon={<I size={30} strokeWidth={2.1} aria-hidden />}>{x.name}</Tile>; })}</div>}
          {step === 3 && <div className="ob-tiles three">{READS.map((x, i) => { const I = READS_ICON[i]; return <Tile key={x.id} on={p.reads === x.id} onClick={() => choose({ reads: x.id })} tone={[TILE_TONES[0], TILE_TONES[2], TILE_TONES[4]][i]} icon={<I size={34} strokeWidth={2.1} aria-hidden />} wide>{x.name}{x.id === 'listen' && <small>More pictures, fewer words</small>}</Tile>; })}</div>}
          {step === 4 && (
            <>
              <p className="ob-hint">Pick as many as you like.</p>
              <div className="ob-tiles four">
                {FIELDS.map((f) => {
                  const on = p.fields.includes(f.id);
                  return <Tile key={f.id} on={on} tone={`var(--c-${f.color})`} icon={<FieldArt field={f.id} size={36} />}
                    onClick={() => setP({ ...p, fields: on ? p.fields.filter((x) => x !== f.id) : [...p.fields, f.id as FieldId] })}>{f.name}</Tile>;
                })}
              </div>
              <button type="button" className="ui-btn primary lg ob-go" onClick={() => next()}>{p.fields.length ? 'Continue' : 'Continue without picking'} <ArrowRight size={18} aria-hidden /></button>
            </>
          )}
          {step === 5 && <VoiceStep prefs={prefs} setPrefs={setPrefs} server={server} onNext={() => next()} />}
          {done && (
            <div className="ob-done">
              <p className="ob-hint">Ask me anything. I will explain it, draw it and write the key points.</p>
              <button type="button" className="ui-btn primary lg ob-go" onClick={finish} autoFocus>Start learning <ArrowRight size={18} aria-hidden /></button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function VoiceStep({ prefs, setPrefs, server, onNext }: { prefs: Prefs; setPrefs: SetPrefs; server: ServerStatus | null; onNext: () => void }) {
  const [playing, setPlaying] = useState(false);
  const voice = useRef<Voice | null>(null);
  useEffect(() => () => voice.current?.stop(), []);
  const canSpeak = !!(server?.primary || server?.azure);
  const play = (gender: 'female' | 'male') => {
    voice.current?.stop();
    if (!canSpeak) return;
    const cfg = { provider: 'primary' as const, gender, rate: prefs.rate };
    voice.current ??= new Voice(cfg); voice.current.cfg = cfg;
    setPlaying(true);
    voice.current.speak('Hello! I am Sabi. I will be your teacher.').done.then(() => setPlaying(false));
  };
  const pick = (g: 'female' | 'male') => { setPrefs((x) => ({ ...x, gender: g })); play(g); };
  return (
    <>
      <div className="ob-tiles two">
        {(['female', 'male'] as const).map((g) => (
          <button key={g} type="button" className="ob-tile ob-voice" aria-pressed={prefs.gender === g} onClick={() => pick(g)} style={{ '--tone': g === 'female' ? 'var(--c-pink)' : 'var(--c-cyan)' } as React.CSSProperties}>
            <span className="ob-voice-face" aria-hidden><Sabi state={playing && prefs.gender === g ? 'speaking' : 'idle'} look={g === 'male' ? 'fila' : 'gele'} size={96} /></span>
            <span>{g === 'female' ? 'Female' : 'Male'}</span>
            {prefs.gender === g && <i className="ob-tick" aria-hidden><Check size={16} strokeWidth={3} /></i>}
          </button>
        ))}
      </div>
      <div className="ob-row">
        <button type="button" className="ui-btn lg" onClick={() => (playing ? (voice.current?.stop(), setPlaying(false)) : play(prefs.gender))} disabled={!canSpeak}>
          {playing ? <><Square size={15} aria-hidden /> Stop</> : <><Play size={16} aria-hidden /> Play a sample</>}
        </button>
        <button type="button" className="ui-btn primary lg ob-go" onClick={() => { voice.current?.stop(); onNext(); }}>Continue <ArrowRight size={18} aria-hidden /></button>
      </div>
    </>
  );
}
