import type { Status } from '../engine/useSession';

const LABEL: Record<Status, string> = { ready: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', yourTurn: 'Your turn', offline: 'Offline (scripted)' };

/** What Sabi is doing in the guided lesson: a flat dot or a small level meter, then a word. */
export function StatusPill({ status, level = 0 }: { status: Status; level?: number }) {
  return (
    <span className={`cs-pill st-${status}`} role="status" aria-live="polite" data-testid="status">
      {status === 'listening' ? (
        <span className="cs-pill-meter" aria-hidden>{[0.6, 1, 0.75].map((k, i) => <i key={i} style={{ transform: `scaleY(${0.25 + Math.min(1, level * k * 1.6) * 0.75})` }} />)}</span>
      ) : <span className="cs-pill-dot" aria-hidden />}
      {status === 'speaking' ? 'Speaking + drawing' : LABEL[status]}
    </span>
  );
}
