import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Explore } from './app/Explore';
import { Home } from './app/Home';
import { LessonView } from './app/LessonView';
import { ReplayView } from './app/Replay';
import { LivePage } from './app/Live';
import { ConsentCard } from './app/ConsentCard';
import { SettingsDrawer } from './app/SettingsDrawer';
import { HelpDialog } from './app/HelpDialog';
import { hasSavedLesson, clearSavedLesson } from './engine/useSession';
import { useSabiGaze } from './app/Sabi';
import { DEFAULT_BOARD_BG, type BoardBg } from './lib/boards';
import { DEFAULT_LEVEL, type Level } from './lib/levels';
import { DEFAULT_LOOK, DEFAULT_WAY, type Look, type Way } from './lib/styles';
import { parseHash, isStage, isAuth, tabOf, asksFirst, type Route } from './app/router';
import { AccountProvider, useAccount } from './app/useAccount';
import { TopBar, PhoneTop, TabBar, AskSheet } from './app/Shell';
import { ClassesPage } from './app/pages/Classes';
import { LessonsPage } from './app/pages/Lessons';
import { AuthPage } from './app/pages/Auth';
import { AccountPage } from './app/pages/Account';
import { SessionsPage } from './app/pages/Sessions';
import { CreditsPage } from './app/pages/Credits';
import { lookOf } from './app/VoiceSettings';
import { Onboarding } from './app/pages/Onboarding';
import { ComputerPage } from './app/pages/Computer';
import { ComputerBar } from './app/pages/ComputerBar';
import { isDesktop } from './lib/desktop';
import { track } from './lib/telemetry';
import { LinkPage } from './app/pages/Link';
import { usePrefsSync } from './app/usePrefsSync';
import { cleanProfile, type Profile } from './lib/profile';
import { FIELD_IDS } from '../shared/fields.mjs';

// The landing page and its animation library load only when someone opens it.
const Landing = lazy(() => import('./landing/Landing'));
/** Leave the landing page with the board-eraser wipe. If the wipe cannot load, just go. */
const wipeThen = (change: () => void) => { import('./landing/wipe').then((m) => m.eraserWipe(change), change); };

export interface ServerStatus {
  primary?: { provider: string; model: string; female: { name: string; accent: string }; male: { name: string; accent: string } } | null;
  azure: boolean;
  voice?: string;
  ai?: Array<{ name: string; model: string }>;
  /** false on a website where accounts are closed (no storage that lasts): the sign-in buttons are hidden. */
  accounts?: boolean;
  /** true where talking with Sabi (the live voice experiment) is turned on. */
  live?: boolean;
}
export interface Prefs { gender: 'female' | 'male'; rate: number; theme: 'light' | 'dark'; aiOn: boolean; board: BoardBg; level: Level; look: Look; way: Way; askFirst: boolean;
  /** About the learner, from the first-time questions (#/start). See src/lib/profile.ts. */
  profile: Profile }

const PREFS = 'sabi.prefs.v1';
const loadPrefs = (): Prefs => {
  const def: Prefs = { gender: 'female', rate: 1, theme: 'dark', aiOn: true, board: DEFAULT_BOARD_BG, level: DEFAULT_LEVEL, look: DEFAULT_LOOK, way: DEFAULT_WAY, askFirst: true, profile: cleanProfile(null, FIELD_IDS) };
  try { const saved = JSON.parse(localStorage.getItem(PREFS) ?? '{}'); return { ...def, ...saved, profile: cleanProfile(saved.profile, FIELD_IDS) }; } catch { return def; }
};

export default function App() {
  return <AccountProvider><AppRoutes /></AccountProvider>;
}

function AppRoutes() {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  useSabiGaze();
  const [exploreTopic, setExploreTopic] = useState('');
  const [exploreKey, setExploreKey] = useState(0);
  const [server, setServer] = useState<ServerStatus | null>(null);
  // Talk with Sabi (the live voice experiment) may be open to everyone, or only to people the owner allowed.
  const { user: signedIn } = useAccount();
  const [talk, setTalk] = useState(false);
  useEffect(() => {
    if (!server?.live) { setTalk(false); return; }
    let current = true;
    fetch('/api/live/access').then((r) => r.json()).then((d) => { if (current) setTalk(Boolean(d?.allowed)); }).catch(() => { if (current) setTalk(false); });
    return () => { current = false; };
  }, [server?.live, signedIn?.id]);
  const [online, setOnline] = useState(true);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [lessonKey, setLessonKey] = useState(0);
  const [resume, setResume] = useState(false);
  /** Where to go back to after signing in: the last page that was not a sign-in page. */
  const returnTo = useRef('#/');
  // Signed in: settings and the first-time answers are the same on every device.
  usePrefsSync(prefs, setPrefs);

  useEffect(() => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* private mode */ } document.documentElement.dataset.theme = prefs.theme; }, [prefs]);
  // Reports (docs/reference/TELEMETRY.md): which page is shown, and which setting changed (its name only, never its value).
  useEffect(() => { track('page_view', { page: route.page }); }, [route.page]);
  const lastPrefs = useRef(prefs);
  useEffect(() => {
    const before = lastPrefs.current as unknown as Record<string, unknown>, now = prefs as unknown as Record<string, unknown>;
    lastPrefs.current = prefs;
    for (const key of Object.keys(now)) if (before[key] !== now[key] && key !== 'profile') track('setting_changed', { key });
  }, [prefs]);
  useEffect(() => {
    fetch('/api/status').then((r) => r.json()).then((s) => { setServer(s); setOnline(true); if (s?.accounts === false) document.documentElement.dataset.accounts = 'off'; }).catch(() => { setServer({ azure: false }); setOnline(false); });
    fetch('/api/warm').catch(() => {});
  }, []);

  // The URL is the source of truth: links, other screens setting location.hash, and the back button all land here.
  useEffect(() => {
    const sync = () => setRoute(parseHash(location.hash));
    addEventListener('hashchange', sync); addEventListener('popstate', sync);
    return () => { removeEventListener('hashchange', sync); removeEventListener('popstate', sync); };
  }, []);
  /** Where to go when the first-time questions end: the page the person was opening. */
  const afterStart = useRef('#/');
  // First visit to the app: ask the first-time questions once, before the page. Class screens and sign-in are never blocked.
  useEffect(() => {
    if (prefs.profile.done || !asksFirst(route.page)) return;
    if (!location.hash.startsWith('#/start')) afterStart.current = location.hash || '#/';
    history.replaceState(null, '', '#/start');
    setRoute({ page: 'start' });
  }, [route, prefs.profile.done]);
  useEffect(() => {
    if (!isAuth(route.page) && route.page !== 'welcome' && route.page !== 'start') returnTo.current = location.hash || '#/';
    if (route.page !== 'explore') setExploreTopic('');
    setAskOpen(false);
    document.querySelector('.ax-main')?.scrollTo(0, 0);
  }, [route]);

  /** Go to a hash. Adds a history entry, so the back button works. */
  const nav = useCallback((hash: string) => {
    if (location.hash === hash || (hash === '#/' && location.hash === '#/')) { setRoute(parseHash(hash)); return; }
    location.hash = hash;
  }, []);
  /** Same, but replaces the current entry (after sign-in, so back does not return to the form). */
  const replace = useCallback((hash: string) => { history.replaceState(null, '', hash || location.pathname + location.search); setRoute(parseHash(hash)); }, []);
  const toWelcome = useCallback(() => {
    if (isDesktop()) { nav('#/'); return; } // the desktop app has no landing page
    history.pushState(null, '', location.pathname + location.search); setRoute({ page: 'welcome' });
  }, [nav]);
  // Inside the desktop app: mark the page (the top bar moves the window) and start on the Computer page.
  useEffect(() => {
    if (!isDesktop()) return;
    document.documentElement.classList.add('desktop');
    if (parseHash(location.hash).page === 'welcome') replace('#/computer');
  }, [replace]);

  const openLesson = (fresh: boolean) => {
    if (fresh) clearSavedLesson();
    setResume(!fresh && !!hasSavedLesson());
    setLessonKey((k) => k + 1);
    nav('#/lesson');
  };
  const openExplore = (topic: string) => {
    const run = () => { setExploreTopic(topic); setExploreKey((k) => k + 1); nav('#/explore'); setRoute(parseHash('#/explore')); };
    // Inside the app, the ask box travels to its place in the class and the class wipes in under it.
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && route.page !== 'welcome' && !matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(run));
    else run();
  };
  const openReplay = (id: string) => { track('class_reopened', { kind: 'notes' }); nav(`#/replay/${encodeURIComponent(id)}`); };
  const toggleTheme = () => setPrefs((p) => ({ ...p, theme: p.theme === 'light' ? 'dark' : 'light' }));
  const look = lookOf(prefs);
  const back = () => (history.length > 1 ? history.back() : nav('#/'));

  const page = route.page;
  if (page === 'bar') return <ComputerBar prefs={prefs} />;
  if (page === 'welcome') return (
    <Suspense fallback={<div className="boot" />}>
      <Landing onOpenApp={() => wipeThen(() => nav('#/'))} onAsk={(topic) => wipeThen(() => openExplore(topic))} onSignIn={() => wipeThen(() => nav('#/signin'))} />
      <ConsentCard accounts={server?.accounts !== false} />
    </Suspense>
  );

  const dialogs = <>
    {settingsOpen && <SettingsDrawer onClose={() => setSettingsOpen(false)} server={server} online={online} prefs={prefs} setPrefs={setPrefs} />}
    {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
  </>;

  if (page === 'start') {
    const step = route.id !== undefined ? Number(route.id) : undefined;
    const exit = () => (step !== undefined ? nav('#/account') : replace(afterStart.current.startsWith('#/start') ? '#/' : afterStart.current));
    return <Onboarding key={route.id ?? 'all'} prefs={prefs} setPrefs={setPrefs} server={server} only={step} onExit={exit} />;
  }

  if (isStage(page)) return (
    <div className="ax-stage">
      {page === 'explore' && <Explore key={exploreKey} initialTopic={exploreTopic} server={server} prefs={prefs} setPrefs={setPrefs} onExit={() => nav('#/')} onOpenReplay={openReplay} />}
      {page === 'lesson' && <LessonView key={lessonKey} server={server} online={online} prefs={prefs} setPrefs={setPrefs} resume={resume}
        onSettings={() => setSettingsOpen(true)} onExit={() => nav('#/')} onOpenReplay={openReplay} />}
      {page === 'replay' && route.id && <ReplayView key={route.id} id={route.id} onBack={() => nav('#/classes')} prefs={prefs} />}
      {page === 'live' && <LivePage server={server} prefs={prefs} onExit={() => nav('#/')} />}
      {dialogs}
    </div>
  );

  const tab = tabOf(page);
  return (
    <div className="ax-shell">
      <ConsentCard accounts={server?.accounts !== false} />
      <a className="ax-skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <TopBar tab={tab} onNav={nav} onWelcome={toWelcome} theme={prefs.theme} onTheme={toggleTheme} onHelp={() => setHelpOpen(true)} />
      <PhoneTop onNav={nav} onWelcome={toWelcome} theme={prefs.theme} onTheme={toggleTheme} />
      <main className="ax-main" id="main" tabIndex={-1}>
        {page === 'learn' && <Home prefs={prefs} live={talk} onStart={openLesson} onExplore={openExplore} onOpenReplay={openReplay} onNav={nav} />}
        {page === 'classes' && <ClassesPage onOpen={openReplay} onAskAgain={openExplore} onAsk={() => (matchMedia('(max-width: 760px)').matches ? setAskOpen(true) : nav('#/'))} look={look} />}
        {page === 'lessons' && <LessonsPage onStart={openLesson} />}
        {page === 'computer' && <ComputerPage prefs={prefs} />}
        {page === 'link' && route.id && <LinkPage key={route.id} code={route.id} onNav={nav} look={look} />}
        {isAuth(page) && <AuthPage mode={page as 'signin' | 'signup'} look={look} onDone={() => replace(returnTo.current)} onSwitch={() => replace(page === 'signin' ? '#/signup' : '#/signin')} onBack={back} />}
        {page === 'account' && <AccountPage server={server} online={online} prefs={prefs} setPrefs={setPrefs} onNav={nav} onHelp={() => setHelpOpen(true)} />}
        {page === 'sessions' && <SessionsPage onNav={nav} look={look} />}
        {page === 'credits' && <CreditsPage onNav={nav} look={look} />}
      </main>
      <TabBar tab={tab} onNav={nav} onAsk={() => setAskOpen(true)} look={look} />
      {askOpen && <AskSheet onClose={() => setAskOpen(false)} onAsk={openExplore} look={look} />}
      {dialogs}
    </div>
  );
}
