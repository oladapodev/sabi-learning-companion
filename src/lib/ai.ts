/** Client for the server's streamed AI tutor (/api/tutor). Keys never reach the browser. */
export type AiAction = 'none' | 'show_me' | 'highlight_target' | 'repeat_step';
export interface AiHandlers {
  onProvider?: (name: string, model: string) => void;
  onFirst?: (ms: number) => void;
  onSentence: (text: string) => void;
  onBlocked?: (reason: string) => void;
  onFallback?: (from: string, reason: string) => void;
  onDone: (info: { provider: string; model: string; ms: number; blocked: number; action: AiAction }) => void;
  onError: (message: string) => void;
}
export interface AiRequest { question: string; stepId: string; stepSay: string; log: Array<{ from: string; text: string }> }

const ACTIONS: AiAction[] = ['none', 'show_me', 'highlight_target', 'repeat_step'];

export function parseSSE(chunk: string): Array<{ event: string; data: unknown }> {
  const out: Array<{ event: string; data: unknown }> = [];
  for (const block of chunk.split('\n\n')) {
    const ev = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (ev && data) { try { out.push({ event: ev, data: JSON.parse(data) }); } catch { /* skip */ } }
  }
  return out;
}

export async function askTutor(req: AiRequest, h: AiHandlers, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/tutor', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) });
  } catch (e) {
    if (!signal.aborted) h.onError(`Could not reach the Sabi server (${(e as Error).message}).`);
    return;
  }
  if (!res.ok || !res.body) { h.onError(`AI unavailable: ${(await res.text().catch(() => '')).slice(0, 120) || res.status}`); return; }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const cut = buf.lastIndexOf('\n\n');
      if (cut < 0) continue;
      const ready = buf.slice(0, cut); buf = buf.slice(cut + 2);
      for (const { event, data } of parseSSE(ready)) {
        const d = data as Record<string, any>;
        if (event === 'provider') h.onProvider?.(d.name, d.model);
        else if (event === 'first') h.onFirst?.(d.ms);
        else if (event === 'sentence' && typeof d.text === 'string') h.onSentence(d.text.slice(0, 300));
        else if (event === 'blocked') h.onBlocked?.(d.reason);
        else if (event === 'fallback') h.onFallback?.(d.from, d.reason);
        else if (event === 'error') { finished = true; h.onError(d.message); }
        else if (event === 'done') {
          finished = true;
          h.onDone({ provider: d.provider, model: d.model, ms: d.ms, blocked: d.blocked, action: ACTIONS.includes(d.action) ? d.action : 'none' });
        }
      }
    }
  } catch (e) {
    if (!signal.aborted) h.onError(`The AI connection dropped (${(e as Error).message}).`);
    return;
  }
  if (!finished && !signal.aborted) h.onError('The AI reply ended unexpectedly.');
}
