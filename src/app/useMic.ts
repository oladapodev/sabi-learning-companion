import { useCallback, useEffect, useRef, useState } from 'react';
import { recognitionAvailable, startRecognition } from '../lib/speech';

/** Push-to-talk with a live level meter. Recognition is the browser's (English, en-NG). */
export function useMic(h: { onStart: () => void; onText: (t: string, final: boolean) => void; onEnd: () => void; onError: (m: string) => void }) {
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState(0);
  const stopRec = useRef<(() => void) | null>(null);
  const media = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);
  const hRef = useRef(h); hRef.current = h;
  const available = recognitionAvailable();

  const stopMeter = () => {
    const m = media.current; media.current = null;
    if (!m) return;
    cancelAnimationFrame(m.raf); m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close().catch(() => {});
    setLevel(0);
  };
  const startMeter = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const an = ctx.createAnalyser(); an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        if (media.current) media.current.raf = requestAnimationFrame(tick);
      };
      media.current = { stream, ctx, raf: requestAnimationFrame(tick) };
    } catch { /* meter is optional */ }
  };

  const stop = useCallback(() => { stopRec.current?.(); stopRec.current = null; stopMeter(); setListening(false); }, []);
  const start = useCallback((mode: 'talk' | 'dictate' = 'talk', onDictate?: (t: string, final: boolean) => void) => {
    if (!available) { hRef.current.onError('Speaking to Sabi needs Chrome or Edge. You can type instead.'); return; }
    if (stopRec.current) { stop(); return; }
    if (mode === 'talk') hRef.current.onStart();
    setListening(true);
    void startMeter();
    stopRec.current = startRecognition(
      (t, final) => (mode === 'dictate' ? onDictate?.(t, final) : hRef.current.onText(t, final)),
      (m) => hRef.current.onError(m.replace('Speech recognition error: ', 'Could not hear you: ')),
      () => { stopRec.current = null; stopMeter(); setListening(false); hRef.current.onEnd(); },
    );
  }, [available, stop]);
  useEffect(() => () => stop(), [stop]);
  return { listening, level, start, stop, available };
}
export type Mic = ReturnType<typeof useMic>;
