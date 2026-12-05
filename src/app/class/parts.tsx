/** Pieces shared by the live class, the guided lesson and the saved class: chapter strip, background
 * picker, notes list, sources list, Sabi's dock with its speech bubble, a popover, a media hook. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { Sabi, type PersonaState } from '../Sabi';
import { BOARD_BACKGROUNDS, type BoardBg } from '../../lib/boards';
import '../class.css';

export function useMedia(query: string): boolean {
  const get = () => typeof matchMedia !== 'undefined' && matchMedia(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const m = matchMedia(query), f = () => setOn(m.matches);
    m.addEventListener('change', f); f();
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
export const usePhone = () => useMedia('(max-width: 719px)');

/** Remembered per viewer (a convenience only, so every read and write is guarded). */
export function useLocalFlag(key: string, initial: boolean): [boolean, (v: boolean | ((b: boolean) => boolean)) => void] {
  const [v, setV] = useState<boolean>(() => { try { const s = localStorage.getItem(key); return s === null ? initial : s === '1'; } catch { return initial; } });
  const set = (n: boolean | ((b: boolean) => boolean)) => setV((old) => { const next = typeof n === 'function' ? n(old) : n; try { localStorage.setItem(key, next ? '1' : '0'); } catch { /* private mode */ } return next; });
  return [v, set];
}

/* ---------- chapter strip ---------- */
export interface StripItem { title: string; ready: boolean }
/** One flat segment per chapter. The current one is a solid block of the field colour. */
export function ChapterStrip({ items, current, onPick, compact = false }: { items: StripItem[]; current: number; onPick: (i: number) => void; compact?: boolean }) {
  if (!items.length) return null;
  return <nav className={`cs-strip ${compact ? 'compact' : ''}`} aria-label="Chapters">
    {items.map((it, i) => <button key={i} type="button" className={`cs-strip-seg ${i === current ? 'on' : i < current ? 'done' : ''}`} disabled={!it.ready}
      aria-current={i === current ? 'step' : undefined} aria-label={`Chapter ${i + 1}: ${it.title}`} title={it.title} onClick={() => onPick(i)}>
      <i aria-hidden />{!compact && <span><b>{i + 1}</b>{it.title}</span>}
    </button>)}
  </nav>;
}

/* ---------- board background picker ---------- */
export function BgPicker({ value, onChange }: { value: BoardBg; onChange: (b: BoardBg) => void }) {
  return <div className="cs-bgpick" role="radiogroup" aria-label="Board background">
    {BOARD_BACKGROUNDS.map((b) => <button key={b.id} type="button" role="radio" aria-checked={value === b.id} className={value === b.id ? 'on' : ''} onClick={() => onChange(b.id)}>
      <i className={`cs-bgswatch board-bg-${b.id}`} aria-hidden /><span>{b.name}</span>
    </button>)}
  </div>;
}

/* ---------- popover (menu) ---------- */
export function Popover({ open, onClose, label, children, className = '' }: { open: boolean; onClose: () => void; label: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const t = e.target as HTMLElement; if (ref.current && !ref.current.contains(t) && !t.closest('[data-popover-toggle]')) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('pointerdown', down); addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', down); removeEventListener('keydown', key); };
  }, [open, onClose]);
  if (!open) return null;
  return <div ref={ref} className={`cs-pop ${className}`} role="dialog" aria-label={label}>{children}</div>;
}

/* ---------- notes ---------- */
export interface NoteRow { id: string; chapter: number; n: number; text: string }
export function NotesList({ chapters, notes, active, onPick, empty }: { chapters: Array<{ index: number; title: string }>; notes: NoteRow[]; active?: string | null; onPick?: (n: NoteRow) => void; empty: ReactNode }) {
  if (!notes.length) return <div className="cs-empty">{empty}</div>;
  return <div className="cs-notes">
    {chapters.filter((c) => notes.some((n) => n.chapter === c.index)).map((c) => <section key={c.index} aria-label={`Chapter ${c.index + 1}`}>
      <h3><span>{c.index + 1}</span>{c.title}</h3>
      <ol>{notes.filter((n) => n.chapter === c.index).map((n) => <li key={n.id}>
        {onPick ? <button type="button" className={active === n.id ? 'on' : ''} onClick={() => onPick(n)}><b aria-hidden>{n.n}</b><span>{n.text}</span></button>
          : <div className="cs-note"><b aria-hidden>{n.n}</b><span>{n.text}</span></div>}
      </li>)}</ol>
    </section>)}
  </div>;
}

/* ---------- sources ---------- */
export function SourcesList({ sources }: { sources: Array<{ title: string; url: string; credit?: string }> }) {
  if (!sources.length) return <div className="cs-empty"><b>No sources yet.</b><p>When Sabi uses Wikipedia or a picture from Wikimedia Commons, the link and credit show here.</p></div>;
  return <ul className="cs-sources">
    {sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer noopener"><span>{s.title}</span><ExternalLink size={14} aria-hidden /></a>{s.credit && <small>{s.credit}</small>}</li>)}
  </ul>;
}

/* ---------- Sabi's dock ---------- */
/** Sabi with a flat speech bubble. `status` stays readable by assistive tech; `children` go under the bubble. */
export function SabiDock({ face, look = 'gele', status, statusClass = '', statusRole = true, caption, captionTestId, tone, children, compact = false, extra }: {
  face: PersonaState; look?: 'gele' | 'fila'; status: ReactNode; statusClass?: string; statusRole?: boolean; caption: ReactNode; captionTestId?: string; tone?: 'bad' | 'turn' | 'ok'; children?: ReactNode; compact?: boolean; extra?: ReactNode;
}) {
  return <div className={`cs-dock ${compact ? 'compact' : ''}`}>
    <div className="cs-dock-sabi"><Sabi state={face} look={look} size={compact ? 58 : 84} /></div>
    <div className="cs-dock-main">
      <div className={`cs-bubble ${tone ?? ''}`}>
        <div className={`cs-status ${statusClass}`} role={statusRole ? 'status' : undefined} aria-live={statusRole ? 'polite' : undefined}>{status}</div>
        {caption && <p className="cs-caption" aria-live="polite" data-testid={captionTestId}>{caption}</p>}
        {extra}
      </div>
      {children}
    </div>
  </div>;
}
