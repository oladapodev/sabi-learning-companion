import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Play, RotateCcw, Trash2 } from 'lucide-react';
import { fieldOf } from '../../../shared/fields.mjs';
import { LIBRARY_EVENT, deleteSession, listSessions } from '../../engine/recorder';
import { FieldArt } from '../FieldArt';
import { fmtDuration, fmtWhen } from '../format';
import { visibleItems, countsText, type LibraryItem } from '../library';

/** Saved classes and replays from this browser, newest first. Failed starts are left out. */
export function useLibrary() {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => listSessions().then((s) => { setItems(visibleItems(s)); setError(''); })
    .catch(() => { setItems([]); setError('Sabi could not read your saved classes. Reload the page and try again.'); }), []);
  useEffect(() => {
    void refresh();
    const on = () => { void refresh(); };
    // LIBRARY_EVENT: a class was saved or deleted here, or came from the account (src/lib/sync.ts).
    addEventListener('focus', on); addEventListener(LIBRARY_EVENT, on);
    return () => { removeEventListener('focus', on); removeEventListener(LIBRARY_EVENT, on); };
  }, [refresh]);
  const remove = useCallback(async (id: string) => { await deleteSession(id); await refresh(); }, [refresh]);
  return { items, error, refresh, remove };
}

/** One saved class as a card: a solid field-colour top with the field drawing, then the title. The whole card opens it. */
export function ClassCard({ item, onOpen, onAskAgain, onDelete }: { item: LibraryItem; onOpen: (id: string) => void; onAskAgain?: (title: string) => void; onDelete?: (item: LibraryItem) => void }) {
  const f = item.field ? fieldOf(item.field) : null;
  const label = item.kind === 'replay' ? 'Guided lesson' : f ? f.name : 'Class';
  const meta = [fmtWhen(item.when), item.kind === 'class' ? countsText(item) : null, item.duration > 0 ? fmtDuration(item.duration) : null].filter(Boolean).join(' · ');
  return (
    <article className="saved-class ax-card" data-field={item.field ?? undefined}>
      <div className={`ax-card-top ${f ? '' : 'plain'}`}>
        <FieldArt field={item.field} kind={item.kind === 'replay' ? 'book' : undefined} size={56} />
        <span className="ax-card-tag">{label}</span>
      </div>
      <div className="ax-card-body">
        <h3>{item.title}</h3>
        <p>{meta}</p>
        <div className="ax-card-foot">
          {/* The open button stretches over the whole card (see .ax-card-open::after). */}
          <button type="button" className="ax-card-open" onClick={() => onOpen(item.id)}>
            {item.kind === 'class' ? <>Open class <ArrowRight size={16} aria-hidden /></> : <><Play size={15} aria-hidden /> Watch replay</>}
          </button>
          {onAskAgain && item.kind === 'class' && <button type="button" className="ax-card-act" onClick={() => onAskAgain(item.title)}><RotateCcw size={14} aria-hidden /><span className="ax-act-text">Ask again</span></button>}
          {onDelete && <button type="button" className="ax-card-act icon" aria-label={`Delete ${item.title}`} onClick={() => onDelete(item)}><Trash2 size={16} aria-hidden /></button>}
        </div>
      </div>
    </article>
  );
}
