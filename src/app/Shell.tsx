import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Moon, Sun, Sparkles, Home as HomeIcon, Library, GraduationCap, UserRound, ChevronDown, LogOut, MonitorSmartphone, Coins, CircleHelp, Settings, LogIn, UserPlus, Laptop, Minus, Square, X, PictureInPicture2 } from 'lucide-react';
import { FIELDS, type FieldId } from '../../shared/fields.mjs';
import { Sabi } from './Sabi';
import { AskBox } from './AskBox';
import { FieldChip } from './FieldIcon';
import { Dialog } from './kit';
import { useAccount, initialOf } from './useAccount';
import { levelOf, fillOf } from './credits';
import type { Tab } from './router';
import { isDesktop } from '../lib/desktop';
import './computer.css';

export type Nav = (hash: string) => void;

/** Logo: Sabi's face on the light chip, then the name. Goes to the landing page. */
function Logo({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="ax-logo" onClick={onClick} aria-label="Sabi home page">
      <span className="ui-sabi-chip ax-logo-chip"><Sabi state="idle" size={56} /></span>
      <span className="ax-logo-word" aria-hidden>Sabi</span>
    </button>
  );
}

/** Credits as a small chip with a flat meter: green when plenty, yellow when low, solid red at 0. Links to Credits. */
export function CreditsLink({ onNav }: { onNav: Nav; compact?: boolean }) {
  const { credits } = useAccount();
  const level = credits ? levelOf(credits) : 'ok';
  const label = credits ? `Credits: ${credits.balance} of ${credits.dailyAllowance} classes left today` : 'Credits';
  const fill = credits ? fillOf(credits) : 0;
  return (
    <a className="ax-credits" href="#/account/credits" onClick={(e) => { e.preventDefault(); onNav('#/account/credits'); }} aria-label={label} data-level={level}>
      {level !== 'empty' && <span className="ax-credits-bar" aria-hidden><i style={{ transform: `scaleX(${fill})` }} /></span>}
      <span><b>{credits ? credits.balance : '–'}</b> left</span>
    </a>
  );
}

const TABS: Array<{ id: Exclude<Tab, 'account' | 'computer'>; label: string; hash: string; icon: typeof HomeIcon }> = [
  { id: 'learn', label: 'Learn', hash: '#/', icon: Sparkles },
  { id: 'classes', label: 'Classes', hash: '#/classes', icon: Library },
  { id: 'lessons', label: 'Lessons', hash: '#/lessons', icon: GraduationCap },
];
/** Only in the desktop app: the page where Sabi uses the computer for you. */
const COMPUTER_TAB = { id: 'computer' as const, label: 'Computer', hash: '#/computer', icon: Laptop };

/** The desktop window has no system title bar, so the top bar holds its buttons. */
function WindowButtons() {
  const call = (name: string, payload?: unknown) => void (window as unknown as { sabi?: { call: (n: string, p?: unknown) => Promise<unknown> } }).sabi?.call(name, payload).catch(() => {});
  return (
    <div className="ax-win" role="group" aria-label="Window">
      <button type="button" aria-label="Small bar" title="Small bar" onClick={() => call('window.shape', { shape: 'bar' })}><PictureInPicture2 size={17} aria-hidden /></button>
      <button type="button" aria-label="Minimise" title="Minimise" onClick={() => call('window.min')}><Minus size={17} aria-hidden /></button>
      <button type="button" aria-label="Make the window big or small" title="Make the window big or small" onClick={() => call('window.max')}><Square size={14} aria-hidden /></button>
      <button type="button" className="close" aria-label="Close" title="Close" onClick={() => call('window.close')}><X size={17} aria-hidden /></button>
    </div>
  );
}

export function TopBar({ tab, onNav, onWelcome, theme, onTheme, onHelp }: { tab: Tab | null; onNav: Nav; onWelcome: () => void; theme: 'light' | 'dark'; onTheme: () => void; onHelp: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  const [stuck, setStuck] = useState(false);
  const desktop = isDesktop();
  const tabs = desktop ? [...TABS, COMPUTER_TAB] : TABS;
  useLayoutEffect(() => {
    const measure = () => {
      const el = list.current?.querySelector<HTMLElement>('[aria-current="page"]');
      setBar(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    addEventListener('resize', measure); document.fonts?.ready.then(measure);
    return () => removeEventListener('resize', measure);
  }, [tab]);
  useEffect(() => {
    const sc = document.querySelector('.ax-main');
    const on = () => setStuck((sc?.scrollTop ?? 0) > 4);
    sc?.addEventListener('scroll', on, { passive: true }); return () => sc?.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={`ax-top ${stuck ? 'stuck' : ''}`}>
      <div className="ax-top-in">
        <Logo onClick={onWelcome} />
        <nav className="ax-tabs" aria-label="Main" ref={list}>
          {tabs.map((t) => (
            <a key={t.id} href={t.hash} className="ax-tab" aria-current={tab === t.id ? 'page' : undefined} onClick={(e) => { e.preventDefault(); onNav(t.hash); }}><t.icon size={17} aria-hidden strokeWidth={2.2} />{t.label}</a>
          ))}
          {bar && <span className="ax-tab-pill" style={{ transform: `translateX(${bar.x}px)`, width: bar.w }} aria-hidden />}
        </nav>
        <div className="ax-top-end">
          <CreditsLink onNav={onNav} />
          <button type="button" className="ax-iconbtn ax-theme" onClick={onTheme} aria-label={theme === 'light' ? 'Dark theme' : 'Light theme'}>{theme === 'light' ? <Moon size={18} aria-hidden /> : <Sun size={18} aria-hidden />}</button>
          <AccountMenu onNav={onNav} onHelp={onHelp} />
          {desktop && <WindowButtons />}
        </div>
      </div>
    </header>
  );
}

function AccountMenu({ onNav, onHelp }: { onNav: Nav; onHelp: () => void }) {
  const { user, signOut } = useAccount();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    addEventListener('mousedown', down); addEventListener('keydown', key);
    return () => { removeEventListener('mousedown', down); removeEventListener('keydown', key); };
  }, [open]);
  const go = (h: string) => { setOpen(false); onNav(h); };
  const Item = ({ icon: I, label, onClick }: { icon: typeof LogOut; label: string; onClick: () => void }) => (
    <button type="button" role="menuitem" onClick={onClick}><I size={17} aria-hidden />{label}</button>
  );
  return (
    <div className="ax-menu-wrap" ref={wrap}>
      {!user && <button type="button" className="ui-btn primary ax-signin" onClick={() => onNav('#/signin')}>Sign in</button>}
      <button ref={trigger} type="button" className={`ax-acct ${user ? 'user' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={user ? `Account menu for ${user.name}` : 'Account menu'} onClick={() => setOpen((o) => !o)}>
        {user ? <span className="ax-initial" aria-hidden>{initialOf(user)}</span> : <UserRound size={18} aria-hidden />}
        <ChevronDown size={14} aria-hidden className="ax-acct-chev" />
      </button>
      {open && (
        <div className="ax-menu" role="menu" aria-label="Account">
          {user ? <div className="ax-menu-who"><b>{user.name}</b><span>{user.email}</span></div> : <div className="ax-menu-who"><b>Guest</b><span>Classes are saved on this device.</span></div>}
          {!user && <Item icon={LogIn} label="Sign in" onClick={() => go('#/signin')} />}
          {!user && <Item icon={UserPlus} label="Create account" onClick={() => go('#/signup')} />}
          <Item icon={Settings} label="Account" onClick={() => go('#/account')} />
          {user && <Item icon={MonitorSmartphone} label="Sessions" onClick={() => go('#/account/sessions')} />}
          <Item icon={Coins} label="Credits" onClick={() => go('#/account/credits')} />
          <Item icon={CircleHelp} label="Help" onClick={() => { setOpen(false); onHelp(); }} />
          {user && <Item icon={LogOut} label="Sign out" onClick={() => { setOpen(false); void signOut(); }} />}
        </div>
      )}
    </div>
  );
}

/** Phones: a small bar on top (logo, credits, theme) and tabs at the bottom. */
export function PhoneTop({ onNav, onWelcome, theme, onTheme }: { onNav: Nav; onWelcome: () => void; theme: 'light' | 'dark'; onTheme: () => void }) {
  return (
    <header className="ax-ptop">
      <Logo onClick={onWelcome} />
      <div className="ax-top-end">
        <CreditsLink onNav={onNav} />
        <button type="button" className="ax-iconbtn" onClick={onTheme} aria-label={theme === 'light' ? 'Dark theme' : 'Light theme'}>{theme === 'light' ? <Moon size={18} aria-hidden /> : <Sun size={18} aria-hidden />}</button>
      </div>
    </header>
  );
}

export function TabBar({ tab, onNav, onAsk, look }: { tab: Tab | null; onNav: Nav; onAsk: () => void; look: 'gele' | 'fila' }) {
  const T = ({ id, label, hash, icon: I, tone }: { id: Tab; label: string; hash: string; icon: typeof HomeIcon; tone: string }) => (
    <a href={hash} className="ax-btab" aria-current={tab === id ? 'page' : undefined} onClick={(e) => { e.preventDefault(); onNav(hash); }} style={{ '--tone': tone } as React.CSSProperties}>
      <span className="ax-btab-pill"><I size={21} aria-hidden strokeWidth={tab === id ? 2.4 : 1.9} /></span><span>{label}</span>
    </a>
  );
  return (
    <nav className="ax-bottom" aria-label="Main">
      <T id="learn" label="Learn" hash="#/" icon={Sparkles} tone="var(--c-blue)" />
      <T id="classes" label="Classes" hash="#/classes" icon={Library} tone="var(--c-violet)" />
      <button type="button" className="ax-btab ax-ask-tab" onClick={onAsk} aria-label="Ask Sabi">
        <span className="ax-ask-face"><Sabi state="idle" look={look} size={60} /></span><span>Ask</span>
      </button>
      <T id="lessons" label="Lessons" hash="#/lessons" icon={GraduationCap} tone="var(--c-yellow)" />
      <T id="account" label="Account" hash="#/account" icon={UserRound} tone="var(--c-pink)" />
    </nav>
  );
}

/** The Ask sheet (phones): the ask box and field chips that fill an example. */
export function AskSheet({ onClose, onAsk, look }: { onClose: () => void; onAsk: (topic: string) => void; look: 'gele' | 'fila' }) {
  const [text, setText] = useState('');
  const [field, setField] = useState<FieldId | null>(null);
  const pick = (id: FieldId) => {
    const f = FIELDS.find((x) => x.id === id)!;
    const i = field === id ? (f.examples.indexOf(text) + 1) % f.examples.length : 0;
    setField(id); setText(f.examples[i]);
  };
  return (
    <Dialog kind="sheet" label="Ask Sabi" closeLabel="Close" title={<span className="ax-sheet-title"><Sabi state={text ? 'listening' : 'curious'} look={look} size={44} />What do you want to learn?</span>} onClose={onClose} className="ax-asksheet">
      <div data-field={field ?? undefined}>
        <AskBox id="ask-sheet" onAsk={(t) => { onClose(); onAsk(t); }} value={text} onChange={setText} autoFocus />
      </div>
      <p className="ax-fine ax-sheet-hint">Or pick a field for an example question.</p>
      <div className="ax-chiprow wrap">{FIELDS.map((f) => <FieldChip key={f.id} field={f.id} pressed={field === f.id} onClick={() => pick(f.id)} />)}</div>
    </Dialog>
  );
}
