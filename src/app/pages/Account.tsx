import { useEffect, useState } from 'react';
import { telemetryOn } from '../../lib/telemetry';
import { ChevronRight, MonitorSmartphone, Coins, CircleHelp, LogOut, Check } from 'lucide-react';
import type { Prefs, ServerStatus } from '../../App';
import { account } from '../../lib/account';
import { BOARD_BACKGROUNDS } from '../../lib/boards';
import { LEVELS } from '../../lib/levels';
import { LOOKS, WAYS } from '../../lib/styles';
import { AGES, SCHOOLS, READS } from '../../lib/profile';
import { fieldOf } from '../../../shared/fields.mjs';
import { listSessions } from '../../engine/recorder';
import { Sabi } from '../Sabi';
import { Dialog, PageHead } from '../kit';
import { useAccount, initialOf } from '../useAccount';
import { ConfirmEmail } from './ConfirmEmail';
import { ServiceStatus, VoiceControls, lookOf } from '../VoiceSettings';
import { PasswordInput } from './Auth';
import { SyncLine } from '../SyncLine';
import type { Nav } from '../Shell';

type SetPrefs = (f: (p: Prefs) => Prefs) => void;

function Section({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="ax-set" aria-labelledby={id}>
      <div className="ax-set-head"><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>
      <div className="ax-set-body">{children}</div>
    </section>
  );
}

/** The one switch for usage and error reports from this device (docs/reference/TELEMETRY.md). */
function ReportsSwitch() {
  const { setReports, reportsBonus, reportsIdentity } = useAccount();
  const [on, setOn] = useState(telemetryOn);
  return <>
    <label className="ax-switch">
      <input type="checkbox" checked={on} onChange={(e) => { const v = e.target.checked; setOn(v); void setReports(v); }} />
      <span className="ax-switch-ui" aria-hidden />
      <span>Share usage and error reports</span>
    </label>
    <p className="ax-fine">When something breaks, Sabi tells us what broke, on which system and which version. It also counts what gets used. It never sends your questions, what you type or pictures of your screen. {reportsIdentity === 'email' ? 'If you are signed in, the reports carry your name and email.' : 'If you are signed in, the reports are linked to your account.'}{reportsBonus > 0 ? ` While this is on, you get ${reportsBonus} more classes every day.` : ''}</p>
  </>;
}

/** A form result line: green when saved, red when the server said no. */
const Said = ({ r }: { r: { ok: boolean; text: string } | null }) => (r ? <p className={r.ok ? 'ax-ok' : 'ax-error'} role={r.ok ? 'status' : 'alert'}>{r.ok && <Check size={15} aria-hidden />}{r.text}</p> : null);

function Profile() {
  const { user, setUser } = useAccount();
  const [name, setName] = useState(user?.name ?? '');
  const [nameSaid, setNameSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [cur, setCur] = useState(''), [next, setNext] = useState('');
  const [pwSaid, setPwSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const saveName = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const r = await account.updateProfile(name.trim()); setBusy(false);
    if (r.ok) { setUser(r.user); setNameSaid({ ok: true, text: 'Name saved.' }); } else setNameSaid({ ok: false, text: r.error });
  };
  const savePw = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const r = await account.changePassword(cur, next); setBusy(false);
    if (r.ok) { setCur(''); setNext(''); setPwSaid({ ok: true, text: r.signedOutOthers ? `Password changed. ${r.signedOutOthers} other ${r.signedOutOthers === 1 ? 'device was' : 'devices were'} signed out.` : 'Password changed.' }); }
    else setPwSaid({ ok: false, text: r.error });
  };
  return (
    <Section id="acc-profile" title="Profile" sub="Your name is used in greetings.">
      <form className="ax-form" onSubmit={saveName}>
        <div className="ax-field"><label className="ui-label" htmlFor="acc-name">Name</label>
          <div className="ax-inline"><input id="acc-name" className="ui-input" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setNameSaid(null); }} autoComplete="name" />
            <button type="submit" className="ui-btn" disabled={busy || !name.trim() || name.trim() === user.name}>Save name</button></div></div>
        <Said r={nameSaid} />
        <div className="ax-field"><span className="ui-label">Email</span><p className="ax-value">{user.email}</p></div>
      </form>
      <form className="ax-form" onSubmit={savePw}>
        <h3 className="ax-h3">Change password</h3>
        <div className="ax-field"><label className="ui-label" htmlFor="acc-cur">Current password</label><PasswordInput id="acc-cur" label="Current password" value={cur} onChange={(v) => { setCur(v); setPwSaid(null); }} autoComplete="current-password" /></div>
        <div className="ax-field"><label className="ui-label" htmlFor="acc-new">New password</label><PasswordInput id="acc-new" label="New password" value={next} onChange={(v) => { setNext(v); setPwSaid(null); }} autoComplete="new-password" />
          <p className="ax-fine">At least 8 characters. Your other devices will be signed out.</p></div>
        <Said r={pwSaid} />
        <button type="submit" className="ui-btn" disabled={busy || !cur || !next}>Change password</button>
      </form>
    </Section>
  );
}

function BoardPicker({ prefs, setPrefs }: { prefs: Prefs; setPrefs: SetPrefs }) {
  return (
    <div className="ax-boards" role="radiogroup" aria-label="Board background">
      {BOARD_BACKGROUNDS.map((b) => (
        <button key={b.id} type="button" role="radio" aria-checked={prefs.board === b.id} className="ax-board" onClick={() => setPrefs((p) => ({ ...p, board: b.id }))}>
          <span className="ax-board-sw" data-bg={b.id} aria-hidden><i /><i /></span>
          <span className="ax-board-name">{b.name}</span>
        </button>
      ))}
    </div>
  );
}

function DeleteAccount({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => void }) {
  const [pw, setPw] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const r = await account.deleteAccount(pw); setBusy(false);
    if (r.ok) onDeleted(); else setError(r.error);
  };
  return (
    <Dialog label="Delete your account" onClose={onClose} className="ax-confirm">
      <form onSubmit={go}>
        <h2 className="ax-confirm-title">Delete your account?</h2>
        <div className="ax-confirm-body"><p>Your account, sign-ins, credit history, and the classes and settings kept with your account are deleted from the server. Classes saved in this browser stay on this device.</p>
          <div className="ax-field"><label className="ui-label" htmlFor="del-pw">Type your password to confirm</label>
            <PasswordInput id="del-pw" label="Password" value={pw} onChange={(v) => { setPw(v); setError(''); }} autoComplete="current-password" /></div>
          {error && <p className="ax-error" role="alert">{error}</p>}</div>
        <div className="ax-confirm-actions">
          <button type="button" className="ui-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn tone danger" disabled={!pw || busy}>Delete account</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Account: profile, voice, look, what is switched on, data. Works for guests too. */
export function AccountPage({ server, online, prefs, setPrefs, onNav, onHelp }: { server: ServerStatus | null; online: boolean; prefs: Prefs; setPrefs: SetPrefs; onNav: Nav; onHelp: () => void }) {
  const { user, credits, persistent, signOut, refresh, mail } = useAccount();
  const [talking, setTalking] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => { listSessions().then((s) => setSaved(s.length)).catch(() => setSaved(null)); }, []);
  const look = lookOf(prefs);
  const Link = ({ icon: I, label, hint, onClick }: { icon: typeof Coins; label: string; hint: string; onClick: () => void }) => (
    <button type="button" className="ax-linkrow" onClick={onClick}><I size={19} aria-hidden /><span><b>{label}</b><small>{hint}</small></span><ChevronRight size={18} aria-hidden /></button>
  );

  return (
    <div className="ax-page ax-account">
      <PageHead title="Account" />
      <div className="ax-who">
        {user ? <>
          <span className="ax-avatar-big" aria-hidden>{initialOf(user)}</span>
          <div><b>{user.name}</b><span>{user.email}</span></div>
        </> : <>
          <Sabi state={talking ? 'speaking' : 'wink'} look={look} size={76} />
          <div><b>You are using Sabi as a guest.</b><span>Sign in to get 20 classes a day and see your devices.</span>
            <div className="ax-actions"><button type="button" className="ui-btn primary sm" onClick={() => onNav('#/signin')}>Sign in</button><button type="button" className="ui-btn sm" onClick={() => onNav('#/signup')}>Create account</button></div></div>
        </>}
      </div>

      {user && user.verified === false && mail && <section className="ax-verify" aria-labelledby="verify-h">
        <h2 id="verify-h">Confirm your email to get 20 classes a day</h2>
        <p>Sabi sent a 6-digit code to <b>{user.email}</b> when you made your account. Until you confirm, you have 5 classes a day.</p>
        <ConfirmEmail email={user.email} onDone={() => { void refresh(); }} />
      </section>}

      <nav className="ax-links" aria-label="Account pages">
        <Link icon={Coins} label="Credits" hint={credits ? `${credits.balance} of ${credits.dailyAllowance} classes left today` : 'Classes left today'} onClick={() => onNav('#/account/credits')} />
        {user && <Link icon={MonitorSmartphone} label="Sessions" hint="Devices signed in to your account" onClick={() => onNav('#/account/sessions')} />}
        <Link icon={CircleHelp} label="Help" hint="How Sabi works" onClick={onHelp} />
        {user && <Link icon={LogOut} label="Sign out" hint="On this device" onClick={() => { void signOut(); }} />}
      </nav>

      {user && <Profile key={user.id} />}

      <Section id="acc-about" title="About you" sub={user ? 'This is saved with your account. Sabi uses it to choose how to explain things.' : 'This is saved on this device. Sabi uses it to choose how to explain things.'}>
        <ul className="ax-about">
          {([
            ['Name', prefs.profile.name || 'Not given', 0],
            ['Age', AGES.find((x) => x.id === prefs.profile.age)?.name ?? 'Not given', 1],
            ['School', SCHOOLS.find((x) => x.id === prefs.profile.school)?.name ?? 'Not given', 2],
            ['How you like to learn', READS.find((x) => x.id === prefs.profile.reads)?.name ?? 'Not given', 3],
            ['Fields you like', prefs.profile.fields.length ? prefs.profile.fields.map((f) => fieldOf(f).name).join(', ') : 'Not given', 4],
          ] as const).map(([label, value, step]) => (
            <li key={label}><span><small>{label}</small><b>{value}</b></span>
              <button type="button" className="ui-btn sm" onClick={() => onNav(`#/start/${step}`)} aria-label={`Change ${label.toLowerCase()}`}>Change</button></li>
          ))}
        </ul>
      </Section>

      <Section id="acc-class" title="How classes look" sub="Used for every new class you start.">
        <div className="ax-pick">
          <span className="ax-row-label" id="acc-level">How simple</span>
          <div className="ui-seg" role="radiogroup" aria-labelledby="acc-level">
            {LEVELS.map((l) => <button key={l.id} type="button" role="radio" aria-checked={prefs.level === l.id} onClick={() => setPrefs((p) => ({ ...p, level: l.id }))}>{l.name}</button>)}
          </div>
          <p className="ax-fine">How many hard words Sabi uses, and how much each chapter says.</p>
        </div>
        <div className="ax-pick">
          <span className="ax-row-label" id="acc-looks">What the board shows</span>
          <div className="ui-seg" role="radiogroup" aria-labelledby="acc-looks">
            {LOOKS.map((l) => <button key={l.id} type="button" role="radio" aria-checked={prefs.look === l.id} onClick={() => setPrefs((p) => ({ ...p, look: l.id }))}>{l.name}</button>)}
          </div>
          <p className="ax-fine">More drawings, or mostly written notes.</p>
        </div>
        <div className="ax-pick">
          <label className="ax-row-label" htmlFor="acc-way">How Sabi teaches</label>
          <select id="acc-way" className="ax-select" value={prefs.way} onChange={(e) => setPrefs((p) => ({ ...p, way: e.target.value as Prefs['way'] }))}>
            {WAYS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <p className="ax-fine">The kind of explanation, for example a story or a worked sum.</p>
        </div>
      </Section>

      <Section id="acc-voice" title="Sabi's voice" sub="How Sabi sounds in every class.">
        <VoiceControls server={server} prefs={prefs} setPrefs={setPrefs} onPlaying={setTalking} />
      </Section>

      <Section id="acc-look" title="Look" sub={user ? 'Saved with your account.' : 'Saved in this browser.'}>
        <div className="ax-row"><span className="ax-row-label" id="acc-theme">Theme</span>
          <div className="ui-seg" role="radiogroup" aria-labelledby="acc-theme">
            {(['dark', 'light'] as const).map((t) => <button key={t} type="button" role="radio" aria-checked={prefs.theme === t} onClick={() => setPrefs((p) => ({ ...p, theme: t }))}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}
          </div></div>
        <h3 className="ax-h3">Board background</h3>
        <p className="ax-fine">The board behind every class.</p>
        <BoardPicker prefs={prefs} setPrefs={setPrefs} />
      </Section>

      <Section id="acc-ai" title="Voice and AI" sub="What this server has switched on.">
        <ServiceStatus server={server} online={online} prefs={prefs} setPrefs={setPrefs} />
      </Section>

      <Section id="acc-reports" title="Reports" sub="Help make Sabi better.">
        <ReportsSwitch />
      </Section>

      <Section id="acc-data" title="Your data">
        {user
          ? <p className="ax-p">Your classes are saved in this browser{saved != null ? ` (${saved} saved now)` : ''} and kept with your account, so you see them on every device where you sign in.</p>
          : <p className="ax-p">Your classes are saved in this browser, on this device only{saved != null ? ` (${saved} saved now)` : ''}. Clearing your browser data removes them.</p>}
        <SyncLine />
        {!persistent && <p className="ax-p warn">Accounts on this server are temporary. They may be lost when the server restarts.</p>}
        {user && <button type="button" className="ui-btn ax-danger-btn" onClick={() => setDeleting(true)}>Delete account</button>}
      </Section>

      {deleting && <DeleteAccount onClose={() => setDeleting(false)} onDeleted={() => { setDeleting(false); void refresh(); onNav('#/'); }} />}
    </div>
  );
}
