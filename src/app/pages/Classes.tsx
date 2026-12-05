import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { fieldOf, type FieldId } from '../../../shared/fields.mjs';
import { Sabi } from '../Sabi';
import { Confirm } from '../kit';
import { filterItems, fieldsIn, type LibraryItem } from '../library';
import { ClassCard, useLibrary } from './ClassList';
import { SyncLine } from '../SyncLine';
import { useAccount } from '../useAccount';

/** Classes: every saved class and replay on this device, as cards. */
export function ClassesPage({ onOpen, onAskAgain, onAsk, look }: { onOpen: (id: string) => void; onAskAgain: (title: string) => void; onAsk: () => void; look: 'gele' | 'fila' }) {
  const { items, error, remove } = useLibrary();
  const { user } = useAccount();
  const [q, setQ] = useState('');
  const [field, setField] = useState<FieldId | 'all'>('all');
  const [doomed, setDoomed] = useState<LibraryItem | null>(null);
  const all = items ?? [];
  const shown = useMemo(() => filterItems(all, q, field), [all, q, field]);
  const fields = useMemo(() => fieldsIn(all), [all]);

  return (
    <div className="ax-page ax-classes">
      <div className="ax-classes-head">
        <h1 className="ax-big-h">Your <span className="ax-key">classes</span></h1>
        {all.length > 0 && (
          <label className="ax-search">
            <Search size={18} aria-hidden />
            <input type="search" aria-label="Search your classes" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}
      </div>
      <SyncLine />
      {fields.length > 1 && (
        <div className="ax-chiprow ax-filter" role="group" aria-label="Filter by field">
          <button type="button" className="ax-fchip" aria-pressed={field === 'all'} onClick={() => setField('all')}>All <small>{all.length}</small></button>
          {fields.map((f) => (
            <button key={f} type="button" className="ax-fchip" data-field={f} aria-pressed={field === f} onClick={() => setField(field === f ? 'all' : f)}><i aria-hidden />{fieldOf(f).name}</button>
          ))}
        </div>
      )}
      {error && <p className="ax-error" role="alert">{error}</p>}
      <section aria-label="Your classes">
        {items === null ? <p className="ax-fine">Opening your classes…</p>
          : !all.length ? (
            <div className="ax-emptyblock">
              <Sabi state="curious" look={look} size={120} />
              <div><h2>No classes yet.</h2><p>Ask a question. The class is saved here.</p>
                <button type="button" className="ui-btn primary lg" onClick={onAsk}>Ask a question</button></div>
            </div>
          ) : shown.length ? (
            <div className="ax-cards">{shown.map((c) => <ClassCard key={c.id} item={c} onOpen={onOpen} onAskAgain={onAskAgain} onDelete={setDoomed} />)}</div>
          ) : (
            <div className="ax-emptyblock"><Sabi state="surprised" look={look} size={96} /><div><h2>Nothing matches.</h2>
              <button type="button" className="ui-btn" onClick={() => { setQ(''); setField('all'); }}>Show all classes</button></div></div>
          )}
      </section>
      {doomed && <Confirm title="Delete this class?" body={<p>“{doomed.title}” will be removed from {user ? 'this device and from your account' : 'this device'}. This cannot be undone.</p>} yes="Delete" onYes={() => { void remove(doomed.id); }} onClose={() => setDoomed(null)} />}
    </div>
  );
}
