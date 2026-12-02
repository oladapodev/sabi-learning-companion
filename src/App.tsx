import { useCallback, useEffect, useState } from 'react';
import { Rail, type Route } from './app/Rail';
import { Explore } from './app/Explore';
import { Home } from './app/Home';
import { LessonView } from './app/LessonView';
import { ReplaysPage, ReplayView } from './app/Replay';
import { SettingsDrawer } from './app/SettingsDrawer';
import { HelpDialog } from './app/HelpDialog';
import { hasSavedLesson, clearSavedLesson } from './engine/useSession';

export interface ServerStatus {
  primary?: { provider: string; model: string; female: { name: string; accent: string }; male: { name: string; accent: string } } | null;
  azure: boolean;
  voice?: string;
  ai?: Array<{ name: string; model: string }>;
}
export interface Prefs { gender: 'female' | 'male'; rate: number; theme: 'light' | 'dark'; aiOn: boolean }

const PREFS = 'sabi.prefs.v1';
const loadPrefs = (): Prefs => {
  const def: Prefs = { gender: 'female', rate: 1, theme: 'light', aiOn: true };
  try { return { ...def, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') }; } catch { return def; }
};

export default function App() {
  const [route, setRoute] = useState<Route>(() => (location.hash.startsWith('#/replay') ? 'replays' : location.hash === '#/explore' ? 'explore' : location.hash === '#/lesson' ? 'lesson' : 'home'));
  const [exploreTopic, setExploreTopic] = useState('');
  const [exploreKey, setExploreKey] = useState(0);
  const [replayId, setReplayId] = useState<string | null>(() => (location.hash.startsWith('#/replay/') ? location.hash.slice(9) : null));
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [online, setOnline] = useState(true);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [lessonKey, setLessonKey] = useState(0);
  const [resume, setResume] = useState(false);

  useEffect(() => { if (route !== 'explore') setExploreTopic(''); }, [route]);
  useEffect(() => { localStorage.setItem(PREFS, JSON.stringify(prefs)); document.documentElement.dataset.theme = prefs.theme; }, [prefs]);
  useEffect(() => {
    fetch('/api/status').then((r) => r.json()).then((s) => { setServer(s); setOnline(true); }).catch(() => { setServer({ azure: false }); setOnline(false); });
    fetch('/api/warm').catch(() => {});
  }, []);

  useEffect(() => {
    const syncHash = () => { const hash = location.hash; setRoute(hash.startsWith('#/replay') ? 'replays' : hash === '#/explore' ? 'explore' : hash === '#/lesson' ? 'lesson' : 'home'); setReplayId(hash.startsWith('#/replay/') ? hash.slice(9) : null); };
    addEventListener('hashchange', syncHash); return () => removeEventListener('hashchange', syncHash);
  }, []);

  const go = useCallback((r: Route) => { setRoute(r); if (r !== 'replays') setReplayId(null); history.replaceState(null, '', r === 'home' ? '#/' : `#/${r}`); }, []);
  const openLesson = (fresh: boolean) => {
    if (fresh) clearSavedLesson();
    setResume(!fresh && !!hasSavedLesson());
    setLessonKey((k) => k + 1);
    go('lesson');
  };
  const openExplore = (topic: string) => { setExploreTopic(topic); setExploreKey(k => k + 1); go('explore'); };
  const openReplay = (id: string) => { setReplayId(id); setRoute('replays'); history.replaceState(null, '', `#/replay/${id}`); };

  return (
    <div className="shell">
      <Rail route={route} onRoute={go} onSettings={() => setSettingsOpen(true)} onHelp={() => setHelpOpen(true)}
        theme={prefs.theme} onTheme={() => setPrefs((p) => ({ ...p, theme: p.theme === 'light' ? 'dark' : 'light' }))} />
      <main className="stage">
        {route === 'home' && <Home server={server} prefs={prefs} setPrefs={setPrefs} onStart={openLesson} onExplore={openExplore} onOpenReplay={openReplay} />}
        {route === 'explore' && <Explore key={exploreKey} initialTopic={exploreTopic} server={server} prefs={prefs} onExit={() => go('home')} onOpenReplay={openReplay} />}
        {route === 'lesson' && <LessonView key={lessonKey} server={server} online={online} prefs={prefs} setPrefs={setPrefs} resume={resume}
          onSettings={() => setSettingsOpen(true)} onExit={() => go('home')} onOpenReplay={openReplay} />}
        {route === 'replays' && (replayId ? <ReplayView key={replayId} id={replayId} onBack={() => { setReplayId(null); history.replaceState(null, '', '#/replays'); }} /> : <ReplaysPage onOpen={openReplay} />)}
      </main>
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} server={server} online={online} prefs={prefs} setPrefs={setPrefs} />
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
