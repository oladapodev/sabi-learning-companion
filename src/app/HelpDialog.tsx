import { MessageCircleQuestion, NotebookPen, Hand, Library, Coins, MousePointer2 } from 'lucide-react';
import { Dialog } from './kit';
import { Sabi } from './Sabi';

const ITEMS = [
  { icon: MessageCircleQuestion, tone: 'var(--c-blue)', title: 'Ask anything', text: 'Type a topic or a question. Sabi explains it out loud and builds a lesson on a board, one chapter at a time.' },
  { icon: NotebookPen, tone: 'var(--c-green)', title: 'Notes are written down', text: 'The key points go on the board as numbered notes. Each number points at the part of the picture it is about.' },
  { icon: Hand, tone: 'var(--c-yellow)', title: 'Your turn', text: 'Sabi stops to ask you a short question. Pick an answer, or skip it. You can also type a question at any time.' },
  { icon: Library, tone: 'var(--c-violet)', title: 'Classes are saved', text: 'Every class is saved in this browser, on this device. Open it again from Classes.' },
  { icon: Coins, tone: 'var(--c-orange)', title: 'Classes per day', text: 'Each new class uses 1. Questions inside a class are free. Without an account you get 5 a day; with an account, 20.' },
  { icon: MousePointer2, tone: 'var(--c-pink)', title: 'Board keys', text: 'Hold Space to move the board. Ctrl and scroll to zoom. Esc stops Sabi talking.' },
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog label="Help" title="How Sabi works" closeLabel="Close help" onClose={onClose} className="ax-help">
      <div className="ax-help-hero"><Sabi state="wink" size={64} /><p>Here is everything you need. It is short.</p></div>
      <ul className="ax-help-list">
        {ITEMS.map(({ icon: I, tone, title, text }) => (
          <li key={title} style={{ '--tone': tone } as React.CSSProperties}><span className="ax-orb" aria-hidden><I size={17} /></span><div><b>{title}</b><p>{text}</p></div></li>
        ))}
      </ul>
    </Dialog>
  );
}
