/** Client for the server's streamed AI tutor (/api/tutor): NDJSON "beats". Keys never reach the browser. */
import { validateOps } from '../../shared/ops.mjs';
import type { Op } from '../board/layout';

export interface Beat { say: string; ops: Op[] }
export interface AiHandlers {
  onProvider?: (name: string, model: string) => void;
  onFirst?: (ms: number) => void;
  onBeat: (b: Beat) => void;
  onBlocked?: (reason: string) => void;
  onFallback?: (from: string, reason: string) => void;
  onDone: (info: { provider: string; model: string; ms: number; blocked: number }) => void;
  onError: (message: string) => void;
}
export interface AiRequest { question: string; stepId: string; stepSay: string; log: Array<{ from: string; text: string }>; board?: string }

/** Parse complete NDJSON lines; returns parsed objects and the unfinished remainder. */
export function parseNDJSON(buf: string): { items: Array<Record<string, any>>; rest: string } {
  const lines = buf.split('\n');
  const rest = lines.pop() ?? '';
  const items: Array<Record<string, any>> = [];
  for (const l of lines) { const t = l.trim(); if (!t) continue; try { items.push(JSON.parse(t)); } catch { /* skip */ } }
  return { items, rest };
}

export async function askTutor(req: AiRequest, h: AiHandlers, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/tutor', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) });
  } catch (e) {
    if (!signal.aborted) h.onError('Sabi could not reach its server.');
    return;
  }
  if (!res.ok || !res.body) { h.onError(res.status === 503 ? 'Live answers are off right now.' : 'Live answers are not available right now.'); return; }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const parsed = parseNDJSON(buf + dec.decode(value, { stream: true }));
      buf = parsed.rest;
      for (const d of parsed.items) {
        if (d.type === 'provider') h.onProvider?.(d.name, d.model);
        else if (d.type === 'first') h.onFirst?.(d.ms);
        else if (d.type === 'beat') {
          const say = typeof d.say === 'string' ? d.say.slice(0, 300) : '';
          const { ops } = validateOps(d.ops, { stepId: req.stepId });
          if (say || ops.length) h.onBeat({ say, ops: ops as Op[] });
        }
        else if (d.type === 'blocked') h.onBlocked?.(d.reason);
        else if (d.type === 'fallback') h.onFallback?.(d.from, d.reason);
        else if (d.type === 'error') { finished = true; h.onError(d.message); }
        else if (d.type === 'done') { finished = true; h.onDone({ provider: d.provider, model: d.model, ms: d.ms, blocked: d.blocked }); }
      }
    }
  } catch {
    if (!signal.aborted) h.onError('The live answer was cut off.');
    return;
  }
  if (!finished && !signal.aborted) h.onError('The live answer ended early.');
}
