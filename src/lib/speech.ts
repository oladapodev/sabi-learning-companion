/**
 * Voice output providers. Every provider reports progress (0..1) so illustrations
 * can follow the narration, and every speak() can be cancelled.
 */
export type VoiceMode = 'azure' | 'eleven-female' | 'eleven-male' | 'browser' | 'captions' | `azure:${string}` | `yarn:${string}` | `eleven-${string}` | 'primary-female' | 'primary-male';

export interface SpeakHandle {
  /** Resolves when speech ends naturally (true) or was cancelled/failed (false). */
  done: Promise<boolean>;
  cancel(): void;
}
export interface SpeakOptions {
  rate: number; // 1 = normal, 0.75 = slower
  onProgress?: (p: number) => void;
  onStart?: (latencyMs: number) => void;
  onError?: (msg: string) => void;
}
export interface Speaker {
  mode: VoiceMode;
  label: string;
  speak(text: string, opts: SpeakOptions): SpeakHandle;
}

/* ---------------- Captions only (silent, timed by reading speed) ---------------- */
export function captionsSpeaker(): Speaker {
  return {
    mode: 'captions', label: 'Captions only (no audio)',
    speak(text, { rate, onProgress, onStart }) {
      const total = Math.max(1500, (text.split(/\s+/).length / 2.6) * 1000 / rate);
      const t0 = performance.now();
      let raf = 0; let cancelled = false; let resolve!: (b: boolean) => void;
      const done = new Promise<boolean>((r) => (resolve = r));
      onStart?.(0);
      const tick = () => {
        if (cancelled) return;
        const p = Math.min(1, (performance.now() - t0) / total);
        onProgress?.(p);
        if (p >= 1) resolve(true); else raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return { done, cancel() { cancelled = true; cancelAnimationFrame(raf); resolve(false); } };
    },
  };
}

/* ---------------- Browser speechSynthesis ---------------- */
export function pickBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === 'en-NG') ?? voices.find((v) => /en[-_]GB/i.test(v.lang))
    ?? voices.find((v) => v.lang.startsWith('en')) ?? voices[0] ?? null;
}

export function browserSpeaker(): Speaker | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const v = pickBrowserVoice();
  const nigerian = v?.lang === 'en-NG';
  return {
    mode: 'browser',
    label: v ? `Browser voice: ${v.name}${nigerian ? ' (en-NG)' : ' (generic, not Nigerian)'}` : 'Browser voice (generic)',
    speak(text, { rate, onProgress, onStart, onError }) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickBrowserVoice();
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = rate;
      let resolve!: (b: boolean) => void; let settled = false; let cancelled = false;
      const done = new Promise<boolean>((r) => (resolve = r));
      const settle = (b: boolean) => { if (!settled) { settled = true; resolve(b); } };
      const t0 = performance.now();
      // Fallback progress if boundary events are not delivered by this engine.
      const est = Math.max(1500, (text.split(/\s+/).length / 2.6) * 1000 / rate);
      let started = 0; let gotBoundary = false; let raf = 0;
      const tick = () => {
        if (settled) return;
        if (started && !gotBoundary) onProgress?.(Math.min(0.97, (performance.now() - started) / est));
        raf = requestAnimationFrame(tick);
      };
      u.onstart = () => { started = performance.now(); onStart?.(started - t0); };
      u.onboundary = (e) => { gotBoundary = true; onProgress?.(Math.min(1, e.charIndex / text.length)); };
      u.onend = () => { cancelAnimationFrame(raf); if (!cancelled) onProgress?.(1); settle(!cancelled); };
      u.onerror = (e) => {
        cancelAnimationFrame(raf);
        if (!cancelled && e.error !== 'interrupted' && e.error !== 'canceled') onError?.(`Browser voice error: ${e.error}`);
        settle(false);
      };
      speechSynthesis.speak(u);
      raf = requestAnimationFrame(tick);
      // Some Linux browsers have no speech engine: onstart never fires.
      const watchdog = setTimeout(() => { if (!started && !settled) { onError?.('Browser voice did not start (no speech engine?). Showing captions instead.'); speechSynthesis.cancel(); settle(false); } }, 4000);
      done.finally(() => clearTimeout(watchdog));
      return { done, cancel() { cancelled = true; cancelAnimationFrame(raf); speechSynthesis.cancel(); settle(false); } };
    },
  };
}

/* ---------------- Azure Neural TTS via our server (key never reaches the browser) ---------------- */
export function azureSpeaker(voiceName: string, opts?: { mode?: VoiceMode; label?: string; endpoint?: string }): Speaker {
  return {
    mode: opts?.mode ?? 'azure', label: opts?.label ?? `Azure neural voice: ${voiceName} (live, Nigerian English)`,
    speak(text, { rate, onProgress, onStart, onError }) {
      const ctrl = new AbortController();
      const audio = new Audio();
      let resolve!: (b: boolean) => void; let settled = false; let url = '';
      const done = new Promise<boolean>((r) => (resolve = r));
      const settle = (b: boolean) => { if (!settled) { settled = true; resolve(b); if (url) URL.revokeObjectURL(url); } };
      const t0 = performance.now();
      // Stream: the <audio> element plays while the server is still receiving audio from Azure.
      audio.preload = 'auto';
      audio.src = `${opts?.endpoint ?? '/api/tts-stream?'}rate=${encodeURIComponent(rate)}&text=${encodeURIComponent(text)}`;
      audio.ontimeupdate = () => audio.duration && Number.isFinite(audio.duration) ? onProgress?.(audio.currentTime / audio.duration) : onProgress?.(Math.min(0.95, audio.currentTime / Math.max(1.5, text.split(/\s+/).length / 2.6 / rate)));
      audio.onplaying = () => onStart?.(performance.now() - t0);
      audio.onended = () => { onProgress?.(1); settle(true); };
      audio.onerror = () => { if (!ctrl.signal.aborted) onError?.('Azure voice failed (server or network). Showing captions instead.'); settle(false); };
      audio.play().catch((e) => { if (!ctrl.signal.aborted) onError?.(e instanceof Error && e.name === 'NotAllowedError' ? 'The browser blocked audio. Press Repeat to play.' : e instanceof Error && e.name === 'NotSupportedError' ? 'That voice could not load (voice service or account problem).' : String(e)); settle(false); });
      return { done, cancel() { ctrl.abort(); audio.pause(); audio.removeAttribute('src'); audio.load(); /* load() drops the network stream so the server stops paying for audio */ settle(false); } };
    },
  };
}

/* ---------------- Push-to-talk voice commands (browser speech recognition) ---------------- */
export type Command = 'repeat' | 'slower' | 'show' | 'try' | 'stop' | 'next' | { answer: string };

/** Map a transcript to a safe, fixed set of lesson actions. Numbers are passed as answers for deterministic checking. */
export function interpretTranscript(t: string): Command | null {
  const s = t.toLowerCase().trim();
  if (!s) return null;
  if (/\b(repeat|again|say am again)\b/.test(s)) return 'repeat';
  if (/\b(slow|slower|small small)\b/.test(s)) return 'slower';
  if (/\b(show me|show)\b/.test(s)) return 'show';
  if (/\b(stop|wait|hold on|pause)\b/.test(s)) return 'stop';
  if (/\b(let me try|my turn)\b/.test(s)) return 'try';
  if (/\b(next|continue|go on|okay|ok)\b/.test(s)) return 'next';
  const digits = s.replace(/naira|₦/g, '').match(/[\d][\d,\s.]*/);
  if (digits) return { answer: digits[0].trim() };
  return { answer: t.trim() };
}

type SR = { start(): void; stop(): void; abort(): void; lang: string; interimResults: boolean; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
export function recognitionAvailable(): boolean {
  return typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}
export function startRecognition(onText: (t: string, final: boolean) => void, onErr: (m: string) => void, onEnd: () => void): () => void {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const r: SR = new Ctor();
  r.lang = 'en-NG'; r.interimResults = true;
  r.onresult = (e: any) => { const res = e.results[e.results.length - 1]; onText(res[0].transcript, res.isFinal); };
  r.onerror = (e: any) => onErr(e.error === 'not-allowed' ? 'Microphone permission was denied.' : `Speech recognition error: ${e.error}`);
  r.onend = onEnd;
  try { r.start(); } catch (e) { onErr(String(e)); }
  return () => r.stop();
}

/** ElevenLabs upbeat voices via our server. These are American-accented, labelled honestly. */
export function elevenSpeaker(voice: 'female' | 'male', name: string, accent: string): Speaker {
  return azureSpeaker(name, { mode: voice === 'female' ? 'eleven-female' : 'eleven-male', label: `ElevenLabs ${name} (live, ${accent}, not Nigerian)`, endpoint: `/api/tts-eleven?voice=${voice}&` });
}

/** YarnGPT voice via the server (key stays server-side). Cached lines play instantly; quota/rate errors are explained. */
export function yarnSpeaker(id: string, name: string, lang: string, langLabel: string): Speaker {
  const base = azureSpeaker(name, { mode: `yarn:${id}`, label: `YarnGPT ${name} (${langLabel})`, endpoint: `/api/tts-yarn?voice=${encodeURIComponent(id)}&lang=${encodeURIComponent(lang)}&` });
  return {
    ...base,
    speak(text, opts) {
      return base.speak(text, {
        ...opts,
        // <audio> cannot read error bodies, so ask the server what went wrong (e.g. out of credits).
        onError: (m) => { fetch('/api/yarn-health').then((r) => r.json()).then((h) => opts.onError?.(h?.problem?.message ?? m)).catch(() => opts.onError?.(m)); },
      });
    },
  };
}

/** Realtime Nigerian ElevenLabs voice configured by the operator (paid plan). English only for now. */
export function elevenNgSpeaker(key: string, name: string): Speaker {
  return azureSpeaker(name, { mode: `eleven-${key}`, label: `ElevenLabs ${name} (realtime, Nigerian English)`, endpoint: `/api/tts-eleven?voice=${encodeURIComponent(key)}&lang=en-NG&` });
}

export interface TtsInfo { provider: 'elevenlabs' | 'azure' | 'none'; voice?: string; firstByteMs?: number; fallbackReason?: string }
/** PRIMARY voice: ElevenLabs English via /api/tts, streamed (playback starts on the first MP3 chunk).
 *  The server falls back to Azure en-NG inside the same response; onInfo reports which provider actually spoke. */
export function primarySpeaker(gender: 'female' | 'male', label: string, onInfo?: (i: TtsInfo) => void): Speaker {
  return {
    mode: gender === 'female' ? 'primary-female' : 'primary-male', label,
    speak(text, opts) {
      const rid = Math.random().toString(36).slice(2, 12);
      const base = azureSpeaker(label, { mode: this.mode, label, endpoint: `/api/tts?voice=${gender}&rid=${rid}&` });
      const info = () => fetch(`/api/tts-info?rid=${rid}`).then((r) => r.json()).then((i) => i && onInfo?.(i)).catch(() => {});
      return base.speak(text, { ...opts, onStart: (ms) => { opts.onStart?.(ms); info(); }, onError: (m) => { fetch(`/api/tts-info?rid=${rid}`).then((r) => r.json()).then((i) => opts.onError?.(i?.fallbackReason ? `${i.fallbackReason}, and the Azure fallback failed.` : m)).catch(() => opts.onError?.(m)); } });
    },
  };
}
