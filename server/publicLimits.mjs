/** Best-effort, per-instance public-demo guard. Provider-side hard budgets should also be configured.
 * No user identifiers are persisted. Local development/tests are unaffected. */
const windows = new Map();
let total = { day: '', ai: 0, chars: 0 };
export function publicDemoLimit(req, res, url) {
  if (process.env.SABI_PUBLIC_DEMO !== '1') return true;
  const paid = ['/api/explore', '/api/tutor', '/api/tts', '/api/tts-stream', '/api/tts-eleven', '/api/tts-yarn'].includes(url.pathname);
  if (!paid) return true;
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = ''; }
    if (host !== req.headers.host) { res.writeHead(403); res.end('Use the Sabi website to start a lesson.'); return false; }
  }
  // Judge site usage without a login. This limits accidental loops, not a substitute for distributed abuse prevention.
  const key = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'visitor').split(',')[0];
  const now = Date.now();
  if (windows.size > 2000) for (const [id, item] of windows) if (item.until <= now) windows.delete(id);
  let state = windows.get(key);
  if (!state || state.until <= now) { state = { until: now + 3600000, ai: 0, voice: 0 }; windows.set(key, state); }
  const day = new Date(now).toISOString().slice(0, 10);
  if (total.day !== day) total = { day, ai: 0, chars: 0 };
  const ai = url.pathname === '/api/explore' || url.pathname === '/api/tutor';
  // Charge POST speech conservatively, before parsing it, to avoid spending beyond the demo allowance.
  const chars = ai ? 0 : req.method === 'GET' ? (url.searchParams.get('text') || '').length : 1200;
  if ((ai && (state.ai >= 20 || total.ai >= 150)) || (!ai && (state.voice >= 150 || total.chars + chars > 50000))) {
    res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '3600' });
    res.end('This demo has reached its teaching or voice allowance. Try again later, or use the practice lesson with captions.'); return false;
  }
  if (ai) { state.ai++; total.ai++; } else { state.voice++; total.chars += chars; }
  return true;
}
