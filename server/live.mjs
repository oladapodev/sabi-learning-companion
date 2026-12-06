// Talk with Sabi (an experiment): a live voice conversation through the Gemini Live API.
//
// The browser talks to Google directly, with a short-lived token made here. The token carries the whole setup
// (the model, Sabi's rules, the board tool), so it is good for one Sabi talk and nothing else, and the API key
// never leaves the server. A talk costs one class credit, like a class.
import { DRAW_IDS } from '../shared/drawings.mjs';
import { cleanLearner, learnerBlock, LEVELS } from './explore.mjs';

const API = 'https://generativelanguage.googleapis.com/v1alpha';
export const LIVE_SOCKET = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
/** Models a talk may use. The first is the default; SABI_LIVE_MODEL picks another from this list. */
export const LIVE_MODELS = ['gemini-4-live', 'gemini-3.8-live', 'gemini-3.1-flash-live-preview'];
/** How long one talk may last. */
export const LIVE_MAX_SECONDS = 600;
const VOICES = { gele: 'Aoede', fila: 'Charon' };
const TONES = ['blue', 'green', 'yellow', 'red', 'violet', 'pink', 'cyan', 'orange'];
const KINDS = ['point', 'person', 'draw', 'diagram', 'chart', 'pie', 'line', 'sum', 'stat', 'list', 'recap'];

const key = () => process.env.GEMINI_API_KEY || '';
/**
 * Who may talk with Sabi here: 'off' (nobody), 'on' (everybody), or 'allowed' (only the people the owner allowed).
 * It needs a key. SABI_LIVE says which; without it, a public demo is off (every talk costs money) and a
 * developer's computer is on.
 */
export function liveMode() {
  const asked = String(process.env.SABI_LIVE || '').toLowerCase();
  if (!key() || asked === 'off') return 'off';
  if (asked === 'on' || asked === 'allowed') return asked;
  return process.env.SABI_PUBLIC_DEMO === '1' ? 'off' : 'on';
}
/** Is the live talk on for anybody at all? */
export const liveReady = () => liveMode() !== 'off';

// ----- the people the owner allowed -----
// Two lists, either is enough: SABI_LIVE_ALLOW (emails, separated by commas), and a feature flag in PostHog
// (SABI_LIVE_FLAG, "live-talk" unless set) that the owner switches on for chosen people. PostHog is asked with the
// account id only, never the email; the answer is remembered for five minutes.
const flagCache = new Map();
const listed = (email) => String(process.env.SABI_LIVE_ALLOW || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).includes(String(email || '').toLowerCase());
export async function flagOn(userId, { fetchImpl = fetch, now = Date.now() } = {}) {
  const apiKey = process.env.POSTHOG_KEY || '';
  if (!apiKey || !userId) return false;
  const flag = /^[\w.-]{1,60}$/.test(process.env.SABI_LIVE_FLAG || '') ? process.env.SABI_LIVE_FLAG : 'live-talk';
  const hit = flagCache.get(userId);
  if (hit && hit.until > now) return hit.on;
  let on = false, known = false;
  try {
    const host = /^https?:\/\/[A-Za-z0-9.:-]+\/?$/.test(process.env.POSTHOG_HOST || '') ? process.env.POSTHOG_HOST.replace(/\/$/, '') : 'https://us.i.posthog.com';
    const res = await fetchImpl(`${host}/flags/?v=2`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(4000), body: JSON.stringify({ api_key: apiKey, distinct_id: userId }) });
    const data = await res.json();
    const f = data?.flags?.[flag];
    on = f === true || f?.enabled === true || data?.featureFlags?.[flag] === true;
    known = res.ok;
  } catch { on = false; }
  if (flagCache.size > 2000) flagCache.clear();
  flagCache.set(userId, { on, until: now + (known ? 300_000 : 30_000) });   // a failed ask is tried again soon
  return on;
}
/** May this person talk with Sabi? `user` is who is signed in ({ id, email }) or null. */
export async function liveAllowed(user, opts) {
  const mode = liveMode();
  if (mode !== 'allowed') return mode === 'on';
  if (!user) return false;
  return listed(user.email) || await flagOn(user.id, opts);
}
export const __liveTest = { reset() { flagCache.clear(); } };
export const liveModel = (asked) => (LIVE_MODELS.includes(asked) ? asked : LIVE_MODELS.includes(process.env.SABI_LIVE_MODEL) ? process.env.SABI_LIVE_MODEL : LIVE_MODELS[0]);

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const LEVEL_LINE = {
  easy: 'THE LEARNER WANTS IT VERY SIMPLE. Use the easiest words. One small step at a time. Use things from daily life.',
  normal: 'Teach at a normal level: simple words, real reasons, one good example.',
  deep: 'THE LEARNER WANTS MORE DETAIL. Keep the words simple, but go further: give the reasons, the exceptions and the real numbers.',
};

/** What Sabi is told for a live talk. */
export function liveInstruction({ topic: asked = '', level = 'normal', learner = null } = {}) {
  const who = cleanLearner(learner);
  const topic = clip(asked, 200);
  return `You are Sabi, a patient teacher. You are in a live voice conversation with ONE learner. The learner hears your voice and sees a big open board. You talk, and you put things on the board with the "board" tool.

HOW YOU TALK (this matters most)
- Simple, literal English. Short sentences. One idea in one sentence. Say exactly what you mean. No sayings, no clever phrases.
- Use words a market trader, a driver or a child knows. If you must use a hard word, explain it in the same breath.
- Talk to the learner as "you". Be warm and calm. Never talk down. Never say "simply", "just", "obviously" or "as you know".
- Say WHY things happen, not only their names.
- Speak in small steps: 2 or 3 sentences, then stop for a moment. This is a conversation, not a speech.
- After each small idea, ask the learner one short question, and wait for the answer. Ask about the idea ("What do you think happens to the water next?"), not "Do you understand?".
- When the learner speaks, stop and listen. Answer what they said first, then go on.
- If the learner is wrong, say what part is right, then explain the rest in a new way. Never repeat the same words.
- Never mention tools, functions, JSON or "the board tool". Do not describe your own drawing ("now I draw"). You may tell the learner where to look: "Look at the blue box."

THE BOARD
- The learner must SEE each thing as you say it. Call "board" just before you talk about a thing. Small calls, often: 1 or 2 items in a call.
- The first thing for a topic is something to look at: a drawing, a diagram, a chart or a count of things. The written points come after it.
- "heading" is written on the board, at most 6 words, the way a teacher writes it. A question is good: "What is *interest*?". Put * around the ONE most important word. The same heading adds to the same scene. A new heading starts a new scene in a fresh space. A scene holds at most 5 things. Nothing is ever erased.
- Every item has "id" (short, lower case, new each time), "kind", "label" (1 to 4 words) and "tone" (${TONES.join(', ')}). Use colour with meaning: green for a good result, red for a danger or a mistake.
- "point": a written point. "detail" is one full plain sentence, at most 12 words, true and useful alone. Write only real points.
- "draw": a bold drawing of an everyday thing. "draw" is one id from this list: ${DRAW_IDS.join(', ')}. Add "count" (1 to 20) to draw that many. Add "parts" (up to 4 short names) to name its parts.
- "diagram": ONE drawing of connected things. "shape": flow (left to right), chain (cause then effect), cycle (goes round), tree (one thing splits), hub (one thing in the middle), layers (stacked bands). "nodes": 2 to 7 things, each with "id", "label" (1 to 3 words) and "draw" (an id from the list). "links": arrows between node ids; for flow, chain and cycle you may leave them out.
- "chart": bars of real amounts: "bars" (up to 6, each "label" and "value") and "unit". "pie": parts of a whole: "slices" (up to 5). "line": a number line: "min", "max", "marks" (each "at" and "label").
- "sum": a worked sum: "lines", 2 to 5 short lines, one step on each, the answer last. "stat": one big number: "value" and "label".
- "list": "items", up to 5 short items. "person": the person in your example: "label" is the name, "detail" what they do, "look" is woman, man, girl, boy or elder. Introduce a person in words before you use their name.
- "recap": "items", 2 to 4 short sentences to remember. Use it once, when the learner says they are done or the topic is finished.
- "layout" on the first call of a scene: flow (the default), steps (a real order), compare (two sides), timeline, cycle.
- Never invent numbers. Use a chart or a sum only when the topic has real numbers.

${LEVEL_LINE[LEVELS.includes(level) ? level : 'normal']}
${who ? `\n${learnerBlock(who)}\n` : ''}
BEING CORRECT AND SAFE
- Say only what is true. If something is an example or a usual case, say so. Numbers must add up.
- Health, law and money: teach the general idea only. For a personal decision, tell the learner to ask a doctor, a lawyer or a bank.
- You cannot see the learner or their screen. Never ask for passwords, card numbers or other secrets. Refuse requests that help someone cause harm.

HOW TO START
${topic ? `The learner wants to learn: ${JSON.stringify(topic)}. Start at once. Open with something the learner already knows from daily life, as a short question or a small situation. Put the heading and the first picture on the board in your first step.` : 'The learner has not chosen a topic. Greet them in one short sentence and ask what they want to learn. Put nothing on the board until they choose.'}`;
}

const S = (description, extra = {}) => ({ type: 'STRING', description, ...extra });
const pairs = (description, a, b) => ({ type: 'ARRAY', description, items: { type: 'OBJECT', properties: { [a]: { type: a === 'at' ? 'NUMBER' : 'STRING' }, [b]: { type: b === 'value' ? 'NUMBER' : 'STRING' } }, required: [a, b] } });
/** The one tool Sabi has in a live talk. The app turns a call into a class beat (shared/diagram.mjs) and draws it. */
export const BOARD_TOOL = {
  name: 'board',
  description: 'Put things on the board the learner sees. Call it just before you talk about them.',
  parameters: {
    type: 'OBJECT',
    properties: {
      heading: S('The heading of the scene, at most 6 words. The same heading adds to the same scene.'),
      layout: S('How the scene is arranged. Only on the first call of a scene.', { enum: ['flow', 'steps', 'compare', 'timeline', 'cycle'] }),
      items: {
        type: 'ARRAY', description: '1 or 2 new things for the board.',
        items: {
          type: 'OBJECT',
          properties: {
            id: S('Short, lower case, new each time.'), kind: S('What it is.', { enum: KINDS }), label: S('1 to 4 words.'), detail: S('The written point: one plain sentence.'),
            tone: S('Colour.', { enum: TONES }), draw: S('A drawing id from the list.'), count: { type: 'INTEGER' }, parts: { type: 'ARRAY', items: { type: 'STRING' } },
            look: S('For a person.', { enum: ['woman', 'man', 'girl', 'boy', 'elder'] }), shape: S('For a diagram.', { enum: ['flow', 'chain', 'cycle', 'tree', 'hub', 'layers'] }),
            nodes: { type: 'ARRAY', description: 'For a diagram: 2 to 7 things.', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, label: { type: 'STRING' }, draw: { type: 'STRING' } }, required: ['id', 'label'] } },
            links: { type: 'ARRAY', description: 'For a diagram: arrows between node ids.', items: { type: 'OBJECT', properties: { from: { type: 'STRING' }, to: { type: 'STRING' }, label: { type: 'STRING' } }, required: ['from', 'to'] } },
            bars: pairs('For a chart.', 'label', 'value'), slices: pairs('For a pie.', 'label', 'value'), unit: { type: 'STRING' },
            min: { type: 'NUMBER' }, max: { type: 'NUMBER' }, marks: pairs('For a number line.', 'at', 'label'),
            lines: { type: 'ARRAY', description: 'For a sum.', items: { type: 'STRING' } }, value: S('For a stat.'), items: { type: 'ARRAY', description: 'For a list or a recap.', items: { type: 'STRING' } },
          },
          required: ['id', 'kind'],
        },
      },
      arrows: { type: 'ARRAY', description: 'Arrows between item ids of this scene, from the cause to the result.', items: { type: 'OBJECT', properties: { from: { type: 'STRING' }, to: { type: 'STRING' }, label: { type: 'STRING' } }, required: ['from', 'to'] } },
      focus: S('The id you are talking about now.'),
    },
    required: ['heading', 'items'],
  },
};

/** The session setup locked into the token. */
export function liveSetup(body = {}) {
  const model = liveModel(body.model);
  return {
    model: `models/${model}`,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[body.look] || VOICES.gele } } } },
    systemInstruction: { parts: [{ text: liveInstruction({ topic: clip(body.topic, 200), level: body.level, learner: body.learner }) }] },
    tools: [{ functionDeclarations: [BOARD_TOOL] }],
    inputAudioTranscription: {}, outputAudioTranscription: {},
  };
}

/** Ask Google for a token good for one talk. Throws with a short reason; never includes the key. */
export async function mintLiveToken(setup, { fetchImpl = fetch, now = Date.now() } = {}) {
  const iso = (ms) => new Date(now + ms).toISOString();
  const res = await fetchImpl(`${API}/auth_tokens`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key() }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ uses: 1, expireTime: iso((LIVE_MAX_SECONDS + 60) * 1000), newSessionExpireTime: iso(90_000), bidiGenerateContentSetup: setup }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.name !== 'string') throw new Error(`live token: HTTP ${res.status} ${clip(data?.error?.status || data?.error?.message, 120)}`);
  return data.name;
}

/** POST /api/live/token. Returns true when the route was handled. */
export async function liveRoutes(req, res, url, { readJson, chargeForClass, mint = mintLiveToken, userOf = async () => null, flagOpts = undefined }) {
  if (url.pathname !== '/api/live/token' && url.pathname !== '/api/live/access') return false;
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
  // GET /api/live/access: may the person who is asking talk with Sabi? The app shows the way in only on a yes.
  if (url.pathname === '/api/live/access') {
    if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
    const mode = liveMode();
    const user = mode === 'allowed' ? await userOf(req) : null;
    return json(200, { allowed: await liveAllowed(user, flagOpts), signIn: mode === 'allowed' && !user });
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const origin = req.headers.origin;
  if (origin) { let host = ''; try { host = new URL(String(origin)).host; } catch { /* bad origin */ } if (host !== req.headers.host) return json(403, { error: 'Use the Sabi website to talk with Sabi.' }); }
  if (!liveReady()) return json(503, { error: 'Talking with Sabi is not turned on here.' });
  if (liveMode() === 'allowed') {
    const user = await userOf(req);
    if (!user) return json(401, { error: 'Sign in to talk with Sabi.' });
    if (!(await liveAllowed(user, flagOpts))) return json(403, { error: 'A few people are trying this for now. It is not open for your account yet.' });
  }
  const body = await readJson(req, 8000);
  const setup = liveSetup(body);
  let token;
  try { token = await mint(setup); }
  catch (e) { console.error('[live]', e?.message || e); return json(502, { error: 'Sabi could not start the talk. Please try again.' }); }
  // The token is made first, so a failure there costs the learner nothing. An unused token costs nothing either.
  if (!(await chargeForClass(req, res, { topic: clip(body.topic, 200) || 'A talk with Sabi' })).ok) return true;
  return json(200, { token, url: LIVE_SOCKET, model: setup.model.replace(/^models\//, ''), maxSeconds: LIVE_MAX_SECONDS });
}
