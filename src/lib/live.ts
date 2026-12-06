/** Talk with Sabi (an experiment): the browser side of a live voice conversation.
 *
 * The server gives a short-lived token (POST /api/live/token). With it the browser opens a socket straight to the
 * Gemini Live API: the microphone goes up as 16 kHz PCM, Sabi's voice comes down as 24 kHz PCM, and "board" tool
 * calls say what to draw. Nothing here knows about React. */

export type LiveState = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended';
export type LiveEnd = 'user' | 'time' | 'closed' | 'error';
export interface LiveStart { topic: string; level?: string; look?: string; model?: string; learner?: unknown }
export interface LiveHandlers {
  onState(state: LiveState): void;
  /** Sabi's words so far in this turn (from the transcript of its voice). `done`: the turn is over. */
  onSabi(text: string, done: boolean): void;
  /** What Sabi heard the learner say so far. */
  onLearner(text: string, done: boolean): void;
  /** A board call. Return the ids that were placed; an empty list tells Sabi nothing was drawn. */
  onBoard(args: unknown): string[];
  onMic?(level: number): void;
  onEnd(reason: LiveEnd, detail?: string): void;
}
/** Refused before the talk started. `status` 402: no classes left (body has `credits`). */
export class LiveRefused extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

const CAPTURE = `class SabiCapture extends AudioWorkletProcessor {
  constructor() { super(); this.out = []; this.pos = 0; this.step = sampleRate / 16000; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
    for (; this.pos < ch.length; this.pos += this.step) { const i = Math.floor(this.pos), f = this.pos - i; const a = ch[i], b = ch[Math.min(i + 1, ch.length - 1)]; this.out.push(a + (b - a) * f); }
    this.pos -= ch.length;
    if (this.out.length >= 1600) {
      const pcm = new Int16Array(this.out.length); let peak = 0;
      for (let i = 0; i < pcm.length; i++) { const v = Math.max(-1, Math.min(1, this.out[i])); pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff; const m = v < 0 ? -v : v; if (m > peak) peak = m; }
      this.out = []; this.port.postMessage({ pcm: pcm.buffer, peak }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor('sabi-capture', SabiCapture);`;

/** Bytes → base64, in pieces so a long buffer does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** base64 16-bit PCM → samples between -1 and 1. */
export function pcmToFloat(b64: string): Float32Array<ArrayBuffer> {
  const raw = atob(b64); const n = raw.length >> 1; const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8); out[i] = (v >= 0x8000 ? v - 0x10000 : v) / 0x8000; }
  return out;
}
const rateOf = (mime: string) => { const m = /rate=(\d+)/.exec(mime || ''); return m ? Number(m[1]) : 24000; };

export class LiveTalk {
  private ws: WebSocket | null = null;
  private mic: MediaStream | null = null;
  private inCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private nextAt = 0;
  private state: LiveState = 'connecting';
  private over = false;
  private muted = false;
  private sabi = '';
  private learner = '';
  private turnOpen = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Things worth reporting when the talk ends. */
  readonly stats = { startedAt: 0, turns: 0, boards: 0, interrupted: 0, model: '', firstVoiceMs: 0 };
  hasMic = false;

  constructor(private h: LiveHandlers) {}

  /** Ask for the microphone, get a token, connect. Throws LiveRefused when the server says no. */
  async start(opts: LiveStart): Promise<{ model: string; maxSeconds: number }> {
    this.set('connecting');
    // The microphone first: if the answer is no, no class has been spent yet. The talk still works with typing.
    try { this.mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); this.hasMic = true; }
    catch { this.mic = null; this.hasMic = false; }
    if (this.over) { this.release(); throw new LiveRefused(0, 'Stopped.'); }
    // Sabi's voice needs a running audio context, and browsers only start one after a tap: start() is called from one.
    this.outCtx = new AudioContext();
    void this.outCtx.resume();

    let res: Response;
    try { res = await fetch('/api/live/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts) }); }
    catch { this.release(); throw new LiveRefused(0, 'Sabi cannot reach the internet. Check your connection and try again.'); }
    const body = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok || typeof body.token !== 'string') { this.release(); throw new LiveRefused(res.status, typeof body.error === 'string' ? body.error : 'Sabi could not start the talk. Please try again.', body); }
    if (this.over) { this.release(); throw new LiveRefused(0, 'Stopped.'); }
    const model = String(body.model), maxSeconds = Number(body.maxSeconds) || 600;
    this.stats.model = model;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${String(body.url)}?access_token=${encodeURIComponent(String(body.token))}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let ready = false;
      const fail = setTimeout(() => { if (!ready) { reject(new LiveRefused(0, 'Sabi did not answer. Please try again.')); this.finish('error', 'setup timeout'); } }, 15000);
      ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${model}` } }));
      ws.onmessage = (e) => {
        let m: any;
        try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer)); } catch { return; }
        if (m.setupComplete && !ready) {
          ready = true; clearTimeout(fail);
          this.stats.startedAt = performance.now();
          this.timer = setTimeout(() => this.finish('time'), maxSeconds * 1000);
          void this.listen();
          // Sabi speaks first: the first turn is the topic, or a plain hello.
          this.say(opts.topic ? `Teach me: ${opts.topic}` : 'Hello.', false);
          resolve();
          return;
        }
        this.receive(m);
      };
      ws.onerror = () => { /* onclose follows with the reason */ };
      ws.onclose = (e) => {
        clearTimeout(fail);
        if (!ready) reject(new LiveRefused(0, 'Sabi could not start the talk. Please try again.'));
        this.finish(e.code === 1000 ? 'closed' : 'error', `${e.code} ${String(e.reason).slice(0, 120)}`);
      };
    });
    return { model, maxSeconds };
  }

  /** Send typed words. The learner's line is shown at once. */
  say(text: string, show = true) {
    const t = text.trim();
    if (!t || !this.open()) return;
    this.cutIn();
    if (show) { this.h.onLearner(t, true); this.learner = ''; }
    this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true } });
    this.set('thinking');
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    for (const t of this.mic?.getAudioTracks() ?? []) t.enabled = !muted;
    if (muted && this.open()) this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  /** End the talk from the page. */
  stop() { this.finish('user'); }

  // ---------- inside ----------
  private open() { return !!this.ws && this.ws.readyState === WebSocket.OPEN && !this.over; }
  private send(o: unknown) { try { this.ws?.send(JSON.stringify(o)); } catch { /* the close handler reports it */ } }
  private set(s: LiveState) { if (this.state !== s && !(this.over && s !== 'ended')) { this.state = s; this.h.onState(s); } }

  private async listen() {
    if (!this.mic) return;
    try {
      // 16 kHz is what the API wants; where the browser cannot open the microphone at that rate, the worklet resamples.
      let ctx: AudioContext;
      let src: MediaStreamAudioSourceNode;
      try { ctx = new AudioContext({ sampleRate: 16000 }); src = ctx.createMediaStreamSource(this.mic); }
      catch { ctx = new AudioContext(); src = ctx.createMediaStreamSource(this.mic); }
      this.inCtx = ctx;
      const url = URL.createObjectURL(new Blob([CAPTURE], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'sabi-capture');
      node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; peak: number }>) => {
        this.h.onMic?.(this.muted ? 0 : e.data.peak);
        if (this.muted || !this.open()) return;
        this.send({ realtimeInput: { audio: { data: toBase64(new Uint8Array(e.data.pcm)), mimeType: 'audio/pcm;rate=16000' } } });
      };
      const quiet = ctx.createGain(); quiet.gain.value = 0;      // the graph must reach the output to run; nothing is played
      src.connect(node); node.connect(quiet); quiet.connect(ctx.destination);
      void ctx.resume();
    } catch { this.hasMic = false; }
  }

  private receive(m: any) {
    if (m.toolCall?.functionCalls) {
      const out = [];
      for (const c of m.toolCall.functionCalls) {
        let placed: string[] = [];
        if (c.name === 'board') { try { placed = this.h.onBoard(c.args); } catch { placed = []; } if (placed.length) this.stats.boards++; }
        out.push({ id: c.id, name: c.name, response: placed.length ? { ok: true, placed } : { ok: false, error: 'Nothing was placed. Use a new id, one of the kinds, and at most 5 things in a scene. A new heading starts a new scene.' } });
      }
      this.send({ toolResponse: { functionResponses: out } });
    }
    if (m.goAway) { this.finish('time'); return; }
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) { this.stats.interrupted++; this.cutIn(); }
    if (sc.inputTranscription?.text) { this.learner += sc.inputTranscription.text; this.h.onLearner(this.learner.trim(), false); if (!this.playing.size) this.set('thinking'); }
    if (sc.outputTranscription?.text) {
      if (!this.turnOpen) { this.turnOpen = true; this.sabi = ''; if (this.learner) { this.h.onLearner(this.learner.trim(), true); this.learner = ''; } }
      this.sabi += sc.outputTranscription.text; this.h.onSabi(this.sabi.trim(), false);
    }
    for (const p of sc.modelTurn?.parts ?? []) if (p.inlineData?.data) this.play(p.inlineData.data, p.inlineData.mimeType);
    if (sc.turnComplete) {
      this.stats.turns++;
      if (this.turnOpen) { this.turnOpen = false; this.h.onSabi(this.sabi.trim(), true); }
      if (!this.playing.size) this.set('listening');
    }
  }

  private play(b64: string, mime: string) {
    const ctx = this.outCtx; if (!ctx || this.over) return;
    const data = pcmToFloat(b64); if (!data.length) return;
    if (!this.stats.firstVoiceMs && this.stats.startedAt) this.stats.firstVoiceMs = Math.round(performance.now() - this.stats.startedAt);
    const buf = ctx.createBuffer(1, data.length, rateOf(mime));
    buf.copyToChannel(data, 0);
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.03, this.nextAt);
    this.nextAt = at + buf.duration;
    this.playing.add(src);
    src.onended = () => { this.playing.delete(src); if (!this.playing.size && !this.turnOpen) this.set('listening'); };
    src.start(at);
    this.set('speaking');
  }

  /** The learner cut in (or typed): stop Sabi's voice at once. */
  private cutIn() {
    for (const s of this.playing) { s.onended = null; try { s.stop(); } catch { /* already stopped */ } }
    this.playing.clear(); this.nextAt = 0;
    if (this.turnOpen) { this.turnOpen = false; this.h.onSabi(this.sabi.trim(), true); }
  }

  private release() {
    for (const t of this.mic?.getTracks() ?? []) t.stop();
    this.mic = null;
    void this.inCtx?.close().catch(() => {}); this.inCtx = null;
    void this.outCtx?.close().catch(() => {}); this.outCtx = null;
  }

  private finish(reason: LiveEnd, detail?: string) {
    if (this.over) return;
    this.over = true;
    if (this.timer) clearTimeout(this.timer);
    this.cutIn();
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(1000); } catch { /* closed */ } }
    this.release();
    this.state = 'ended'; this.h.onState('ended');
    this.h.onEnd(reason, detail);
  }
}
