import { Sabi } from './Sabi';
import { Sparkles, BookOpen, PlayCircle, SlidersHorizontal, CircleHelp, Moon, Sun } from 'lucide-react';

export type Route = 'welcome' | 'home' | 'explore' | 'lesson' | 'replays';

export function Rail({ route, onRoute, onSettings, onHelp, theme, onTheme }: { route: Route; onRoute: (r: Route) => void; onSettings: () => void; onHelp: () => void; theme: 'light' | 'dark'; onTheme: () => void }) {
  const Item = ({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button className={`rail-btn ${active ? 'active' : ''}`} onClick={onClick} aria-label={label} aria-current={active ? 'page' : undefined} data-tip={label}>{children}</button>
  );
  return (
    <nav className="rail" aria-label="Main">
      <button className="rail-logo" onClick={() => onRoute('welcome')} aria-label="About Sabi" data-tip="About Sabi">
        <Sabi state="idle" size={40} />
      </button>
      <div className="rail-group">
        <Item label="Lessons" active={route === 'home' || route === 'lesson'} onClick={() => onRoute('home')}><BookOpen size={20} /></Item>
        <Item label="Ask Sabi" active={route === 'explore'} onClick={() => onRoute('explore')}><Sparkles size={20} /></Item>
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
