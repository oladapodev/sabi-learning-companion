import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BoardScene } from '../board/BoardScene';
import { SalesBookStatic } from '../board/SalesBook';
import { stateAt, type Session } from './recorder';
import { withWebmDuration } from './webm';
import brands from '../../shared/brands.json';
import { MOTION_ASSETS, safeMediaUrl } from '../../shared/assets.mjs';
import interFont from '@fontsource/inter/files/inter-latin-400-normal.woff2?url';
import kalamFont from '@fontsource/kalam/files/kalam-latin-400-normal.woff2?url';

async function embeddedFonts() {
  const data = async (url: string) => { const blob = await (await fetch(url)).blob(); return await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); }); };
  const [inter, kalam] = await Promise.all([data(interFont), data(kalamFont)]);
  return `@font-face{font-family:Inter;src:url(${inter})}@font-face{font-family:Kalam;src:url(${kalam})}`;
}

/** Light-theme design tokens for the exported picture (the page's CSS is not inside the SVG image). */
const EXPORT_TOKENS = '--board:#FFFFFF;--board-ink:#09090B;--bg:#FFFFFF;--field:#2B6BF3;--cb-line:rgba(9,9,11,.34);--cb-gray:#8A8A93;--s1:#FFFFFF;--s2:#F4F4F5;--s3:#E9E9EC;--text:#09090B;--text-2:#52525B;--text-3:#8A8A93;--hair:rgba(9,9,11,.08);--hair-2:rgba(9,9,11,.14);--inverse:#09090B;--on-inverse:#FFFFFF;--c-blue:#2B6BF3;--c-green:#0FA958;--c-yellow:#E5A100;--c-red:#E5392B;--c-violet:#7453F0;--c-pink:#E0408F;--c-cyan:#0B9FC0;--c-orange:#E86A12;--font-display:Inter,sans-serif;--font-text:Inter,sans-serif;--cb-tint-blue:#E6EEFE;--cb-tint-green:#E2F6EC;--cb-tint-yellow:#FCF1D6';

/** Real-time, cancellable WebM export. Missing cached speech is reported, never silently invented. */
export async function exportVideo(session: Session, signal: AbortSignal, onProgress: (n: number) => void): Promise<Blob> {
  if (!HTMLCanvasElement.prototype.captureStream || typeof MediaRecorder === 'undefined') throw new Error('Video export needs Chrome or Edge.');
  const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  const audio = new AudioContext();
  await audio.resume();
  const destination = audio.createMediaStreamDestination();
  // A silent source keeps an audio track in captions-only recordings too.
  const silent = audio.createOscillator(), gain = audio.createGain(); gain.gain.value = 0;
  silent.connect(gain).connect(destination); silent.start();
  const sources: AudioBufferSourceNode[] = [];
  let recorder: MediaRecorder | undefined;
  let stream: MediaStream | undefined;
  try {
    const clips = new Map<string, AudioBuffer>();
    for (const e of session.events.filter(e => e.kind === 'audio')) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (clips.has(e.payload.rid)) continue;
      const r = await fetch(`/api/audio/${encodeURIComponent(e.payload.rid)}`, { signal });
      if (!r.ok) throw new Error('A saved voice clip is missing. Replay audio needs the original Sabi server cache.');
      clips.set(e.payload.rid, await audio.decodeAudioData(await r.arrayBuffer()));
    }
    const fonts = await embeddedFonts();
    const imageUrls = new Set<string>(), optionalUrls = new Set<string>();
    const embeddedImages = new Map<string,string>();
    for (const e of session.events) {
      const object = e.kind === 'obj.add' ? e.payload : e.kind === 'obj.patch' ? e.payload.patch : null;
      if (object?.brand) { const brand = brands.find(b => b.id === object.brand); if (brand) imageUrls.add(brand.src); }
      if (object?.motion && MOTION_ASSETS[object.motion]) imageUrls.add(MOTION_ASSETS[object.motion].poster);
      // class board pictures: curated motion uses its still poster, real pictures come from the allowed host only
      const picture = object?.block?.type === 'node' ? object.block.picture : null;
      if (picture?.curated && picture.poster) imageUrls.add(picture.poster);
      else if (picture && safeMediaUrl(picture.url)) optionalUrls.add(picture.url);
    }
    await Promise.all([...optionalUrls].map(async url => {
      try { const r = await fetch(url, { signal }); if (!r.ok) return; const blob = await r.blob(); embeddedImages.set(url, await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); })); }
      catch { /* a missing picture leaves its frame empty; the export still finishes */ }
    }));
    await Promise.all([...imageUrls].map(async url => {
      const response = await fetch(url, {signal});
      if (!response.ok) throw new Error('A lesson illustration is missing. Reload Sabi and retry the export.');
      const blob = await response.blob();
      const data = await new Promise<string>((resolve,reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); });
      embeddedImages.set(url,data);
    }));
    stream = canvas.captureStream(20);
    destination.stream.getAudioTracks().forEach(track => stream!.addTrack(track));
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error('This browser cannot record WebM. Try Chrome or Edge.');
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2500000 });
    const chunks: BlobPart[] = [];
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder!.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder!.onerror = () => reject(new Error('Video recording failed.'));
    });
    recorder.start(250);
    const start = performance.now(), audioStart = audio.currentTime + 0.08;
    for (const e of session.events.filter(e => e.kind === 'audio')) {
      const buffer = clips.get(e.payload.rid); if (!buffer) continue;
      const node = audio.createBufferSource(); node.buffer = buffer; node.connect(destination);
      const end = session.events.find(x => x.kind === 'audio.end' && x.payload.rid === e.payload.rid && x.t >= e.t);
      node.start(audioStart + e.t / 1000, 0, Math.min(buffer.duration, ((end?.t ?? session.duration) - e.t) / 1000)); sources.push(node);
    }
    const duration = Math.max(500, session.duration);
    do {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const t = Math.min(duration, performance.now() - start), st = stateAt(session.events, t);
      const cam = st.camera ?? { x: 0, y: 0, zoom: 0.75 };
      let scene = renderToStaticMarkup(createElement(BoardScene, { objects: st.objects, mode: 'static', t, renderTableStatic: o => createElement(SalesBookStatic, { o }) }));
      for (const [url,data] of embeddedImages) scene = scene.replaceAll(`href="${url}"`, `href="${data}"`);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><style>${fonts}:root{--ink:#1E2125;--muted:#6B6F76;--line:#E8E4DC;--primary:#0F7B4F;--on-primary:white;--paper:#FBFAF7;${EXPORT_TOKENS}}.cb-frame-shadow{fill:rgba(9,9,11,.06)}.cb-gloss{display:none}.hand{font-family:Kalam,cursive}.quiz-opt rect{fill:#fff;stroke:#E8E4DC}.quiz-dot{fill:#E3F2EA}</style><defs><pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#E4DFD5"/></pattern></defs><rect width="1280" height="720" fill="#FBFAF7"/><rect width="1280" height="720" fill="url(#dots)"/><g transform="scale(${cam.zoom}) translate(${-cam.x} ${-cam.y})">${scene}${st.cursor?.visible ? `<path transform="translate(${st.cursor.x} ${st.cursor.y})" d="M0 0v24l7-7 6 10 4-2-6-10h10z" fill="#0F7B4F"/>` : ''}</g></svg>`;
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      try { const img = new Image(); img.src = url; await img.decode(); ctx.drawImage(img, 0, 0); } finally { URL.revokeObjectURL(url); }
      if (st.caption) {
        ctx.font = '20px Inter, sans-serif';
        const words = st.caption.split(' '), lines: string[] = []; let line = '';
        for (const word of words) { if (ctx.measureText(`${line} ${word}`).width > 1080) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word; } if (line) lines.push(line);
        const h = lines.length * 28 + 24; ctx.fillStyle = '#1E2125'; ctx.fillRect(70, 700 - h, 1140, h); ctx.fillStyle = 'white'; ctx.textAlign = 'center'; lines.forEach((l, i) => ctx.fillText(l, 640, 700 - h + 30 + i * 28));
      }
      onProgress(t / duration);
      if (t >= duration) break;
      await new Promise(r => setTimeout(r, 50));
    } while (true);
    recorder.stop(); const blob = await finished;
    const final = withWebmDuration(new Uint8Array(await blob.arrayBuffer()), performance.now() - start);
    return new Blob([final as Uint8Array<ArrayBuffer>], { type: mimeType });
  } finally {
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    sources.forEach(s => { try { s.stop(); } catch { /* already ended */ } }); silent.stop(); await audio.close();
  }
}

export function downloadVideo(blob: Blob, id: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `sabi-${id}.webm`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
