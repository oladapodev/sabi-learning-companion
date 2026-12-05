// Computer helper brain (docs/design/COMPUTER_HELPER_PLAN.md). POST /api/helper/step picks ONE next step for the
// desktop helper from a list of things on the screen. One model call per step, JSON only, checked in code.
// The always-ask rules (send, pay, delete, passwords...) are decided HERE, not left to the model: the model can
// only make a step stricter. A new task spends one class credit; later steps of the same task are free.
import { randomBytes } from 'node:crypto';
import { track } from './telemetry.mjs';

export const MAX_STEPS = 25;
export const MAX_ELEMENTS = 150;
export const MODES = ['show', 'step', 'auto'];
export const ACTIONS = ['click', 'type', 'key', 'scroll', 'open', 'wait', 'ask', 'look', 'answer', 'done'];
/** Steps the planner may add after its step when they are certain (B8). Never anything that needs a yes. */
export const BATCH_MAX = 5;
const ANSWER_MAX = 1500;
export const KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End', 'Space'];
/** Short key combinations Sabi may press on the desktop. Closing, quitting and printing are left out on purpose. */
export const CHORDS = ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+N', 'Ctrl+Shift+N', 'Ctrl+O', 'Ctrl+F', 'Ctrl+L', 'Ctrl+T', 'Alt+Left', 'Alt+Right', 'F2', 'F5', 'Shift+Tab'];
/** The plan's always-ask words. The person can add more; these can never be removed. */
export const ASK_WORDS = ['send', 'post', 'delete', 'remove', 'pay', 'buy', 'order', 'install', 'uninstall', 'sign out', 'confirm', 'submit', 'format'];
// Extra forms of the same actions, checked in code as well.
const ASK_ALSO = ['log out', 'logout', 'sign off', 'purchase', 'checkout', 'check out', 'place order', 'transfer', 'erase', 'publish', 'reply all', 'unsubscribe', 'deactivate', 'factory reset'];
const SECRET_NAME = /\b(password|passcode|passphrase|pin|card ?number|credit card|debit card|cvv|cvc|security code|expiry|expiration|one[- ]time code|otp|verification code|bvn)\b/i;
const SECRET_ROLES = new Set(['password', 'payment']);
const CARD_LIKE = /(?:\d[ -]?){13,19}/;
const TEXT_MAX = 200, SAY_MAX = 300, NAME_MAX = 80, URL_MAX = 500;
const BODY_LIMIT = 1_500_000, SCREEN_LIMIT = 60_000, IMAGE_LIMIT = 1_200_000;
const RATE = { max: Number(process.env.SABI_HELPER_RATE) || 60, windowMs: 60_000 };
const TASK_TTL = 2 * 3600_000;
const VISION = { groq: 'qwen/qwen3.8-27b', deepseek: 'deepseek-flash' };

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (words) => new RegExp(`(^|[^\\p{L}\\p{N}])(${words.map(esc).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'iu');

/** The ask words in force: the plan's words, their other forms, and the person's own words. */
export function askWordsFor(extra) {
  const own = (Array.isArray(extra) ? extra : []).map((w) => clip(w, 30).toLowerCase()).filter((w) => w.length >= 2).slice(0, 40);
  return [...new Set([...ASK_WORDS, ...ASK_ALSO, ...own])];
}
/** The first ask word found in a piece of text, or null. */
export function matchAskWord(text, words) {
  if (!text) return null;
  const m = wordRe(words).exec(String(text));
  return m ? m[2].toLowerCase() : null;
}
export const isSecretElement = (el) => !!el && (SECRET_ROLES.has(el.role) || SECRET_NAME.test(el.name || ''));

/** Where an element is on its screen, in words ("at the top right"). */
export function placeWords(el, w, h) {
  if (!el || !(w > 0) || !(h > 0)) return '';
  const cx = (el.x + el.w / 2) / w, cy = (el.y + el.h / 2) / h;
  const row = cy < 0.33 ? 'top' : cy > 0.67 ? 'bottom' : 'middle';
  const col = cx < 0.33 ? 'left' : cx > 0.67 ? 'right' : 'centre';
  if (row === 'middle' && col === 'centre') return 'in the middle';
  if (row === 'middle') return `on the ${col}`;
  return `at the ${row} ${col === 'centre' ? 'middle' : col}`;
}

/** Cleans the request body. Returns { error } or { req }. Never keeps values of password or card fields. */
export function cleanRequest(body) {
  if (!body || typeof body !== 'object') return { error: 'That request could not be read.' };
  const task = clip(body.task, 300);
  if (!task) return { error: 'Please say what you want to do.' };
  const mode = MODES.includes(body.mode) ? body.mode : 'show';
  const surface = body.surface === 'desktop' ? 'desktop' : 'browser';
  const sc = body.screen && typeof body.screen === 'object' ? body.screen : {};
  const ids = new Set();
  const elements = [];
  for (const e of Array.isArray(sc.elements) ? sc.elements.slice(0, MAX_ELEMENTS) : []) {
    if (!e || typeof e !== 'object') continue;
    const id = clip(e.id, 16);
    if (!/^[A-Za-z0-9_:-]{1,16}$/.test(id) || ids.has(id)) continue;
    const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
    const el = { id, role: clip(e.role, 20).toLowerCase() || 'thing', name: clip(e.name, NAME_MAX), x: num(e.x), y: num(e.y), w: Math.max(0, num(e.w)), h: Math.max(0, num(e.h)) };
    // a password or card box may only say whether it is filled, never what is in it
    if (['tablist', 'recent-list'].includes(el.role)) {
      el.name = /^\d{1,6}$/.test(el.name) ? el.name : '';
      ids.add(id); elements.push(el);
      continue;
    }
    if (e.value != null) { if (!isSecretElement(el)) el.value = clip(e.value, 120); else if (e.value === 'filled' || e.value === 'empty') el.value = e.value; }
    if (e.enabled === false) el.enabled = false;
    if (e.focused === true) el.focused = true;
    if (e.offscreen === true) el.offscreen = true;
    // the present state of the app, as the desktop reader gives it (E2)
    if (e.selected === true) el.selected = true;
    if (e.expanded === true) el.expanded = true;
    if (e.readonly === true) el.readonly = true;
    if (typeof e.desc === 'string' && e.desc.trim() && !isSecretElement(el)) el.desc = clip(e.desc, 60);
    if (['list', 'table', 'menu', 'toolbar'].includes(e.in)) el.in = e.in;
    if (typeof e.note === 'string' && e.note.trim()) el.note = clip(e.note, 60);
    ids.add(id); elements.push(el);
  }
  const screen = { title: clip(sc.title, 120), url: clip(sc.url, URL_MAX), app: clip(sc.app, 60), elements, positions: sc.positions !== false, sees: clip(sc.sees, 120),
    w: Number(sc.w) > 0 ? Math.round(Number(sc.w)) : Math.max(0, ...elements.map((e) => e.x + e.w)),
    h: Number(sc.h) > 0 ? Math.round(Number(sc.h)) : Math.max(0, ...elements.map((e) => e.y + e.h)) };
  const history = (Array.isArray(body.history) ? body.history : []).slice(-8).map((h) => ({
    say: clip(h?.say, 200), action: clip(typeof h?.action === 'string' ? h.action : JSON.stringify(h?.action ?? ''), 160), result: clip(h?.result, 120),
  }));
  let image = null;
  if (typeof body.image === 'string' && (elements.length < 3 || body.withPicture === true)) {
    const b64 = body.image.replace(/^data:image\/jpeg;base64,/, '');
    if (b64.length > IMAGE_LIMIT || !/^[A-Za-z0-9+/=]+$/.test(b64)) return { error: 'The picture of the screen is too big.' };
    image = b64;
  }
  const settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
  const level = ['simple', 'normal', 'advanced'].includes(body.level) ? body.level : 'normal';
  const learner = body.learner && typeof body.learner === 'object' ? { name: clip(body.learner.name, 40) } : null;
  const apps = (Array.isArray(body.apps) ? body.apps : []).slice(0, 150).map((a) => clip(a, 60)).filter(Boolean);
  const cannotSee = clip(body.cannotSee, 120);
  const canType = surface === 'desktop' && body.canType === false ? false : true;
  const today = /^[\p{L}\p{N} ,:./-]{6,60}$/u.test(String(body.today || '')) ? clip(body.today, 60) : new Date().toUTCString().slice(0, 22);
  // the apps that have a window now (names only) and the last few tasks of this session (B3, B4)
  const running = (Array.isArray(body.running) ? body.running : []).slice(0, 40).map((a) => clip(a, 60)).filter(Boolean);
  const recent = (Array.isArray(body.recent) ? body.recent : []).slice(-5).map((h) => ({
    text: clip(h?.text, 200), app: clip(h?.app, 60), result: ['done', 'stopped', 'error'].includes(h?.result) ? h.result : 'done',
    url: /^https?:\/\/[^\s/]+$/i.test(String(h?.url || '')) ? clip(h.url, 120) : '', answer: clip(h?.answer, 160),
  })).filter((h) => h.text);
  return { req: { task, mode, surface, screen, history, image, apps, running, recent, askWords: askWordsFor(settings.askWords), level, learner, taskId: clip(body.taskId, 40), cannotSee, canType, today } };
}

const RULES = `You are Sabi, a kind teacher who helps a person use a computer. You choose ONE next step at a time.
Answer with ONE JSON object and nothing else:
{"say": "...", "action": {"type": "...", "target": "id", "where": "only with a picture", "text": "...", "key": "...", "url": "...", "app": "...", "direction": "up|down", "expect": {"appears": "exact accessible name", "disappears": "exact accessible name", "value": {"name": "exact accessible name", "equals": "expected text"}}}, "confirm": false, "reason": "..."}
Action types:
- click: press the thing with id "target".
- type: put "text" into the box with id "target". On the desktop, without "target" the text goes to the box that has the keyboard focus.
- key: press one key: ${KEYS.join(', ')}. On the desktop also one of: ${CHORDS.join(', ')}.
- scroll: move the page "up" or "down" when what you need is not in the list or is marked offscreen.
- open: go to "url" (http or https only), only when the person asked for a site. On the desktop, add "app" (the browser's exact name from APPS) when the person named a browser; without "app" the address opens in their usual browser. This is ONE step and works whether the browser is open or not: never click or type in an address bar to visit a site. On the desktop, start an app with "app" alone (its exact name from APPS) when the task needs an app that is not open.
- wait: the screen is still changing; look again.
- ask: you need the person to answer or to do something only they should do. Put the question in "say". They can answer in words.
- look: (desktop only) you must SEE the app to decide: a chart, a drawing, a picture, or a result the list cannot give. Sabi then sends a picture of the app window with the next step. Do not use it when the list already tells you.
- answer: the person asked a question you can answer in words from what you already know: APPS (installed), OPEN NOW, EARLIER TASKS, TODAY, and how computers work ("What apps do I have?", "What is open now?", "What can you do?", "How do I ...?"). Put the answer in "text": plain, simple English, short lines, a list when it helps. It ends the task and touches nothing on the computer. Never click the system's own bar, Activities, dock or menus, or Sabi's own windows, to find something out.
- done: the task is finished, or it cannot be done here. Say which in "say".
You may add "then": a list of up to ${BATCH_MAX} more steps that are certain to come right after this one and need no new look, for example the other keys of a number on a calculator: "then": [{"type": "click", "target": "a7"}, {"type": "click", "target": "a12"}]. Only click, type or key, only ids from the list, never anything that sends, pays, deletes or needs a yes. Leave it out when you are not sure.
Rules:
- Use only ids from the list. Never invent ids.
- "say" is one or two short sentences in plain, simple English: what to do, where the control is in the window, and why. No slang. No markdown.
- Never type passwords, PINs or card numbers. Use "ask" so the person types it.
- Set "confirm" to true before anything that sends, posts, pays, buys, deletes, installs, signs out or cannot be undone. Still choose that action (for example click "Buy now") and set "confirm": the app asks the person for a yes. Do not use "ask" for this.
- If the person asked to stop before something (for example "stop before sending"), use "done" when you reach it.
- Do only what the task asks. Never buy, pay, send, post, delete or sign up for anything the task did not ask for.
- When the screen shows what the person asked for (for example the page they wanted is open), the task is finished: use "done".
- Read the MESSAGES ON THE SCREEN first. If they say the task worked (for example "Thank you", "sent", "saved", "signed in"), the task is finished: use "done". Never press the same button again after it worked.
- If the task is already finished on this screen, use "done".
- For numbers on a calculator, enter every digit before pressing an operator. Check the display when it is available. When you know the whole sum, press its first key in "action" and put every other key, up to the equals key, in "then" (one planner answer for the whole sum).
- NOW tells you what the app shows at this moment. A box listed with value="" is EMPTY. Before pressing Clear (C, AC), check it: when the display is empty or 0 there is nothing to clear, so go straight to the next step.
- Things marked "in a list" or "history" are earlier results or choices, not what the app shows now.
- To put text in a box, use "type" with the box's id straight away; do not click the box first. A date or time box takes typing in the format its value shows.
- When a field you need is not in the list, it is hidden: look for a tab, switch or button that shows it (for example a "Time Slot" tab for a start time) before trying other boxes.
- If a step "changed nothing" (see history), do not do it again: choose another way, or "done" when the task is already finished.
- If the list is empty or nearly empty just after an app or page opened, use "wait" once: it is still loading. Never ask the person about it.
- Work in the order of the page: fill the boxes you have answers for, top to bottom. Ask for a password only when the password box is the next thing to fill.
- Do not ask a question in "say" unless the action is "ask". The app asks the person for a yes itself.
- In Do it for me, "ask" is only for information you truly do not have (which file, which name, which address), and only once per task. Never ask the person to click, type or press something: Sabi does that itself. If something blocks you a second time, choose a sensible default, or use "done" and say plainly what blocked you.
- EARLIER TASKS are what the person asked before in this session. Words like "it", "the same", "again", "do it then", "now close it" refer to them: for "the same in Firefox", do the earlier task (for example open the same address) in Firefox.
- Give one physical action per step. If the task asks to write and save, teach writing before opening Save. In GNOME Files, use Current Folder Menu to find New Folder.
- In Show me, when possible include one observable result in action.expect: a named control appears or disappears, or a named control has an exact new value. Use exactly one of those fields. For opening a menu or dialog, use the exact name of a control inside it. Use the task goal and labels to choose the result.
- If history says completion is uncertain, check the current list before proceeding. Never assume a menu or dialog opened if its controls are missing.
- Use the actual position from the listed coordinates. If you cannot tell where a button is, say its name without guessing.
- If the same step failed before (see history), try a different way or use "ask".`;

const MODE_TEXT = {
  show: 'MODE: Show me. The person does every click and key. In "say", tell them exactly what to press and where it is, using the place words given with each item, for example: "Click the blue button that says Send. It is at the top right." Use the action to show which thing you mean.',
  step: 'MODE: Do one step. Sabi will do this step after the person says OK. In "say", say what you will do and why, for example: "I will click Search to look for mango."',
  auto: 'MODE: Do it for me. Sabi does the steps one after another while the person watches. In "say", say what you are doing and why.',
};
const LEVEL_TEXT = { simple: 'The person is new to computers. Use very simple words and name every thing by what it looks like.', normal: '', advanced: 'The person knows computers well. Be brief.' };

/** One line per element, with its place on the screen in words. */
export function elementLines(screen) {
  return screen.elements.map((e) => {
    let s = `${e.id} ${e.role} "${e.name}"`;
    if (e.value != null) s += e.value === '' ? ' value="" (empty)' : ` value="${e.value}"`;
    if (e.desc) s += ` [${e.desc}]`;
    if (e.enabled === false) s += ' (cannot be pressed now)';
    if (e.focused) s += ' (focused)';
    if (e.selected) s += ' (selected)';
    if (e.expanded) s += ' (open)';
    if (e.readonly) s += ' (read only)';
    if (e.note) s += ` (${e.note})`;
    else if (e.in) s += ` (in a ${e.in})`;
    if (e.offscreen) s += ' (offscreen: scroll to reach)';
    const p = screen.positions ? placeWords(e, screen.w, screen.h) : ''; if (p && !e.offscreen) s += `, ${p}`;
    return s;
  }).join('\n');
}

/** The messages for one step. Small on purpose: the rules, then the task, the screen and the last steps. */
export function buildMessages(r, { vision = false } = {}) {
  const sys = [RULES, MODE_TEXT[r.mode], LEVEL_TEXT[r.level]].filter(Boolean).join('\n\n');
  const where = r.surface === 'browser' ? `Sabi's own web browser. Page: "${r.screen.title}" ${r.screen.url}` : `The app "${r.screen.app}", window "${r.screen.title}"`;
  const hist = r.history.length ? r.history.map((h, i) => `${i + 1}. ${h.say} | did: ${h.action} | result: ${h.result || 'not known'}`).join('\n') : 'None yet. This is the first step.';
  const msgs = r.screen.elements.filter((e) => ['status', 'alert'].includes(e.role) && e.name).map((e) => `- ${e.name}`).join('\n');
  const now = r.screen.sees ? `NOW: ${r.screen.sees}.\n\n` : '';
  let user = `TASK: ${r.task}\nTODAY: ${r.today}\nWHERE: ${where}\n\n${now}MESSAGES ON THE SCREEN:\n${msgs || '(none)'}\n\nTHINGS ON THE SCREEN (id role "name"):\n${elementLines(r.screen) || '(the list is empty)'}\n\nSTEPS SO FAR:\n${hist}\n\nWords that always need the person's yes: ${r.askWords.join(', ')}.\nReply with the JSON object only.`;
  if (r.apps?.length) user += `\n\nAPPS on this computer: ${r.apps.join(', ')}.`;
  if (r.surface === 'desktop' && r.running?.length) user += `\n\nOPEN NOW (apps with a window): ${r.running.join(', ')}.`;
  if (r.recent?.length) user += `\n\nEARLIER TASKS in this session (oldest first):\n${r.recent.map((h, i) => `${i + 1}. "${h.text}"${h.app ? ` in ${h.app}` : ''}${h.url ? `, address ${h.url}` : ''}: ${h.result}${h.answer ? `. Answer given: ${h.answer}` : ''}`).join('\n')}`;
  if (r.surface === 'desktop' && r.cannotSee) user += `\n\nSabi cannot take a picture of this app now (${r.cannotSee}). Work from the list, use the keyboard, or "ask" the person.`;
  if (r.surface === 'desktop' && r.mode !== 'show' && r.canType === false) user += `\n\nSabi cannot use the keyboard in this task (the person did not allow it). Do not use "key". Press the things in the list one by one (for example the calculator keys 1, 2, ×, 7, =). "type" works only into a text box from the list.`;
  else if (r.surface === 'desktop' && r.mode !== 'show' && r.screen.elements.length && !r.screen.positions) user += `\n\nThe places of these things on the screen are not known, so pressing one means searching a picture (slow, and it can miss). When the app takes typing, prefer the keyboard: "type" with no target goes to the window, and "key" presses a key. For example, in a calculator type 12*7 and then press Enter.`;
  if (vision) user += `\n\nA picture of the screen is attached (${r.screen.w || '?'} x ${r.screen.h || '?'} pixels). Use ids from the list when the thing is in it. When the thing you need is only in the picture, give "where" instead of "target": a short description that names its visible text, icon or colour and where it is, for example "the blue Send button at the top right" or "the 7 key". Never make up ids.`;
  const content = vision && r.image ? [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${r.image}` } }] : user;
  return [{ role: 'system', content: sys }, { role: 'user', content }];
}

/** An answer in words: plain text, several short lines allowed, no markdown marks, no control characters. */
export function cleanAnswer(t) {
  if (typeof t !== 'string') return '';
  return t.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').replace(/[*_#`>]/g, '').split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim()).filter((l, i, all) => l || (i > 0 && all[i - 1])).join('\n').trim().slice(0, ANSWER_MAX);
}

/** A web address the person named in the task ("go to oladapo.dev"): its host, or ''. */
export function hostsInTask(task) {
  const out = [];
  const re = /\b(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})\b/gi;
  for (const m of String(task || '').matchAll(re)) out.push(m[1].toLowerCase().replace(/^www\./, ''));
  return out;
}

/** Finds the JSON object in a model reply. Returns null when there is none. */
export function parseStep(text) {
  if (typeof text !== 'string') return null;
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { const o = JSON.parse(t.slice(a, b + 1)); return o && typeof o === 'object' ? o : null; } catch { return null; }
}

/** Checks a parsed step against the request. Returns { step } or { error } (the caller retries once on error). */
export function validateStep(raw, r, { vision = false } = {}) {
  if (!raw || typeof raw !== 'object') return { error: 'no json' };
  const say = clip(String(raw.say ?? '').replace(/[*_#`>]/g, ''), SAY_MAX);
  const a = raw.action && typeof raw.action === 'object' ? raw.action : null;
  const type = a && ACTIONS.includes(a.type) ? a.type : null;
  if (!type) return { error: 'unknown action' };
  if (!say) return { error: 'nothing to say' };
  const ids = new Map(r.screen.elements.map((e) => [e.id, e]));
  const action = { type };
  const expect = a.expect;
  if (r.mode === 'show' && expect && typeof expect === 'object') {
    for (const key of ['appears', 'disappears']) {
      if (typeof expect[key] === 'string' && expect[key].trim()) {
        action.expect = { [key]: clip(expect[key], 80) };
        break;
      }
    }
    if (!action.expect && typeof expect.value?.name === 'string' && typeof expect.value.equals === 'string') {
      action.expect = { value: { name: clip(expect.value.name, 80), equals: clip(expect.value.equals, 120) } };
    }
  }
  const where = typeof a.where === 'string' ? clip(a.where, 100) : '';
  if (type === 'click' || type === 'type') {
    if (a.target != null && a.target !== '' && ids.has(String(a.target))) action.target = String(a.target);
    else if (vision && where.length >= 3) action.where = where;
    else if (vision && type === 'click' && a.x != null && a.y != null) {
      // a bare point from the picture: only for pointing in Show me; acting needs a thing Sabi can find again
      const x = Number(a.x), y = Number(a.y);
      if (r.mode !== 'show') return { step: { say: 'I cannot read this screen well enough to press things for you. I can show you where to look instead. Switch to Show me.', action: { type: 'ask' }, confirm: false, reason: 'vision only in show mode' } };
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= r.screen.w || y >= r.screen.h) return { error: 'click needs x and y' };
      action.x = Math.round(x); action.y = Math.round(y); action.approximate = true;
      return { step: { say, action, confirm: false } };
    } else if (!(type === 'type' && r.surface === 'desktop' && a.target == null && !where)) return { error: vision ? 'click needs a target id or "where"' : 'unknown target' };
    const target = r.screen.elements.find((el) => el.id === action.target);
    const blankDraft = r.screen.app === 'gnome-text-editor' && /\(Draft\)/.test(r.screen.title) &&
      r.screen.elements.some((el) => el.role === 'textbox' && el.name === 'Document text' && !el.value);
    if (type === 'click' && r.mode === 'show' && blankDraft && /\bwrite\b.*\bsave\b/i.test(r.task) &&
        /^(?:Main Menu|Save(?: As…?)?)$/i.test(target?.name || ''))
      return { error: 'The draft is empty. Teach the requested writing in Document text before opening the Save menu.' };
  }
  if (type === 'type') {
    const text = typeof a.text === 'string' ? a.text.slice(0, TEXT_MAX) : '';
    if (!text) return { error: 'type needs text' };
    action.text = text;
  }
  if (type === 'key' && r.canType === false && r.mode !== 'show') return { error: 'Sabi cannot use the keyboard here; press things from the list' };
  if (type === 'key') {
    const want = String(a.key || '').replace(/\s+/g, '').toLowerCase();
    const k = KEYS.find((x) => x.toLowerCase() === want) || (r.surface === 'desktop' ? CHORDS.find((x) => x.toLowerCase() === want) : null);
    if (!k) return { error: 'unknown key' };
    action.key = k;
  }
  if (type === 'scroll') action.direction = a.direction === 'up' ? 'up' : 'down';
  if (type === 'look' && r.surface !== 'desktop') return { error: 'look is only for desktop apps' };
  if (type === 'answer') {
    const text = cleanAnswer(a.text ?? raw.text);
    if (!text) return { error: 'answer needs text' };
    action.text = text;
    return { step: { say, action, confirm: false } };
  }
  if (type === 'open' && typeof a.app === 'string' && a.app.trim() && !a.url) {
    if (r.surface !== 'desktop') return { error: 'open needs a url here' };
    const name = clip(a.app, 60);
    action.app = r.apps?.find((x) => x.toLowerCase() === name.toLowerCase()) || name;
    return { step: { say, action, confirm: false } };
  }
  if (type === 'open') {
    let u; try { u = new URL(String(a.url || '')); } catch { return { error: 'bad url' }; }
    if (!['http:', 'https:'].includes(u.protocol) || u.href.length > URL_MAX) return { error: 'bad url' };
    action.url = u.href;
    // the browser the person named (desktop): its exact name from APPS
    if (r.surface === 'desktop' && typeof a.app === 'string' && a.app.trim()) {
      const name = clip(a.app, 60);
      action.app = r.apps?.find((x) => x.toLowerCase() === name.toLowerCase()) || name;
    }
  }
  return { step: { say, action, confirm: raw.confirm === true, ...(raw.reason && raw.confirm === true ? { reason: clip(raw.reason, 160) } : {}) } };
}

/**
 * The certain steps the planner added after its step (B8), each checked like a step of its own and run through
 * the same always-ask and password rules. The list is cut at the first one that is not plainly safe: anything
 * that would need a yes, a secret, an unknown id, or another kind of action ends it. Only in Do it for me.
 */
export function batchSteps(raw, step, r, { vision = false } = {}) {
  if (r.mode !== 'auto' || r.surface !== 'desktop' || step.confirm || step.secret) return [];
  if (!['click', 'type', 'key'].includes(step.action.type) || !Array.isArray(raw?.then)) return [];
  const out = [];
  for (const a of raw.then.slice(0, BATCH_MAX)) {
    if (!a || typeof a !== 'object' || !['click', 'type', 'key'].includes(a.type) || a.where) break;
    if (a.type !== 'key' && !(a.target != null && r.screen.elements.some((e) => e.id === String(a.target)))) break;
    const v = validateStep({ say: step.say, action: a }, r, { vision });
    if (!v.step) break;
    const s = applyRules(v.step, r);
    if (s.confirm || s.secret || s.action.type !== a.type) break;
    out.push({ action: s.action });
  }
  return out;
}

// What an always-ask word means, in plain words, for the yes question.
const WHY = { send: 'This sends it.', post: 'This posts it for others to see.', delete: 'This deletes it.', remove: 'This removes it.', pay: 'This spends money.', buy: 'This spends money.', order: 'This may place an order.', purchase: 'This spends money.', checkout: 'This may spend money.', 'check out': 'This may spend money.', 'place order': 'This places an order.', install: 'This changes the programs on this computer.', uninstall: 'This removes a program from this computer.', 'sign out': 'This signs you out.', 'log out': 'This signs you out.', logout: 'This signs you out.', confirm: 'This may finish something that cannot be undone.', submit: 'This sends the form.', format: 'This can erase everything on a disk.', transfer: 'This may move money.', erase: 'This erases it.', publish: 'This makes it public.' };
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

/** The always-ask rules, in code. They can only make a step stricter than the model made it. */
export function applyRules(step, r) {
  const s = { ...step, action: { ...step.action } };
  // typing with no target goes to the focused box: the rules look at that box
  const el = s.action.target ? r.screen.elements.find((e) => e.id === s.action.target) : s.action.type === 'type' && !s.action.where ? r.screen.elements.find((e) => e.focused) || null : null;
  // Passwords and card numbers: the person types them. Sabi never does, in any mode.
  const secretText = s.action.type === 'type' && CARD_LIKE.test(s.action.text || '');
  const secretWhere = s.action.type === 'type' && SECRET_NAME.test(s.action.where || '');
  if (el && isSecretElement(el) || secretText || secretWhere) {
    const what = el?.role === 'password' || /pass|pin/i.test(el?.name || s.action.where || '') ? 'password' : 'card details';
    if (s.action.type === 'type' || r.mode !== 'show' || secretText) {
      const place = el && r.screen.positions ? placeWords(el, r.screen.w, r.screen.h) : '';
      return { say: `This box is for your ${what}. Please type it yourself${el?.name ? ` in the box called ${el.name}` : ''}${place ? `, ${place}` : ''}. Sabi does not read or type it. Press "I did it" when you are done.`, action: { type: 'ask', ...(el ? { target: el.id } : {}) }, confirm: false, reason: 'secret', secret: true };
    }
  }
  // Signing in with the password box still empty: the person types the password first.
  if (s.action.type === 'click' && el && /\b(sign ?in|log ?in|login|continue|next|submit)\b/i.test(el.name || '')) {
    const pw = r.screen.elements.find((e) => e.role === 'password' && e.value === 'empty');
    if (pw) {
      const place = r.screen.positions ? placeWords(pw, r.screen.w, r.screen.h) : '';
      return { say: `First your password. Please click the box called ${pw.name || 'Password'}${place ? `, ${place},` : ''} and type it yourself. Sabi does not read or type it. Press "I did it" when you are done.`, action: { type: 'ask', target: pw.id }, confirm: false, reason: 'secret', secret: true };
    }
  }
  // Ask words on the thing pressed, or in the text typed.
  if (s.action.type === 'click' || s.action.type === 'type' || s.action.type === 'key') {
    // The name of the thing being used decides. Words the person asked Sabi to WRITE (a shopping list that says
    // "buy rice") are not an action, so plain typing does not ask; pressing a Buy or Send button still does.
    const hit = matchAskWord(el?.name || s.action.where, r.askWords);
    if (hit) { s.confirm = true; s.reason = WHY[hit] || `It says "${hit}".`; }
    // Enter in a box can send a form without pressing its button: ask when a button on screen has an ask word.
    if (!hit && s.action.type === 'key' && s.action.key === 'Enter') {
      const btn = r.screen.elements.find((e) => ['button', 'link', 'menuitem'].includes(e.role) && matchAskWord(e.name, r.askWords));
      if (btn) { s.confirm = true; s.reason = `Pressing Enter may do the same as "${btn.name}".`; }
    }
  }
  // A new site in "Do it for me" mode.
  // (a site the person named in the task is what they asked for: no extra yes; what happens on it still asks)
  if (s.action.type === 'open' && s.action.url && r.mode === 'auto' && hostOf(s.action.url) !== hostOf(r.screen.url)) {
    const host = hostOf(s.action.url).toLowerCase().replace(/^www\./, '');
    const named = hostsInTask(r.task).some((h) => h === host) || (r.recent || []).some((h) => h.url && hostOf(h.url).toLowerCase().replace(/^www\./, '') === host);
    if (!named) { s.confirm = true; s.reason = s.reason || 'It opens a new site.'; }
  }
  // Show me never acts, so a yes is not needed there: the person presses the thing themselves. But they are warned.
  if (r.mode === 'show') {
    if (s.confirm && s.reason && !/careful/i.test(s.say)) s.say = clip(`${s.say} Careful: ${s.reason.charAt(0).toLowerCase()}${s.reason.slice(1)}`, SAY_MAX + 60);
    s.confirm = false; delete s.reason;
  }
  return s;
}

// ---------- providers ----------
function textProviders(providers) { return providers.filter((p) => p && p.url && p.key); }
function visionProviders(providers) {
  const out = [];
  const groq = providers.find((p) => p.name === 'Groq'); if (groq) out.push({ ...groq, model: VISION.groq, extra: { max_tokens: 400 } });
  const ds = providers.find((p) => p.name === 'DeepSeek'); if (ds) out.push({ ...ds, model: VISION.deepseek, extra: { thinking: { type: 'disabled' }, max_tokens: 400 } });
  return out;
}

// A provider that answered 429 (busy) is skipped for a short while, so each step does not wait for it again.
const cooling = new Map();
export const COOL_MS = 20_000;
async function askModel(ctx, list, messages, timeoutMs, maxTokens = 600) {
  let lastErr = null;
  const now = Date.now();
  const ready = list.filter((p) => !(cooling.get(`${p.name}/${p.model}`) > now));
  for (const p of ready.length ? ready : list) {
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeoutMs);
    let text = '';
    try {
      await ctx.streamProvider({ ...p, extra: { ...p.extra, max_tokens: maxTokens > 600 ? maxTokens : Math.min(p.extra?.max_tokens || 600, 600) } }, messages, ac.signal, (d) => { text += d; if (text.length > 6000 + (maxTokens > 600 ? maxTokens * 4 : 0)) ac.abort(); });
      return { text, provider: p.name, model: p.model };
    } catch (e) {
      lastErr = e;
      const m = /HTTP (\d{3})/.exec(String(e?.message ?? ''));
      track('provider_error', { provider: p.name, status: m ? Number(m[1]) : ac.signal.aborted ? 'timeout' : 'network', route: ctx.route });
      if (/HTTP 429/.test(String(e?.message))) cooling.set(`${p.name}/${p.model}`, Date.now() + COOL_MS); console.log(`[helper] ${p.name} ${p.model} failed: ${ac.signal.aborted ? 'timeout' : String(e?.message || e).slice(0, 80)}`); } finally { clearTimeout(timer); }
  }
  throw lastErr || new Error('no provider');
}

/** One step: model call, validate, one retry, then a plain "ask" if it still fails. */
export async function decideStep(ctx, r) {
  const vision = !!r.image;
  const list = vision ? visionProviders(ctx.providers) : textProviders(ctx.providers);
  if (!list.length) return { status: 503, body: { error: 'The helper is not set up on this server.' } };
  const messages = buildMessages(r, { vision });
  let tries = 0, last = null;
  while (tries < 2) {
    tries++;
    let reply;
    try { reply = await askModel(ctx, list, messages, vision ? 15000 : 12000); } catch { break; }
    const raw = parseStep(reply.text);
    const v = validateStep(raw, r, { vision });
    if (v.step) {
      const step = applyRules(v.step, r);
      const then = batchSteps(raw, step, r, { vision });
      return { status: 200, body: { ...step, ...(then.length ? { then } : {}), provider: reply.provider, tries } };
    }
    last = v.error;
    messages.push({ role: 'assistant', content: reply.text.slice(0, 1500) }, { role: 'user', content: `That answer was not usable (${last}). Reply again with one JSON object, using only ids from the list.` });
  }
  return { status: 200, body: { say: 'I am not sure what to do next. Can you tell me more about what you want?', action: { type: 'ask' }, confirm: false, reason: last || 'no answer', tries } };
}

// ---------- Teach me (APP_CONTRACT.md Version 4): a lesson about one app ----------
// The planner never chooses an action here: a lesson only names parts of the screen, what to say about them, and
// what the PERSON does in practice. Sabi never clicks or types in Teach me (decided in the engine, in code).
export const LESSON_KINDS = ['plan', 'ask', 'what', 'map'];
export const MAP_MAX = 40;
export const TOUR_MIN = 5, TOUR_MAX = 9, PRACTICE_MIN = 3, PRACTICE_MAX = 7;
const LESSON_SAY_MAX = 420;
const CELL = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
const SECRET_WORDS = /\b(password|passcode|pin|card number|credit card|debit card|cvv|cvc|bvn|one[- ]time code|otp)\b/i;
// G4 (4 Dec 2026): where a thing is, in words, is written by the ENGINE from the rectangles it sees ("between Home
// and Layout"), never by a model. The owner's lesson said "between the Format and Data tabs": there was no Format tab.
// These phrases put a thing somewhere; a sentence that uses one is cut before it, or dropped.
const PLACE_PHRASE = /\b(?:between\b|next to\b|beside\b|alongside\b|(?:right |just )?(?:above|below|under(?:neath)?|beneath|over)\s+the\b|(?:at|on|in|to|near|towards?|along|across)\s+the\s+(?:very\s+|far\s+)?(?:top|bottom|left|right|middle|centre|center|corner|side|edge|upper|lower)\b|(?:top|bottom|upper|lower)[- ](?:left|right)\b|(?:left|right)[- ]hand\b|(?<!\b(?:you|we|i|they)\s)(?:is|are|sits|lies|sit|lie|appears?)\s+(?:on|in|at|under|above|below|near|beside|next to|between|inside|within)\b(?!\s+(?:the\s+)?cells?\b|\s+\$?[A-Z]{1,3}\$?\d)|(?:you can|you will|you'll) (?:find|see) (?:it|them)\b)/i;
const SENTENCE_START = /^(?:it|it's|its|they|they're|this|these|you can find|you will find|look|find it)\b/i;
/** Takes the model's own place words out of a sentence list (G4). Returns the text without them. */
export function stripPlaces(text) {
  const out = [];
  for (const sent of String(text || '').split(/(?<=[.!?])\s+/)) {
    const m = PLACE_PHRASE.exec(sent);
    if (!m) { out.push(sent); continue; }
    if (SENTENCE_START.test(sent.trim())) continue;
    const before = sent.slice(0, m.index).replace(/[\s,;:–-]+$/, '').replace(/\b(?:which|that|it|and)$/i, '').replace(/[\s,;:–-]+$/, '').trim();
    const n = before.split(/\s+/).filter(Boolean).length;
    // a sentence cut in the middle ("You use it when you want your numbers to") is dropped, not shown broken
    if (/\b(?:to|the|a|an|on|in|at|of|for|with|your|their|its|and|or|be|is|are|from|into|by|up|down)$/i.test(before)) continue;
    // what is left must still say something ("Click the cell A1"), not just name the thing ("The Insert tab")
    if (n >= 2 && !(n <= 4 && /^(?:the|a|an|this|that|your)\b/i.test(before))) out.push(/[.!?]$/.test(before) ? before : `${before}.`);
  }
  return out.join(' ').trim();
}
// "the Format tab", "the Formatting toolbar", "Click "Bold"": the parts a sentence names (G4: only parts on the screen)
const NAMED_PART = /\bthe\s+((?:[A-Z][\w&+-]*\s){1,4}?)(tab|menu|button|toolbar|tool bar|bar|box|group|panel|key|icon|sidebar)s?\b|["“]([^"”]{2,40})["”]/g;
// kinds of bars a model names from its memory of the classic layouts: only when the screen has one
const GENERIC_PARTS = [[/\bmenu ?bar\b/i, /menu/i, 'menu bar'], [/\b(?:formatting|standard) toolbar\b/i, /formatting|standard/i, 'toolbar'], [/\bribbon\b/i, /ribbon|tabs?\b/i, 'ribbon']];
/** Names of parts in `text` that are not among `known` (names, and roles, on the screen map), compared loosely. */
export function unknownParts(text, known, roles = []) {
  const ks = known.map((k) => String(k || '').toLowerCase()).filter(Boolean);
  const has = (n) => { const x = n.toLowerCase().trim(); return ks.some((k) => k === x || k.includes(x) || x.includes(k)); };
  const out = [];
  for (const [re, ok, label] of GENERIC_PARTS) if (re.test(String(text || '')) && !ks.some((k) => ok.test(k)) && !roles.some((r) => ok.test(r))) out.push(label);
  for (const m of String(text || '').matchAll(NAMED_PART)) {
    const name = (m[1] ? `${m[1].trim()}` : m[3] || '').trim();
    const full = m[1] ? `${m[1].trim()} ${m[2]}` : name;
    if (!name || CELL.test(name.toUpperCase()) || /^=/.test(name) || /^\d/.test(name)) continue;
    if (!has(name) && !has(full)) out.push(full);
  }
  return [...new Set(out)];
}

const LESSON_RULES = `You are Sabi, a kind teacher. You teach one person how to use ONE app on their computer, the way a good teacher would stand beside them: you point at a part of the screen, say what it is, what it is for and when to use it, then let THEM try. Sabi NEVER clicks or types for the person in a lesson. Answer with ONE JSON object and nothing else.
How to speak (very important):
- Plain, literal, simple English that an everyday Nigerian learner understands. Short sentences. No slang, no idioms, no markdown.
- No jargon. When you must use an app word (cell, formula, toolbar, menu), say what it means in the same sentence: "A cell is one small box in the grid."
- Every "say" is 1 to 4 short sentences: what it is, what it is for, when you use it.
- NEVER say where a thing is on the screen (no "at the top", "on the left", "between", "next to", "under", "on the menu bar"). Sabi adds where it is itself, from what it really sees, and draws a ring around it.
- Only name parts that are in THINGS ON THE SCREEN, with the names they have there. This person's app may look different from the usual one: never name a tab, menu, button or bar that is not in the list.
- Talk to the person as "you". Be warm, never silly.`;

const PLAN_TEXT = `Make the lesson plan:
{"title": "App: what the person wants, in a few words", "tour": [{"name": "short name of the part", "ids": ["id", ...], "where": "", "say": "..."}], "practice": [{"name": "...", "ids": [], "cell": "", "where": "", "say": "...", "expect": {...}}], "recap": "2 or 3 short lines"}
TOUR: ${TOUR_MIN} to ${TOUR_MAX} parts of the app that are REALLY on the screen now (from THINGS ON THE SCREEN), the ones a beginner needs for the TASK first. Walk the screen the way a teacher would: from the top to the bottom, and from left to right. For a bar or a group (the menu bar, a toolbar, a row of tabs, a group of buttons, the grid, the status bar) give the id of the bar or group itself when the list has it (roles menubar, toolbar, statusbar, grid, tablist, group, area), else the ids of all its parts (for a row of tabs: the id of every tab). Things marked "words seen on the screen" or "seen in the picture" are real too: use them. Cover what the person SEES, from the top: when the list has a row of tabs (role tabs) or groups of buttons (role group), the row of tabs and the groups are parts of the tour (one part each), before the boxes, the grid and the bars under them. When the screen has many parts, use 7 to 9. Every part needs "ids" from the list. Never invent a part.
PRACTICE: ${PRACTICE_MIN} to ${PRACTICE_MAX} small steps that the PERSON does, toward what the TASK asks (for "do some calculation" in a spreadsheet: click a cell, type a number and press Enter, click the next cell, type another number and press Enter, click a third cell, type a sum like =A1+A2 and press Enter, see the answer). One thing per step (typing and then pressing Enter is one step). "say" tells them exactly what to do (Sabi says where). Give the id of the thing they press in "ids" (from the list), so Sabi can draw around it. In a spreadsheet, put the cell's address in "cell" (for example "A1") instead of ids. Give "expect", what Sabi will see when they did it, with exactly ONE of:
  {"active": "A1"}  the cell with the cursor is now A1 (after clicking a cell)
  {"cell": {"address": "A3", "value": "12"}}  that cell now shows this (after typing and pressing Enter; for a sum give the answer it will show)
  {"appears": "exact name from the list"} or {"disappears": "exact name"} or {"value": {"name": "exact name", "equals": "text"}}
Never a practice step that sends, posts, pays, buys, deletes, installs or signs out, and never one that types a password or card number.
RECAP: 2 or 3 short lines that remind them what they learned.
If APP is empty (the person did not name one), answer only {"app": "exact name from APPS"} for the app this lesson needs, or {"answer": "..."} in plain words when no app is needed.`;

const ASK_TEXT = `The person asked a question in the middle of the lesson. Answer it in "say" (1 to 4 short sentences, same plain words), about the PART SHOWN NOW, the THING THEY PICKED, or the app in general. When the answer is a part of the screen, give its id in "ids" (from the list), or a spreadsheet "cell"; Sabi draws a ring there and says where it is. Answer: {"say": "...", "ids": [], "cell": ""}. If the question is not about this app or computer use, answer kindly in one sentence and bring them back to the lesson.`;
const ASK_FOUND_TEXT = `The person asked about THE THING below, which IS on their screen (Sabi found it and rings it). Say what it is and what it is for, and how to use it, in "say" (1 to 3 short sentences). Do not say where it is. Answer: {"say": "..."}.`;
const ASK_MISSING_TEXT = `The person asked about a part that Sabi CANNOT SEE on their screen now (MISSING below). Their app may use a different layout. Do not pretend it is there and do not say where it is on their screen. If you know FOR SURE how that thing is usually opened in this app, say it in ONE short sentence that starts with "Usually," (for example: "Usually, the Format menu is in the menu bar of the classic layout."). If you are not sure, leave it empty. Answer: {"usually": ""}.`;

const WHAT_TEXT = `The person clicked on a thing in the app to ask "What is this? What is it for? How do I use it?". THE THING is described below (and/or marked with a red ring in the picture). Answer: {"name": "a short name for it", "say": "..."}. "say" (1 to 4 short sentences): what it is, what it is for, how and when to use it, in the context of the app and of what the person wants to learn. Do not say where it is. With a picture: name the marked thing ITSELF (what its icon or words show), not a thing next to it and not another thing from the list. If you cannot tell what it is, say so plainly and describe what it looks like.`;

const MAP_TEXT = `You look at a picture of ONE app window. List the parts a teacher would point at that are NOT already in KNOWN (below): a row of tabs (each tab), named groups of buttons (use the group's name as printed under or above it), big areas (a ribbon, a toolbar, a sidebar, a document or sheet area), and buttons or boxes that show only an icon (name them by what they do, the way the app names them, for example "Bold" or "Save"). Use words exactly as printed on the screen. Never list a thing you cannot see in the picture. At most ${MAP_MAX} items.
Answer: {"items": [{"name": "...", "kind": "tab|button|group|area|box", "box": [x1, y1, x2, y2]}]} with positions on a 0 to 1000 scale across the picture (0,0 top-left, 1000,1000 bottom-right), the tightest box around each thing.`;

function cleanSay(t, max = LESSON_SAY_MAX) {
  return clip(String(t ?? '').replace(/[*_#`>]/g, ''), max);
}
const cleanIds = (ids, known) => [...new Set((Array.isArray(ids) ? ids : ids != null ? [ids] : []).map((x) => String(x)).filter((x) => known.has(x)))].slice(0, 30);
const cleanCell = (c) => { const v = String(c ?? '').trim().toUpperCase().replace(/\$/g, ''); return CELL.test(v) ? v : ''; };

/** The request for a lesson call. Shares the screen cleaning (and its password/card rules) with the step route. */
export function cleanLessonRequest(body) {
  if (!body || typeof body !== 'object') return { error: 'That request could not be read.' };
  const kind = LESSON_KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) return { error: 'Say what kind of lesson call this is.' };
  const base = cleanRequest({ ...body, mode: 'show', surface: 'desktop', withPicture: body.withPicture === true || body.kind === 'map' });
  if (base.error) return base;
  const r = { ...base.req, kind, app: clip(body.app, 60) };
  if (kind === 'ask') { r.question = clip(body.question, 300); if (!r.question) return { error: 'Say what you want to know.' }; }
  // ask about one named thing: the engine found it on the map (found) or could not (missing)
  const fd = body.found && typeof body.found === 'object' ? body.found : null;
  r.found = fd && clip(fd.name, 80) ? { id: clip(fd.id, 16), name: clip(fd.name, 80), role: clip(fd.role, 30) } : null;
  r.missing = clip(body.missing, 80) || null;
  if (kind === 'map') {
    if (!r.image) return { error: 'The picture of the app window is missing.' };
    const w = Math.round(Number(body.w)), h = Math.round(Number(body.h));
    if (!(w > 0 && w <= 4096 && h > 0 && h <= 4096)) return { error: 'The picture size is missing.' };
    r.pic = { w, h };
  }
  const part = body.part && typeof body.part === 'object' ? { name: clip(body.part.name, 60), say: clip(body.part.say, 300) } : null;
  r.part = part && part.name ? part : null;
  const pk = body.picked && typeof body.picked === 'object' ? body.picked : null;
  r.picked = pk ? { name: clip(pk.name, 80), role: clip(pk.role, 30), in: (Array.isArray(pk.in) ? pk.in : []).slice(0, 4).map((x) => clip(x, 40)).filter(Boolean), desc: clip(pk.desc, 80), value: SECRET_WORDS.test(String(pk.name || '')) ? '' : clip(pk.value, 60), where: clip(pk.where, 180) } : null;
  if (kind === 'what' && !r.picked && !r.image) return { error: 'Say what the person clicked.' };
  return { req: r };
}

export function lessonMessages(r, { vision = false } = {}) {
  if (r.kind === 'map') {
    const known = r.screen.elements.map((e) => `"${e.name}"`).join(', ');
    const user = `APP: ${r.app || r.screen.app}\nKNOWN (already found, do not list again): ${known || '(nothing)'}\nThe picture is ${r.pic.w} x ${r.pic.h} pixels.\nReply with the JSON object only.`;
    return [{ role: 'system', content: MAP_TEXT }, { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${r.image}` } }] }];
  }
  const text = r.kind === 'plan' ? PLAN_TEXT : r.kind === 'what' ? WHAT_TEXT : r.missing ? ASK_MISSING_TEXT : r.found ? ASK_FOUND_TEXT : ASK_TEXT;
  const sys = [LESSON_RULES, text, LEVEL_TEXT[r.level]].filter(Boolean).join('\n\n');
  const now = r.screen.sees ? `NOW: ${r.screen.sees}.\n` : '';
  // "What is this?" with a close-up: the picture and the code-written context only. A long list of names pulls the
  // model to a name from the list (live, 4 Dec 2026: the Bold icon was named "Font Name box")
  const things = r.kind === 'what' && vision && r.image ? '(look at the marked thing in the picture)' : elementLines(r.screen) || '(the list is empty)';
  let user = `TASK (what the person wants to learn): ${r.task}\nAPP: ${r.app || r.screen.app}, window "${r.screen.title}"\nTODAY: ${r.today}\n${now}\nTHINGS ON THE SCREEN (id role "name", place):\n${things}`;
  if (r.kind === 'plan') {
    const seen = seenFirst(r.screen.elements);
    if (seen.length) user += `\n\nSEEN FIRST (the person sees these at the top: each one is a part of the tour): ${seen.map((e) => `${e.id} ${e.role} "${e.name}"`).join('; ')}`;
  }
  if (r.part) user += `\n\nPART SHOWN NOW: ${r.part.name}. Sabi said: ${r.part.say}`;
  if (r.picked) user += `\n\nTHE THING ${r.kind === 'what' ? 'THEY CLICKED' : 'THEY PICKED LAST'}: ${[r.picked.role, r.picked.name ? `"${r.picked.name}"` : '', r.picked.desc ? `(${r.picked.desc})` : '', r.picked.in.length ? `inside ${r.picked.in.join(' > ')}` : '', r.picked.value ? `showing "${r.picked.value}"` : '', r.picked.where].filter(Boolean).join(' ')}`;
  if (r.kind === 'ask') user += `\n\nQUESTION: ${r.question}`;
  if (r.found) user += `\n\nTHE THING: ${r.found.role} "${r.found.name}"${r.found.id ? ` (id ${r.found.id})` : ''}`;
  if (r.missing) user += `\n\nMISSING (not on the screen now): ${r.missing}`;
  if (!r.app && !r.screen.elements.length && r.apps?.length) user += `\n\nAPPS on this computer: ${r.apps.join(', ')}.`;
  if (r.history.length) user += `\n\nLESSON SO FAR:\n${r.history.map((h, i) => `${i + 1}. ${h.say}${h.result ? ` (${h.result})` : ''}`).join('\n')}`;
  if (vision) user += `\n\nA picture of the app window is attached (${r.screen.w || '?'} x ${r.screen.h || '?'} pixels).${r.kind === 'what' ? ' The red ring marks where the person clicked.' : ''}`;
  user += '\n\nReply with the JSON object only.';
  const content = vision && r.image ? [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${r.image}` } }] : user;
  return [{ role: 'system', content: sys }, { role: 'user', content }];
}

/** The always-ask and password rules for what a lesson tells the person to do (decided here, in code). */
function practiceRules(step, r) {
  const text = `${step.name} ${step.say}`;
  if (SECRET_WORDS.test(text) || CARD_LIKE.test(text)) return null;
  const hit = matchAskWord(step.say, r.askWords);
  if (hit && !/careful/i.test(step.say)) step.say = clip(`${step.say} Careful: ${(WHY[hit] || `it says "${hit}".`).replace(/^./, (c) => c.toLowerCase())}`, LESSON_SAY_MAX + 60);
  return step;
}

function cleanExpect(e, ids) {
  if (!e || typeof e !== 'object') return null;
  if (typeof e.active === 'string' && cleanCell(e.active)) return { active: cleanCell(e.active) };
  if (e.cell && typeof e.cell === 'object' && cleanCell(e.cell.address) && e.cell.value != null && String(e.cell.value).trim()) return { cell: { address: cleanCell(e.cell.address), value: clip(String(e.cell.value), 60) } };
  for (const k of ['appears', 'disappears']) if (typeof e[k] === 'string' && e[k].trim()) return { [k]: clip(e[k], 80) };
  if (e.value && typeof e.value.name === 'string' && typeof e.value.equals === 'string') return { value: { name: clip(e.value.name, 80), equals: clip(e.value.equals, 120) } };
  return null;
}

/** The row of tabs and the groups of buttons on the map (G6): what the person sees first in a ribbon interface. */
function seenFirst(elements) {
  return elements.filter((e) => e.role === 'tabs' || e.role === 'group').slice(0, 8);
}

/** Checks a lesson answer. Returns { lesson } / { answer } or { error } (the caller retries once). */
export function validateLesson(raw, r, { vision = false, lastTry = false } = {}) {
  if (!raw || typeof raw !== 'object') return { error: 'no json' };
  const known = new Set(r.screen.elements.map((e) => e.id));
  const roles = [...new Set(r.screen.elements.map((e) => e.role))];
  const names = r.screen.elements.map((e) => e.name).concat(r.found ? [r.found.name] : [], r.picked?.name ? [r.picked.name] : [], r.part?.name ? [r.part.name] : []);
  const place = (o) => {
    const ids = cleanIds(o.ids ?? o.id ?? o.target, known);
    const cell = cleanCell(o.cell);
    return { ids, ...(cell ? { cell } : {}) };
  };
  // G4: the model's own place words go; a part it names must be on the screen map (one retry, then the sentence goes)
  const grounded = (t, final = lastTry) => {
    const say = stripPlaces(cleanSay(t));
    const bad = unknownParts(say, names, roles);
    if (!bad.length) return { say };
    if (!final) return { error: `it names ${bad.map((b) => `"${b}"`).join(', ')}, which ${bad.length > 1 ? 'are' : 'is'} not on the screen. Name only things from the list` };
    return { say: say.split(/(?<=[.!?])\s+/).filter((sent) => !unknownParts(sent, names, roles).length).join(' ').trim() };
  };
  if (r.kind === 'map') {
    const items = [];
    for (const it of Array.isArray(raw.items) ? raw.items.slice(0, MAP_MAX + 10) : []) {
      if (!it || typeof it !== 'object') continue;
      const name = clip(it.name, 60).replace(/[*_#`>]/g, '');
      if (!name || SECRET_WORDS.test(name)) continue;
      const kind = ['tab', 'button', 'group', 'area', 'box'].includes(it.kind) ? it.kind : 'button';
      const box = parseBox(JSON.stringify({ found: true, box: it.box }), r.pic.w, r.pic.h, 'norm1000');
      if (!box || box.w < 4 || box.h < 4) continue;
      items.push({ name, kind, box });
      if (items.length >= MAP_MAX) break;
    }
    return { lesson: { items } };
  }
  if (r.kind === 'ask') {
    if (r.missing) {
      // a "usually" sentence may say where a thing usually is (another layout), never that it is on this screen
      let usually = cleanSay(raw.usually ?? raw.say ?? '', 200);
      if (/\b(?:your screen|this screen|on (?:the|their) screen|right here|here on|this window|you can see it|is there now)\b/i.test(usually)) usually = '';
      if (usually && !/^usually\b/i.test(usually)) usually = `Usually, ${usually.charAt(0).toLowerCase()}${usually.slice(1)}`;
      return { lesson: { usually: usually.split(/(?<=[.!?])\s+/)[0] || '' } };
    }
    // ids that are not on the map are refused (G4), not quietly dropped: the answer would point at nothing
    const asked = (Array.isArray(raw.ids) ? raw.ids : raw.ids != null ? [raw.ids] : []).map(String);
    if (asked.some((id) => !known.has(id))) {
      if (!lastTry) return { error: `ids ${asked.filter((id) => !known.has(id)).join(', ')} are not in the list` };
    }
    const g = grounded(raw.say);
    if (g.error) return g;
    if (!g.say) return { error: 'nothing to say' };
    return { lesson: { say: g.say, ...place(raw) } };
  }
  if (r.kind === 'what') {
    const g = grounded(raw.say);
    if (g.error) return g;
    if (!g.say) return { error: 'nothing to say' };
    return { lesson: { name: stripPlaces(clip(raw.name, 60)) || 'This part', say: g.say } };
  }
  if (!r.app && !r.screen.elements.length) {
    // no app named yet ("how do I make a folder?"): which app the lesson needs, or a plain answer in words
    const app = clip(raw.app, 60);
    const known = r.apps?.find((x) => x.toLowerCase() === app.toLowerCase());
    if (known) return { lesson: { app: known } };
    const answer = cleanAnswer(String(raw.answer ?? ''));
    if (answer) return { lesson: { answer } };
    return { error: 'give "app" (an exact name from APPS) or "answer"' };
  }
  const title = clip(raw.title, 80) || `${r.app || r.screen.app}: ${r.task}`.slice(0, 80);
  // a plan is not asked twice for one wrong name: sentences naming a part that is not on the screen are dropped
  const planSay = (t) => grounded(t, true).say;
  const tour = [];
  for (const p of Array.isArray(raw.tour) ? raw.tour.slice(0, TOUR_MAX + 3) : []) {
    if (!p || typeof p !== 'object') continue;
    let name = clip(p.name, 60);
    const say = planSay(p.say);
    if (!name || !say) continue;
    const at = place(p);
    // G4: a part must be on the screen map (its ids), or a spreadsheet cell; anything else is not on this screen
    if (!at.ids.length && !at.cell) continue;
    // its name as the screen shows it: a name from the model's memory ("Menu bar" for a row of tabs) is replaced
    if (unknownParts(`the ${name}`, names, roles).length || GENERIC_PARTS.some(([re, ok]) => re.test(name) && !roles.some((x) => ok.test(x)) && !names.some((x) => ok.test(String(x))))) {
      const els = at.ids.map((id) => r.screen.elements.find((e) => e.id === id)).filter(Boolean);
      name = els.every((e) => ['tab', 'tabs'].includes(e.role)) ? 'Tabs' : els.length === 1 ? clip(els[0].name, 60) : name;
    }
    if (tour.some((t) => t.name.toLowerCase() === name.toLowerCase())) continue;
    tour.push({ name, say, ...at });
    if (tour.length >= TOUR_MAX) break;
  }
  const practice = [];
  for (const p of Array.isArray(raw.practice) ? raw.practice.slice(0, PRACTICE_MAX + 3) : []) {
    if (!p || typeof p !== 'object') continue;
    const name = clip(p.name, 60), say = planSay(p.say);
    if (!name || !say) continue;
    const step = practiceRules({ name, say, ...place(p), expect: cleanExpect(p.expect, known) }, r);
    if (!step) continue;
    if (!step.expect) delete step.expect;
    practice.push(step);
    if (practice.length >= PRACTICE_MAX) break;
  }
  if (tour.length < Math.min(TOUR_MIN, 3)) return { error: `the tour needs ${TOUR_MIN} to ${TOUR_MAX} parts from the list` };
  // G6: the tour covers what the person sees first (the row of tabs, the groups), asked once more when it does not
  const seen = seenFirst(r.screen.elements);
  const used = new Set(tour.flatMap((t) => t.ids));
  const missed = seen.filter((e) => !used.has(e.id) && !(e.role === 'tabs' && r.screen.elements.filter((x) => x.role === 'tab' && used.has(x.id)).length >= 2));
  if (missed.length && !lastTry && (missed.some((e) => e.role === 'tabs') || missed.length > seen.filter((e) => e.role === 'group').length / 2)) return { error: `the tour leaves out what the person sees first: ${missed.map((e) => `${e.id} "${e.name}"`).join(', ')}` };
  if (practice.length < Math.min(PRACTICE_MIN, 2)) return { error: `practice needs ${PRACTICE_MIN} to ${PRACTICE_MAX} steps` };
  const recap = cleanAnswer(String(raw.recap ?? '')).split('\n').slice(0, 3).join('\n').slice(0, 400);
  return { lesson: { title, tour, practice, recap } };
}

export async function decideLesson(ctx, r) {
  const vision = !!r.image;
  const list = vision ? visionProviders(ctx.providers) : textProviders(ctx.providers);
  if (!list.length) return { status: 503, body: { error: 'The helper is not set up on this server.' } };
  const messages = lessonMessages(r, { vision });
  const maxTokens = r.kind === 'plan' ? 2600 : r.kind === 'map' ? 1800 : 700;
  let last = null;
  for (let tries = 1; tries <= 2; tries++) {
    let reply;
    try { reply = await askModel(ctx, list.map((p) => ({ ...p, extra: { ...p.extra, temperature: r.kind === 'map' ? 0 : 0.3 } })), messages, r.kind === 'plan' ? 40000 : r.kind === 'map' ? 25000 : 15000, maxTokens); } catch { break; }
    const v = validateLesson(parseStep(reply.text), r, { vision, lastTry: tries === 2 });
    if (v.lesson) return { status: 200, body: { ...v.lesson, provider: reply.provider, tries } };
    last = v.error;
    messages.push({ role: 'assistant', content: reply.text.slice(0, 3000) }, { role: 'user', content: `That answer was not usable (${last}). Reply again with one JSON object, using only ids from the list.` });
  }
  return { status: 502, body: { error: r.kind === 'plan' ? 'Sabi could not plan this lesson just now. Try again in a moment.' : r.kind === 'map' ? 'Sabi could not read the picture of the app just now.' : 'Sabi could not answer just now. Try again in a moment.', reason: last || 'no answer' } };
}

// ---------- locate: where is one thing in a picture ----------
// The engine asks twice (docs/design/COMPUTER_HELPER_REPORT.md, "Locate"): pass 1 on the whole picture gives a coarse
// box; the engine cuts a zoomed crop around it from the SAME frame and pass 2 gives the exact box in the crop.
// This route answers one pass. Boxes are returned in pixels of the picture that was sent.
export const LOCATE_FORMAT = process.env.SABI_LOCATE_FORMAT === 'pixels' ? 'pixels' : 'norm1000';
export function locateMessages({ target, w, h, pass, hint, others = [], format = LOCATE_FORMAT }) {
  const k = format === 'pixels' ? [1, 1] : [1000 / w, 1000 / h];
  const near = hint ? ` A first look put it at about [${[hint.x * k[0], hint.y * k[1], (hint.x + hint.w) * k[0], (hint.y + hint.h) * k[1]].map(Math.round).join(', ')}]: check that it is really the thing asked for (not a neighbour) and give its exact box.` : '';
  const scale = format === 'pixels' ? `pixel positions in THIS picture, which is ${w} x ${h} pixels` : 'positions on a 0 to 1000 scale across the picture (0,0 is the top-left corner, 1000,1000 the bottom-right corner)';
  const sys = `You find ONE thing in a picture of a computer screen and answer with ONE JSON object only.
Found: {"found": true, "box": [x1, y1, x2, y2]} using ${scale}. x1,y1 is the top-left corner and x2,y2 the bottom-right corner of the thing.
Use the tightest box around the whole thing (the whole button, box, icon or menu entry), not the space around it.
Not in the picture: {"found": false}.${pass === 2 ? `\nThis picture is a close-up cut from a bigger screen.${near}` : ''}`;
  const not = others.length ? `\nThe same window also has these other things. They are NOT the one to find: ${others.join('; ')}.` : '';
  return { sys, user: `Find: ${target}${not}` };
}
export function parseBox(text, w, h, format = LOCATE_FORMAT) {
  const o = parseStep(text);
  if (!o || o.found === false || !Array.isArray(o.box) || o.box.length < 4) return null;
  let [x1, y1, x2, y2] = o.box.slice(0, 4).map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  if (format !== 'pixels') { x1 = x1 * w / 1000; x2 = x2 * w / 1000; y1 = y1 * h / 1000; y2 = y2 * h / 1000; }
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  x1 = Math.max(0, Math.min(w, x1)); x2 = Math.max(0, Math.min(w, x2)); y1 = Math.max(0, Math.min(h, y1)); y2 = Math.max(0, Math.min(h, y2));
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return { x: Math.round(x1 * 10) / 10, y: Math.round(y1 * 10) / 10, w: Math.round((x2 - x1) * 10) / 10, h: Math.round((y2 - y1) * 10) / 10 };
}
export function cleanLocate(body) {
  if (!body || typeof body !== 'object') return { error: 'That request could not be read.' };
  const target = clip(body.target, 120);
  if (!target) return { error: 'Say what to find.' };
  const w = Math.round(Number(body.w)), h = Math.round(Number(body.h));
  if (!(w > 0 && w <= 4096 && h > 0 && h <= 4096)) return { error: 'The picture size is missing.' };
  if (typeof body.image !== 'string') return { error: 'The picture is missing.' };
  const b64 = body.image.replace(/^data:image\/jpeg;base64,/, '');
  if (b64.length > IMAGE_LIMIT || !/^[A-Za-z0-9+/=]+$/.test(b64)) return { error: 'The picture of the screen is too big.' };
  const hb = body.hint && typeof body.hint === 'object' ? ['x', 'y', 'w', 'h'].map((key) => Number(body.hint[key])) : null;
  const hint = hb && hb.every(Number.isFinite) && hb[2] > 0 && hb[3] > 0 ? { x: hb[0], y: hb[1], w: hb[2], h: hb[3] } : null;
  const others = (Array.isArray(body.others) ? body.others : []).slice(0, 30).map((o) => clip(o, 40)).filter(Boolean);
  return { req: { target, w, h, image: b64, pass: body.pass === 2 ? 2 : 1, hint, others, taskId: clip(body.taskId, 40), format: ['pixels', 'norm1000'].includes(body.format) ? body.format : LOCATE_FORMAT } };
}
/** One locate pass. Fast fallback: Groq first (about 1.3 s), DeepSeek when Groq is busy (429) or slow. */
export async function locateOnce(ctx, r) {
  const list = visionProviders(ctx.providers);
  if (!list.length) return { status: 503, body: { error: 'The helper is not set up on this server.' } };
  const { sys, user } = locateMessages(r);
  const messages = [{ role: 'system', content: sys }, { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${r.image}` } }] }];
  const t0 = Date.now();
  let reply;
  try { reply = await askModel(ctx, list.map((p) => ({ ...p, extra: { ...p.extra, max_tokens: 120, temperature: 0 } })), messages, 8000); } catch { return { status: 502, body: { error: 'Sabi could not look at the picture just now.' } }; }
  const box = parseBox(reply.text, r.w, r.h, r.format);
  return { status: 200, body: { box, pass: r.pass, provider: reply.provider, ms: Date.now() - t0 } };
}

// ---------- tasks, limits, route ----------
const tasks = new Map();   // taskId -> { steps, at }
const windows = new Map(); // client -> { until, n }
export const __test = { reset() { tasks.clear(); windows.clear(); cooling.clear(); }, tasks, cooling };

function rateLimited(key, now) {
  if (windows.size > 2000) for (const [k, v] of windows) if (v.until <= now) windows.delete(k);
  let w = windows.get(key); if (!w || w.until <= now) { w = { until: now + RATE.windowMs, n: 0 }; windows.set(key, w); }
  w.n++;
  return w.n > RATE.max;
}

/** Handle /api/helper/* requests. Returns true when answered here. */
export async function helperRoutes(req, res, url, ctx) {
  if (url.pathname !== '/api/helper/step' && url.pathname !== '/api/helper/locate' && url.pathname !== '/api/helper/lesson') return false;
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'POST') { json(405, { error: 'Use POST.' }); return true; }
  // Same-origin like the other POST routes. The desktop helper calls from Node and sends no Origin.
  const origin = req.headers.origin;
  if (origin) { let host = ''; try { host = new URL(String(origin)).host; } catch { /* bad origin */ } if (host !== req.headers.host) { json(403, { error: 'Use the Sabi helper app.' }); return true; } }
  const now = Date.now();
  const client = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'visitor').split(',')[0];
  if (rateLimited(client, now)) { json(429, { error: 'Too many steps in a short time. Wait a minute and try again.' }); return true; }
  let body;
  try { body = await ctx.readJson(req, BODY_LIMIT); } catch (e) { json(e.message === 'too large' ? 413 : 400, { error: e.message === 'too large' ? 'That request is too big.' : 'That request could not be read.' }); return true; }
  if (url.pathname === '/api/helper/locate') {
    // Part of a running task: only for a task id this server gave out (so it costs no extra class credit).
    const c = cleanLocate(body);
    if (c.error) { json(400, { error: c.error }); return true; }
    const task = c.req.taskId && tasks.get(c.req.taskId);
    if (!task) { json(403, { error: 'Start a task first.' }); return true; }
    task.at = now;
    const t0 = Date.now();
    const out = await locateOnce(ctx, c.req);
    track('helper_locate', { ok: out.status === 200, ms: Date.now() - t0, provider: out.body.provider || 'none' });
    console.log(`[helper] locate pass ${c.req.pass} ${out.body.box ? 'found' : 'not found'} ${out.body.provider || '-'} ${out.body.ms ?? '-'} ms`);
    json(out.status, out.body);
    return true;
  }
  if (body && body.screen && JSON.stringify(body.screen).length > SCREEN_LIMIT) { json(413, { error: 'The screen list is too long.' }); return true; }
  if (url.pathname === '/api/helper/lesson') {
    // Teach me. The plan starts a task (one class credit, like a new step task); questions and "what is this?"
    // belong to a task this server gave out and cost nothing more.
    const c = cleanLessonRequest(body);
    if (c.error) { json(400, { error: c.error }); return true; }
    let taskId = c.req.taskId;
    let task = taskId && tasks.get(taskId);
    if (!task) {
      // the lesson's task starts with its plan, or with the picture of the app that comes before the plan (map)
      if (c.req.kind !== 'plan' && c.req.kind !== 'map') { json(403, { error: 'Start a lesson first.' }); return true; }
      const paid = await ctx.chargeForClass(req, res, { topic: 'Computer lesson: ' + c.req.task, followUp: false });
      if (!paid.ok) return true;
      taskId = randomBytes(12).toString('base64url');
      task = { steps: 0, at: now };
      tasks.set(taskId, task);
      if (tasks.size > 5000) tasks.delete(tasks.keys().next().value);
    }
    task.at = now;
    if (task.steps >= MAX_STEPS * 4) { json(429, { error: 'That lesson has had a lot of questions. Start it again to go on.' }); return true; }
    task.steps++;
    const t0 = Date.now();
    const out = await decideLesson(ctx, c.req);
    if (out.status !== 200) task.steps--;
    track('helper_lesson', { ok: out.status === 200, ms: Date.now() - t0, provider: out.body.provider || 'none', kind: c.req.kind });
    console.log(`[helper] lesson ${c.req.kind} ${out.status} ${out.body.provider || '-'} ${Date.now() - t0} ms`);
    json(out.status, { ...out.body, taskId, ms: Date.now() - t0 });
    return true;
  }
  const c = cleanRequest(body);
  if (c.error) { json(400, { error: c.error }); return true; }
  const r = c.req;
  for (const [k, t] of tasks) if (now - t.at > TASK_TTL) tasks.delete(k);
  let task = r.taskId && tasks.get(r.taskId);
  let taskId = r.taskId;
  if (!task) {
    // A new task spends one class credit. chargeForClass answers 402 itself when none are left.
    const paid = await ctx.chargeForClass(req, res, { topic: 'Computer help: ' + r.task, followUp: false });
    if (!paid.ok) return true;
    taskId = randomBytes(12).toString('base64url');
    task = { steps: 0, at: now };
    tasks.set(taskId, task);
    if (tasks.size > 5000) tasks.delete(tasks.keys().next().value);
  } else {
    await ctx.chargeForClass(req, res, { topic: 'Computer help: ' + r.task, followUp: true });
  }
  task.at = now;
  if (task.steps >= MAX_STEPS) {
    json(200, { say: `That was ${MAX_STEPS} steps. I stop here so nothing goes wrong. You can start the task again to go on.`, action: { type: 'ask' }, confirm: false, reason: 'step limit', taskId, step: task.steps, limit: true });
    return true;
  }
  task.steps++;
  const t0 = Date.now();
  const out = await decideStep(ctx, r);
  track('helper_step', { ok: out.status === 200, ms: Date.now() - t0, provider: out.body.provider || 'none', steps: task.steps });
  if (out.status !== 200) { task.steps--; json(out.status, out.body); return true; }
  console.log(`[helper] step ${task.steps} ${r.mode} ${r.surface} ${out.body.action.type}${out.body.confirm ? ' confirm' : ''} ${out.body.provider || '-'} ${Date.now() - t0} ms`);
  json(200, { ...out.body, taskId, step: task.steps, ms: Date.now() - t0 });
  return true;
}
