import { useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { setWipeOrigin } from './wipe';

/** Remember the pressed element's centre so the leave transition grows from it. */
export const fromEl = (el: Element) => { const r = el.getBoundingClientRect(); setWipeOrigin(r.left + r.width / 2, r.top + r.height / 2); };

/** The ask box: one flat field and a round send button named "Teach me". */
export function Ask({ id, onAsk, placeholder, onFocus }: { id: string; onAsk: (q: string) => void; placeholder: string; onFocus?: () => void }) {
  const [value, setValue] = useState('');
  const send = useRef<HTMLButtonElement>(null);
  return (
    <form className="ui-ask lp-ask" onSubmit={(e) => { e.preventDefault(); const q = value.trim(); if (!q) return; fromEl(send.current!); onAsk(q); }}>
      <label className="sr-only" htmlFor={id}>What do you want to learn?</label>
      <input id={id} value={value} onChange={(e) => setValue(e.target.value)} onFocus={onFocus} maxLength={240} placeholder={placeholder} autoComplete="off" enterKeyHint="send" />
      <button ref={send} className="ui-ask-send" type="submit" aria-label="Teach me" title="Teach me" disabled={!value.trim()}><ArrowUp size={21} strokeWidth={2.4} aria-hidden /></button>
    </form>
  );
}
