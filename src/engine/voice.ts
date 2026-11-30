/** Sentence-level voice for beats. Plays the server's streamed MP3 as it arrives, prefetches the next
 *  sentence, and stops instantly on barge-in. Each clip gets a request id so replays can reuse the audio. */

export type VoiceProvider = 'primary' | 'azure' | 'captions';
export interface VoiceConfig { provider: VoiceProvider; gender: 'female' | 'male'; rate: number }
export interface Clip {
  rid: string;
  /** Resolves true when the clip played to the end, false if cancelled or failed. */
  done: Promise<boolean>;
  cancel(): void;
}
export interface ClipEvents {
  onStart?: (latencyMs: number) => void;
  onError?: (message: string) => void;
  onInfo?: (info: { provider: string; voice?: string; fallbackReason?: string; firstByteMs?: number }) => void;
}

const newRid = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);

/** Reading time used when there is no audio (captions only). */
export const readingMs = (text: string, rate = 1) => Math.max(1400, (text.split(/\s+/).length / 2.6) * 1000 / rate);

interface Prepared { audio: HTMLAudioElement; rid: string; url: string; t0: number }

export class Voice {
  private cache = new Map<string, Prepared>();
  private current: { audio?: HTMLAudioElement; timer?: number; settle?: (b: boolean) => void } | null = null;
  constructor(public cfg: VoiceConfig) {}

  private url(text: string, rid: string) {
    // /api/tts uses ElevenLabs when configured and falls back to Azure en-NG; either way the clip is kept by rid for replay.
    const q = new URLSearchParams({ text, rate: String(this.cfg.rate), voice: this.cfg.gender, rid });
    return `/api/tts?${q}`;
  }
  private key(text: string) { return `${this.cfg.provider}|${this.cfg.gender}|${this.cfg.rate}|${text}`; }

  /** Start downloading a sentence before it is needed (the next beat). */
  prefetch(text: string) {
    if (this.cfg.provider === 'captions' || !text.trim() || this.cache.has(this.key(text))) return;
    const rid = newRid();
    const audio = new Audio();
    audio.preload = 'auto';
    const url = this.url(text, rid);
    audio.src = url;
    audio.load();
    this.cache.set(this.key(text), { audio, rid, url, t0: performance.now() });
    if (this.cache.size > 6) { const [k, v] = this.cache.entries().next().value!; this.drop(v); this.cache.delete(k); }
  }
  private drop(p: Prepared) { p.audio.pause(); p.audio.removeAttribute('src'); p.audio.load(); }

  speak(text: string, ev: ClipEvents = {}): Clip {
    this.stop();
    const t0 = performance.now();
    if (this.cfg.provider === 'captions' || !text.trim()) {
      let settle!: (b: boolean) => void;
      const done = new Promise<boolean>((r) => (settle = r));
      const timer = window.setTimeout(() => { this.current = null; settle(true); }, readingMs(text, this.cfg.rate));
      this.current = { timer, settle };
      return { rid: '', done, cancel: () => this.stop() };
    }
    const k = this.key(text);
    const pre = this.cache.get(k);
    this.cache.delete(k);
    const rid = pre?.rid ?? newRid();
    const audio = pre?.audio ?? new Audio();
    if (!pre) { audio.preload = 'auto'; audio.src = this.url(text, rid); }
    let settle!: (b: boolean) => void; let settled = false;
    const done = new Promise<boolean>((r) => (settle = (b) => { if (!settled) { settled = true; r(b); } }));
    this.current = { audio, settle };
    audio.playbackRate = 1;
    let began = false;
    audio.onplaying = () => {
      if (began) return;
      began = true;
      ev.onStart?.(performance.now() - t0);
      fetch(`/api/tts-info?rid=${rid}`).then((r) => r.json()).then((i) => i && ev.onInfo?.(i)).catch(() => {});
    };
    audio.onended = () => { if (this.current?.audio === audio) this.current = null; settle(true); };
    audio.onerror = () => {
      if (settled) return;
      fetch(`/api/tts-info?rid=${rid}`).then((r) => r.json()).catch(() => null).then((i) => ev.onError?.(i?.fallbackReason ? `${i.fallbackReason}, and the backup voice failed too.` : 'The voice could not play.'));
      settle(false);
    };
    audio.play().catch((e: Error) => { if (!settled) { ev.onError?.(e.name === 'NotAllowedError' ? 'Your browser blocked sound. Press Talk or Repeat to allow it.' : 'The voice could not play.'); settle(false); } });
    return { rid, done, cancel: () => this.stop() };
  }

  /** Barge-in: silence within one frame and drop the network stream. */
  stop() {
    const c = this.current; this.current = null;
    if (!c) return;
    if (c.timer) clearTimeout(c.timer);
    if (c.audio) { c.audio.pause(); c.audio.removeAttribute('src'); c.audio.load(); }
    c.settle?.(false);
    (window as any).__sabiLastStop = performance.now();
  }
  /** Drop prefetched clips (after barge-in or a voice change). */
  flush() { for (const p of this.cache.values()) this.drop(p); this.cache.clear(); }
  get speaking() { return !!this.current?.audio && !this.current.audio.paused; }
}
