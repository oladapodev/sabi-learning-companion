import { X } from 'lucide-react';

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Help" onClick={(e) => e.stopPropagation()}>
        <header className="drawer-head"><h2>How Sabi works</h2><button className="icon-btn" onClick={onClose} aria-label="Close help" autoFocus><X size={18} /></button></header>
        <ul className="help-list">
          <li><b>Sabi talks and draws</b>, then waits for you. Nothing moves on until you answer.</li>
          <li><b>Interrupt any time:</b> type, press Talk, click the board or press <kbd>Esc</kbd>.</li>
          <li><b>Your sums are checked by Sabi's calculator</b>, never guessed by the AI.</li>
          <li><b>Board tools:</b> <kbd>V</kbd> select, <kbd>H</kbd> pan, <kbd>P</kbd> pen, <kbd>M</kbd> highlighter, <kbd>T</kbd> text, <kbd>E</kbd> eraser. Hold <kbd>Space</kbd> to pan, <kbd>Ctrl</kbd> + scroll to zoom.</li>
          <li><b>Replays:</b> every lesson is saved on this device. Watch it again or download it as a video.</li>
        </ul>
      </div>
    </div>
  );
}
