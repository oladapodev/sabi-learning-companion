// Real pictures, animations and source summaries for classes (docs/design/OVERHAUL_PLAN.md, section 7).
// The model only gives a search phrase. This module searches Wikimedia Commons, picks a suitable
// file and returns a sized thumbnail on upload.wikimedia.org with its credit and licence.
// Grounding: a short Wikipedia summary for the topic. Everything is best effort with short timeouts.
// SABI_MEDIA=off turns both lookups off (offline tests).
import { safeMediaUrl } from '../shared/assets.mjs';
import { searchPhrase } from '../shared/diagram.mjs';

export const USER_AGENT = 'SabiTutor/0.1 (educational prototype)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKI = 'https://en.wikipedia.org';
const IMAGE_TIMEOUT = 3000;
const SUMMARY_TIMEOUT = 2500;
const CACHE_MAX = 300;
const MIME_OK = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/svg+xml']);
// Titles that are rarely good teaching pictures, or that are not suitable for a general class.
const UNSUITABLE = /\b(logo|logos|flag|flags|coat of arms|signature|icon|seal|emblem|stamp|banknote|coin of|map of|locator|blank map|nude|naked|nsfw|sex|sexual|porn|erotic|gore|corpse|dead body|execution|wound|autopsy|surgery|blood|vomit|feces|faeces)\b/i;
// Non-English versions of labelled diagrams, e.g. "Photosynthesis-ar.gif". English or no label is kept.
const LANG = /[-_ (](ar|az|be|bg|bn|ca|cs|da|de|el|es|et|eu|fa|fi|fr|gl|he|hi|hr|hu|hy|id|it|ja|ka|kk|ko|lt|lv|mk|ml|mn|ms|nl|no|pl|pt|ro|ru|sk|sl|sq|sr|sv|ta|th|tr|uk|ur|uz|vi|zh|zh-hans|zh-hant)[)]?\.(svg|png|jpe?g|gif)$/i;

const cache = new Map();
function remember(key, value) { cache.set(key, value); if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); return value; }
async function cached(key, fn) {
  if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
  const p = fn().catch((e) => { if (process.env.SABI_DEBUG) console.error(e); return null; });
  remember(key, p);
  const v = await p;
  if (v === null) cache.delete(key); // failures are retried next time; they may have been timeouts
  else remember(key, Promise.resolve(v));
  return v;
}
async function getJson(url, ms) {
  const r = await fetch(url, { headers: { 'user-agent': USER_AGENT, 'api-user-agent': USER_AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const stripHtml = (s) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();

/** Commons thumbnails come back on thumb.wikimedia.org; the same file is served from upload.wikimedia.org. */
export function normaliseThumb(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url, 'https://upload.wikimedia.org');
    if (u.hostname === 'thumb.wikimedia.org') u.hostname = 'upload.wikimedia.org';
    return safeMediaUrl(`https://${u.hostname}${u.pathname}`);
  } catch { return null; }
}

const STOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'and', 'or', 'to', 'for', 'with', 'by', 'from', 'jpg', 'jpeg', 'png', 'gif', 'svg', 'file']);
const words = (s) => String(s ?? '').toLowerCase().replace(/\.[a-z]+$/, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w));
const stem = (w) => w.replace(/(ies|es|s)$/, '');
/** How well a file title matches the search: shared words count, extra words cost a little. */
export function titleScore(title, query) {
  const q = new Set(words(query).map(stem)), t = words(title).map(stem);
  if (!q.size) return 0;
  const hits = [...q].filter((w) => t.includes(w)).length;
  return hits / q.size - Math.max(0, t.length - hits) * 0.04;
}

/** Pick the best suitable file from a Commons search result: relevance order, then title match. */
export function pickImage(pages, { animated = false, query = '' } = {}) {
  const ordered = [...(pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (query) {
    const score = new Map(ordered.map((p, i) => [p, titleScore(String(p?.title ?? '').replace(/^File:/, ''), query) - i * 0.015]));
    ordered.sort((a, b) => score.get(b) - score.get(a));
  }
  for (const p of ordered) {
    const info = p?.imageinfo?.[0];
    const title = String(p?.title ?? '').replace(/^File:/, '');
    if (!info || !title || UNSUITABLE.test(title) || LANG.test(title)) continue;
    if (!MIME_OK.has(info.mime)) continue;
    if (animated ? info.mime !== 'image/gif' : info.mime === 'image/gif') continue;
    if ((info.width ?? 0) < (animated ? 150 : 240) || (info.height ?? 0) < (animated ? 120 : 160)) continue;
    const ratio = info.height / info.width;
    if (!(ratio > 0.3 && ratio < 2.2)) continue;
    const url = normaliseThumb(info.thumburl || info.url);
    if (!url) continue;
    const meta = info.extmetadata ?? {};
    const artist = stripHtml(meta.Artist?.value).slice(0, 70);
    const license = stripHtml(meta.LicenseShortName?.value).slice(0, 40);
    const desc = stripHtml(meta.ImageDescription?.value);
    if (UNSUITABLE.test(desc.slice(0, 300))) continue;
    return {
      url, width: info.thumbwidth || info.width, height: info.thumbheight || info.height,
      title: title.replace(/\.[a-z]+$/i, '').replace(/_/g, ' ').slice(0, 120),
      credit: [artist || 'Wikimedia Commons', license].filter(Boolean).join(' · ').slice(0, 120),
      license, page: typeof info.descriptionurl === 'string' && info.descriptionurl.startsWith('https://commons.wikimedia.org/wiki/File:') ? info.descriptionurl : null,
      animated: info.mime === 'image/gif',
    };
  }
  return null;
}

/** Find a picture (or a GIF when `animated`) for a plain search phrase. Returns null when nothing fits. */
const offline = () => process.env.SABI_MEDIA === 'off';
export async function findImage(phrase, { animated = false } = {}) {
  const q = searchPhrase(phrase);
  if (!q || offline()) return null;
  return cached(`img:${animated ? 1 : 0}:${q.toLowerCase()}`, async () => {
    const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrsearch: animated ? `${q} filemime:image/gif` : `${q} -filemime:image/gif`, gsrnamespace: '6', gsrlimit: '12', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription', iiurlwidth: '500' });
    const data = await getJson(`${COMMONS}?${params}`, IMAGE_TIMEOUT);
    let found = pickImage(data?.query?.pages, { animated, query: q });
    // No GIF for this phrase: a still picture still helps.
    if (!found && animated) found = await findImage(q, { animated: false });
    return found;
  });
}

const QUESTION = /^(please\s+)?(teach me|explain|tell me about|what('s| is| are| was| were)|who( is| was| were)?|how (do|does|did|can|to|is|are)|why (do|does|is|are)|when (did|was|is)|where (is|are|do))\s+/i;
/** "What is photosynthesis?" → "photosynthesis". Keeps the meaning words for a search. */
export function topicQuery(topic) {
  return String(topic ?? '').replace(/[?!.]+$/g, '').replace(QUESTION, '').replace(/^(a|an|the)\s+/i, '').replace(/\s+work(s)?$/i, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Best-effort short Wikipedia summary for grounding: { title, url, extract } or null. */
export async function findSummary(topic) {
  const q = topicQuery(topic);
  if (!q || offline()) return null;
  return cached(`sum:${q.toLowerCase()}`, async () => {
    const deadline = Date.now() + SUMMARY_TIMEOUT;
    const search = await getJson(`${WIKI}/w/rest.php/v1/search/page?${new URLSearchParams({ q, limit: '5' })}`, SUMMARY_TIMEOUT);
    // skip narrow sub-topic pages ("Loans and interest in Judaism", "History of X") unless the question asks for one
    const narrow = (t) => / (in|of|during|under) [A-Z]/.test(t) && !/ (in|of|during|under) /i.test(q);
    const pages = (search?.pages ?? []).filter((p) => p && typeof p.key === 'string' && !/disambiguation/i.test(p.description ?? ''));
    const page = pages.find((p) => !narrow(String(p.title ?? ''))) ?? pages[0];
    if (!page) return null;
    const left = deadline - Date.now();
    if (left < 300) return null;
    const s = await getJson(`${WIKI}/api/rest_v1/page/summary/${encodeURIComponent(page.key)}`, left);
    if (!s || s.type === 'disambiguation' || typeof s.extract !== 'string' || s.extract.length < 60) return null;
    return { title: stripHtml(s.title || page.title).slice(0, 120), url: `${WIKI}/wiki/${encodeURIComponent(page.key)}`, extract: s.extract.replace(/\s+/g, ' ').trim().slice(0, 1400) };
  });
}

/** Resolve every image node of a beat in parallel. Never throws; a picture that is not found turns
 * the node into a plain card so the class keeps going. Returns the beat and the credits found. */
export async function resolveBeatMedia(beat, find = findImage) {
  const jobs = (beat?.nodes ?? []).filter((n) => n.kind === 'image' && !n.media && n.image);
  const credits = [];
  await Promise.all(jobs.map(async (n) => {
    let media = null;
    try { media = await find(n.image, { animated: n.animated === true }); } catch { media = null; }
    const url = safeMediaUrl(media?.url);
    if (media && url) { n.media = { ...media, url }; credits.push({ title: media.title, url: media.page ?? url, credit: media.credit }); }
    else if (!n.motion) n.kind = 'point';
  }));
  return { beat, credits };
}

/** Handle /api/media/* requests. Returns true when the request was answered here.
 *  GET /api/media/image?q=leaf&animated=1 → { media } ; GET /api/media/summary?q=topic → { summary } */
export async function mediaRoutes(req, res, url) {
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
  if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
  if (url.pathname === '/api/media/image') {
    const q = searchPhrase(url.searchParams.get('q') ?? '');
    if (!q) return json(400, { error: 'Give a short search phrase.' });
    const media = await findImage(q, { animated: url.searchParams.get('animated') === '1' }).catch(() => null);
    return json(media ? 200 : 404, media ? { media } : { error: 'No picture found.' });
  }
  if (url.pathname === '/api/media/summary') {
    const q = String(url.searchParams.get('q') ?? '').slice(0, 240);
    if (!q.trim()) return json(400, { error: 'Give a topic.' });
    const summary = await findSummary(q).catch(() => null);
    return json(summary ? 200 : 404, summary ? { summary } : { error: 'No summary found.' });
  }
  return json(404, { error: 'Not found.' });
}
