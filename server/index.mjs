// Sabi local API server. Holds provider keys server-side; the browser never sees them.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSentence, parseAction, takeSentences, systemPrompt, BLOCKED_REPLACEMENT } from '../shared/guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(path.join(root, '.env'));
const PORT = Number(process.env.PORT || 8787);
const SERVE_DIST = process.argv.includes('--serve-dist');
const KEY = process.env.AZURE_SPEECH_KEY || '';
const REGION = process.env.AZURE_SPEECH_REGION || '';
const VOICE = /^[a-zA-Z]{2}-[A-Z]{2}-[A-Za-z]+Neural$/.test(process.env.AZURE_SPEECH_VOICE || '') ? process.env.AZURE_SPEECH_VOICE : 'en-NG-EzinneNeural';

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PROVIDERS = [
  process.env.GROQ_API_KEY && { name: 'Groq', model: 'openai/gpt-oss-120b', url: 'https://api.groq.com/openai/v1/chat/completions', key: process.env.GROQ_API_KEY, extra: { reasoning_effort: 'low', max_tokens: 600 } },
  process.env.DEEPSEEK_API_KEY && { name: 'DeepSeek', model: 'deepseek-flash', url: 'https://api.deepseek.com/chat/completions', key: process.env.DEEPSEEK_API_KEY, extra: { thinking: { type: 'disabled' }, max_tokens: 400 } },
].filter(Boolean);

/** Stream one provider; calls onText for each content delta. Throws on HTTP/network failure. */
async function streamProvider(p, messages, signal, onText) {
  const r = await fetch(p.url, {
    method: 'POST', signal,
    headers: { authorization: `Bearer ${p.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: p.model, messages, stream: true, temperature: 0.4, ...p.extra }),
  });
  if (!r.ok) throw new Error(`${p.name} HTTP ${r.status}`);
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try { const t = JSON.parse(data).choices?.[0]?.delta?.content; if (t) onText(t); } catch { /* ignore keep-alives */ }
    }
  }
}

// Optional ElevenLabs voices. Both are AMERICAN-accented (Nigerian library voices need a paid plan); labelled as such.
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY || '';
const ELEVEN_VOICES = {
  female: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', accent: 'American English' },
  male: { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', accent: 'American English' },
};

const esc = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

async function readJson(req, limit = 8192) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > limit) throw new Error('too large'); }
  return JSON.parse(body || '{}');
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  try {
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); // no secrets here; lets the desktop helper check voice status
      return res.end(JSON.stringify({ azure: Boolean(KEY && REGION), voice: VOICE, ai: PROVIDERS.map((p) => ({ name: p.name, model: p.model })), eleven: ELEVEN_KEY ? Object.entries(ELEVEN_VOICES).map(([k, v]) => ({ key: k, name: v.name, accent: v.accent })) : [] }));
    }
    // AI tutor: streamed, sentence-validated replies as Server-Sent Events.
    if (url.pathname === '/api/tutor' && req.method === 'POST') {
      const body = await readJson(req, 16000);
      const question = String(body.question || '').slice(0, 500).trim();
      const stepId = String(body.stepId || '').slice(0, 40);
      const stepSay = String(body.stepSay || '').slice(0, 600);
      const recentLog = (Array.isArray(body.log) ? body.log : []).slice(-6).map((m) => `${m.from === 'tutor' ? 'Sabi' : 'Learner'}: ${String(m.text).slice(0, 300)}`).join('\n');
      if (!question) { res.writeHead(400); return res.end('empty question'); }
      if (!PROVIDERS.length) { res.writeHead(503); return res.end('No AI provider configured on the server.'); }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const send = (ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
      const ac = new AbortController();
      res.on('close', () => ac.abort());
      const messages = [{ role: 'system', content: systemPrompt({ stepId, stepSay, recentLog }) }, { role: 'user', content: question }];
      const t0 = Date.now();
      let emitted = 0, blocked = 0, action = null;
      const handle = (sentence) => {
        const a = parseAction(sentence);
        if (a) { action = a; return; }
        const clean = sentence.replace(/[*_#`>]/g, '').trim();
        if (!clean) return;
        if (emitted >= 4) return;
        const v = checkSentence(clean, stepId);
        if (v.ok) { if (!emitted) send('first', { ms: Date.now() - t0 }); emitted++; send('sentence', { text: clean }); }
        else {
          blocked++;
          send('blocked', { reason: v.reason });
          const rep = BLOCKED_REPLACEMENT[v.reason];
          if (rep && emitted < 4) { emitted++; send('sentence', { text: rep }); }
        }
      };
      for (const p of PROVIDERS) {
        if (ac.signal.aborted) break;
        let buf = '';
        const pc = new AbortController();
        ac.signal.addEventListener('abort', () => pc.abort());
        const timer = setTimeout(() => pc.abort(new Error('timeout')), 20000);
        try {
          send('provider', { name: p.name, model: p.model });
          await streamProvider(p, messages, pc.signal, (t) => {
            buf += t;
            const [ss, rest] = takeSentences(buf); buf = rest;
            ss.forEach(handle);
          });
          if (buf.trim()) handle(buf.trim());
          clearTimeout(timer);
          if (!emitted) { send('sentence', { text: "Sorry, I don't have a good answer for that. Try asking in another way." }); }
          send('done', { provider: p.name, model: p.model, ms: Date.now() - t0, blocked, action: action || 'none' });
          console.log(`[tutor] ${p.name} ${Date.now() - t0} ms, ${emitted} sentences, ${blocked} blocked, action ${action || 'none'}`);
          return res.end();
        } catch (e) {
          clearTimeout(timer);
          console.log(ac.signal.aborted ? `[tutor] ${p.name} stopped by learner` : `[tutor] ${p.name} failed: ${e.message}`);
          if (emitted || ac.signal.aborted) break;
          send('fallback', { from: p.name, reason: String(e.message).slice(0, 120) });
        }
      }
      if (!res.writableEnded) { send('error', { message: emitted ? 'The AI stopped early.' : 'No AI provider answered.' }); res.end(); }
      return;
    }
    // ElevenLabs streaming TTS (optional, upbeat American voices).
    if (url.pathname === '/api/tts-eleven' && req.method === 'GET') {
      const v = ELEVEN_VOICES[url.searchParams.get('voice')];
      if (!ELEVEN_KEY || !v) { res.writeHead(503); return res.end('ElevenLabs is not configured.'); }
      const text = url.searchParams.get('text') || '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const speed = Math.min(1.2, Math.max(0.7, 1.02 * (Number(url.searchParams.get('rate')) || 1)));
      const t0 = Date.now();
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${v.id}/stream?output_format=mp3_44100_128`, {
        method: 'POST', signal: ac.signal,
        headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.38, similarity_boost: 0.75, style: 0.4, speed } }),
      });
      if (!r.ok) { res.writeHead(502); return res.end(`ElevenLabs failed with HTTP ${r.status}`); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      let first = 0, bytes = 0;
      for await (const chunk of r.body) { if (!first) first = Date.now() - t0; bytes += chunk.length; res.write(chunk); }
      console.log(`[tts-eleven] ${v.name} ${text.length} chars, first byte ${first} ms, ${bytes} bytes in ${Date.now() - t0} ms`);
      return res.end();
    }
    // Streaming variant: the browser starts playing MP3 while Azure is still synthesising.
    if (url.pathname === '/api/tts-stream' && req.method === 'GET') {
      if (!KEY || !REGION) { res.writeHead(503); return res.end('Azure Speech is not configured on the server (.env).'); }
      const text = url.searchParams.get('text') || '';
      if (!text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const pct = Math.round((Math.min(1.5, Math.max(0.5, Number(url.searchParams.get('rate')) || 1)) - 1) * 100);
      const ssml = `<speak version="1.0" xml:lang="en-NG"><voice name="${VOICE}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${esc(text)}</prosody></voice></speak>`;
      const t0 = Date.now();
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      const r = await fetch(`https://${encodeURIComponent(REGION)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST', signal: ac.signal,
        headers: { 'Ocp-Apim-Subscription-Key': KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'sabi-prototype' },
        body: ssml,
      });
      if (!r.ok) { res.writeHead(502); return res.end(`Azure TTS failed with HTTP ${r.status}`); }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      let first = 0, bytes = 0;
      for await (const chunk of r.body) { if (!first) first = Date.now() - t0; bytes += chunk.length; res.write(chunk); }
      console.log(`[tts-stream] ${text.length} chars, first byte ${first} ms, ${bytes} bytes in ${Date.now() - t0} ms`);
      return res.end();
    }
    if (url.pathname === '/api/tts' && req.method === 'POST') {
      if (!KEY || !REGION) { res.writeHead(503); return res.end('Azure Speech is not configured on the server (.env).'); }
      const { text, rate } = await readJson(req);
      if (typeof text !== 'string' || !text.trim() || text.length > 1200) { res.writeHead(400); return res.end('bad text'); }
      const pct = Math.round((Math.min(1.5, Math.max(0.5, Number(rate) || 1)) - 1) * 100);
      const ssml = `<speak version="1.0" xml:lang="en-NG"><voice name="${VOICE}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${esc(text)}</prosody></voice></speak>`;
      const t0 = Date.now();
      const r = await fetch(`https://${encodeURIComponent(REGION)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST',
        headers: { 'Ocp-Apim-Subscription-Key': KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'sabi-prototype' },
        body: ssml,
      });
      if (!r.ok) { res.writeHead(502); return res.end(`Azure TTS failed with HTTP ${r.status}`); }
      const buf = Buffer.from(await r.arrayBuffer());
      console.log(`[tts] ${text.length} chars -> ${buf.length} bytes in ${Date.now() - t0} ms`);
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
      return res.end(buf);
    }
    if (url.pathname === '/voice-sample.mp3') {
      const f = path.join(root, 'demo', 'sabi-nigerian-voice.mp3');
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end('no recorded sample'); }
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      return fs.createReadStream(f).pipe(res);
    }
    if (SERVE_DIST) {
      const dist = path.join(root, 'dist');
      let f = path.normalize(path.join(dist, url.pathname));
      if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error('[server]', e.message);
    if (!res.headersSent) { res.writeHead(500); res.end('server error'); }
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Sabi API on http://127.0.0.1:${PORT} (azure ${KEY && REGION ? 'configured' : 'not configured'})${SERVE_DIST ? ' serving dist/' : ''}`));
