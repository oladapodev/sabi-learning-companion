import type { Status } from '../engine/useSession';

const LABEL: Record<Status, string> = { ready: 'Ready', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', yourTurn: 'Your turn', offline: 'Offline (scripted)' };

export function StatusPill({ status, level = 0 }: { status: Status; level?: number }) {
  return (
    <span className={`status-pill st-${status}`} role="status" aria-live="polite" data-testid="status">
      {status === 'listening' ? (
        <span className="meter" aria-hidden>{[0.6, 1, 0.75].map((k, i) => <i key={i} style={{ transform: `scaleY(${0.25 + Math.min(1, level * k * 1.6) * 0.75})` }} />)}</span>
      ) : status === 'speaking' ? (
        <span className="wave" aria-hidden><i /><i /><i /></span>
      ) : status === 'thinking' ? (
        <span className="dots" aria-hidden><i /><i /><i /></span>
      ) : <span className="dot" aria-hidden />}
      {status === 'speaking' ? 'Speaking + drawing' : LABEL[status]}
    </span>
  );
}
