import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Sabi, type PersonaState } from './Sabi';
import type { Credits } from '../lib/account';
import { fillOf, levelOf } from './credits';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog: traps focus, closes on Esc and on the backdrop, gives focus back when it closes.
 * `kind`: 'center' (a card), 'sheet' (slides up from the bottom on phones, centred on desktop), 'side' (from the right).
 */
export function Dialog({ label, onClose, children, kind = 'center', className = '', closeLabel = 'Close', title }: {
  label: string; onClose: () => void; children: React.ReactNode; kind?: 'center' | 'sheet' | 'side'; className?: string; closeLabel?: string; title?: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
      if (!items.length) return;
      const a = items[0], z = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === a || !el.contains(document.activeElement))) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  return (
    <div className={`ax-scrim ax-scrim-${kind}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={`ax-dialog ax-${kind} ui-sheet ${className}`} role="dialog" aria-modal="true" aria-label={label}>
        {kind !== 'center' && <span className="ax-grab" aria-hidden />}
        {title !== undefined && (
          <header className="ax-dialog-head">
            <h2>{title}</h2>
            <button type="button" className="ui-btn icon sm glass" onClick={onClose} aria-label={closeLabel}><X size={17} aria-hidden /></button>
          </header>
        )}
        {children}
      </div>
    </div>
  );
}

/** Sabi with one literal line next to it. The line is announced politely when it changes. */
export function SabiSays({ state = 'idle', look, size = 72, children, className = '', live = true }: { state?: PersonaState; look?: 'gele' | 'fila'; size?: number; children: React.ReactNode; className?: string; live?: boolean }) {
  return (
    <div className={`ax-says ${className}`}>
      <Sabi state={state} look={look} size={size} />
      <p className="ax-bubble" aria-live={live ? 'polite' : undefined}>{children}</p>
    </div>
  );
}

/** A glossy bar that fills to the real share of classes left. */
export function CreditMeter({ credits, big = false }: { credits: Credits | null; big?: boolean }) {
  const level = credits ? levelOf(credits) : 'ok';
  const fill = credits ? fillOf(credits) : 0;
  return (
    <div className={`ax-meter ${big ? 'big' : ''}`} data-level={level} role="meter" aria-label="Classes left today"
      aria-valuemin={0} aria-valuemax={credits?.dailyAllowance ?? 0} aria-valuenow={credits?.balance ?? 0}>
      <span className="ax-meter-fill" style={{ transform: `scaleX(${fill})` }} />
      {big && credits && credits.dailyAllowance <= 24 && <span className="ax-meter-ticks" aria-hidden>{Array.from({ length: credits.dailyAllowance - 1 }, (_, i) => <i key={i} />)}</span>}
    </div>
  );
}

/** A small ring for the credits pill. */
export function CreditRing({ credits, size = 22 }: { credits: Credits | null; size?: number }) {
  const r = 8, c = 2 * Math.PI * r, fill = credits ? fillOf(credits) : 0;
  return (
    <svg className="ax-ring" width={size} height={size} viewBox="0 0 22 22" aria-hidden data-level={credits ? levelOf(credits) : 'ok'}>
      <circle cx="11" cy="11" r={r} className="ax-ring-track" />
      <circle cx="11" cy="11" r={r} className="ax-ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - fill)} transform="rotate(-90 11 11)" />
    </svg>
  );
}

/** Page heading used by every app page. */
export function PageHead({ kicker, title, sub, children }: { kicker?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="ax-pagehead">
      <div className="ax-pagehead-text">
        {kicker && <p className="ax-kicker">{kicker}</p>}
        <h1 className="ui-display">{title}</h1>
        {sub && <p className="ax-sub">{sub}</p>}
      </div>
      {children && <div className="ax-pagehead-end">{children}</div>}
    </header>
  );
}

/** Yes/no question in a dialog (used for delete). */
export function Confirm({ title, body, yes, onYes, onClose, danger = true }: { title: string; body: React.ReactNode; yes: string; onYes: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Dialog label={title} onClose={onClose} className="ax-confirm">
      <h2 className="ax-confirm-title">{title}</h2>
      <div className="ax-confirm-body">{body}</div>
      <div className="ax-confirm-actions">
        <button type="button" className="ui-btn glass" onClick={onClose} data-autofocus>Cancel</button>
        <button type="button" className={`ui-btn ${danger ? 'tone danger' : 'primary'}`} onClick={() => { onYes(); onClose(); }}>{yes}</button>
      </div>
    </Dialog>
  );
}

/** Greeting by the learner's own clock. */
export function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
