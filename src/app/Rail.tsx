import { Sparkles, BookOpen, PlayCircle, SlidersHorizontal, CircleHelp, Moon, Sun } from 'lucide-react';

export type Route = 'home' | 'explore' | 'lesson' | 'replays';

export function Rail({ route, onRoute, onSettings, onHelp, theme, onTheme }: { route: Route; onRoute: (r: Route) => void; onSettings: () => void; onHelp: () => void; theme: 'light' | 'dark'; onTheme: () => void }) {
  const Item = ({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button className={`rail-btn ${active ? 'active' : ''}`} onClick={onClick} aria-label={label} aria-current={active ? 'page' : undefined} data-tip={label}>{children}</button>
  );
  return (
    <nav className="rail" aria-label="Main">
      <button className="rail-logo" onClick={() => onRoute('home')} aria-label="Sabi home" data-tip="Home">
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden><rect x="1" y="1" width="30" height="30" rx="9" fill="var(--primary)" /><path d="M21.5 11.2c-1-1.6-2.9-2.5-5.2-2.5-3 0-5.1 1.6-5.1 3.9 0 5 9.9 2.9 9.9 7.3 0 2-2 3.4-4.8 3.4-2.4 0-4.3-1-5.3-2.8" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" /></svg>
      </button>
      <div className="rail-group">
        <Item label="Lessons" active={route === 'home' || route === 'lesson'} onClick={() => onRoute('home')}><BookOpen size={20} /></Item>
        <Item label="Explore any topic" active={route === 'explore'} onClick={() => onRoute('explore')}><Sparkles size={20} /></Item>
        <Item label="Replays" active={route === 'replays'} onClick={() => onRoute('replays')}><PlayCircle size={20} /></Item>
        <Item label="Voice & AI settings" onClick={onSettings}><SlidersHorizontal size={20} /></Item>
      </div>
      <div className="rail-group bottom">
        <Item label={theme === 'light' ? 'Dark theme' : 'Light theme'} onClick={onTheme}>{theme === 'light' ? <Moon size={20} /> : <Sun size={20} />}</Item>
        <Item label="Help" onClick={onHelp}><CircleHelp size={20} /></Item>
      </div>
    </nav>
  );
}
