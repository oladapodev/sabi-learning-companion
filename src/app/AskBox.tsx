import { useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * The one ask box used on every screen: a glossy field with a round send button (`ui-ask` in ui.css).
 * `label` is what assistive tech reads for the input; the send button is always named "Teach me" unless `sendLabel` is given.
 */
export function AskBox({ onAsk, id, label = 'What do you want to learn?', placeholder = 'Type a topic or a question', sendLabel = 'Teach me', compact = false, disabled = false, autoFocus = false, value, onChange, className = '' }: {
  onAsk: (text: string) => void; id: string; label?: string; placeholder?: string; sendLabel?: string; compact?: boolean; disabled?: boolean; autoFocus?: boolean;
  /** Pass both to control the text from outside (for example, to fill it from an example chip). */
  value?: string; onChange?: (text: string) => void; className?: string;
}) {
  const [own, setOwn] = useState('');
  const text = value ?? own, set = onChange ?? setOwn;
  return (
    <form className={`ui-ask ${compact ? 'compact' : ''} ${className}`} onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (!t || disabled) return; onAsk(t); if (value === undefined) setOwn(''); }}>
      <label className="sr-only" htmlFor={id}>{label}</label>
      <input id={id} value={text} onChange={(e) => set(e.target.value)} maxLength={600} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus} disabled={disabled} enterKeyHint="send" />
      <button className="ui-ask-send" type="submit" aria-label={sendLabel} disabled={disabled || !text.trim()}><ArrowUp size={compact ? 18 : 20} strokeWidth={2.4} aria-hidden /></button>
    </form>
  );
}
