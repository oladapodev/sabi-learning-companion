/** Declarative teaching scenes, never executable model HTML or arbitrary pixel coordinates. */
import { BRAND_IDS, VISUAL_IDS, MOTION_IDS, safeMediaUrl } from './assets.mjs';
import { FIELD_IDS } from './fields.mjs';
import { drawId, VISUAL_TO_DRAW } from './drawings.mjs';
const text = (v, n = 120) => typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '';
const id = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,28}$/.test(v);
const ICON_IDS = ['file','folder','database','server','cloud','browser','user','code','mail','image','layers','cpu','git','leaf','sun','book','shield'];

/* ------------------------------------------------------------------------------------------------
 * Legacy scene format (one complete diagram per beat). Still read for classes saved before the
 * chapter board existed, and accepted from old streams. New classes use class beats (below).
 * ---------------------------------------------------------------------------------------------- */
export function validateDiagram(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) return null;
  const nodes = []; const seen = new Set(); const cells = new Set();
  for (const n of raw.nodes.slice(0, 12)) {
    if (!n || !id(n.id) || seen.has(n.id) || !text(n.label, 55)) continue;
    let column = Math.min(3, Math.max(0, Math.floor(Number(n.column) || 0)));
    let row = Math.min(2, Math.max(0, Math.floor(Number(n.row) || 0)));
    if (cells.has(`${column}:${row}`)) {
      const free = Array.from({length:12},(_,i)=>({column:i%4,row:Math.floor(i/4)})).find(p=>!cells.has(`${p.column}:${p.row}`));
      if (!free) break; column=free.column;row=free.row;
    }
    cells.add(`${column}:${row}`);seen.add(n.id);
    const code = typeof n.code === 'string' ? n.code.replace(/[\u0000-\u0008\u000b-\u001f]/g,'').slice(0,420).split('\n').slice(0,7).map(line=>line.slice(0,46)).join('\n') : '';
    nodes.push({id:n.id,label:text(n.label,55),detail:text(n.detail,100),column,row,shape:['card','circle','file','commit'].includes(n.shape)?n.shape:'card',tone:['primary','blue','amber','red','brown'].includes(n.tone)?n.tone:'blue',icon:ICON_IDS.includes(n.icon)?n.icon:null,brand:BRAND_IDS.includes(n.brand)?n.brand:null,visual:VISUAL_IDS.includes(n.visual)?n.visual:null,motion:MOTION_IDS.includes(n.motion)?n.motion:null,code,step:Number.isInteger(n.step)&&n.step>0&&n.step<=12?n.step:null});
  }
  if (!nodes.length) return null;
  const edges = (Array.isArray(raw.edges)?raw.edges:[]).slice(0,16).filter(e=>e&&seen.has(e.from)&&seen.has(e.to)&&e.from!==e.to).map(e=>({from:e.from,to:e.to,label:text(e.label,36),tone:['primary','blue','red','amber'].includes(e.tone)?e.tone:'ink'}));
  const groups=(Array.isArray(raw.groups)?raw.groups:[]).slice(0,4).filter(g=>g&&id(g.id)&&text(g.label)&&Array.isArray(g.members)).map(g=>({id:g.id,label:text(g.label,50),members:g.members.filter(m=>seen.has(m)).slice(0,12)})).filter(g=>g.members.length);
  return {title:text(raw.title,75),subtitle:text(raw.subtitle,110),nodes,edges,groups,focus:seen.has(raw.focus)?raw.focus:null,takeaway:text(raw.takeaway,120)};
}

/* ------------------------------------------------------------------------------------------------
 * Class beats (open board). A class is a few scenes flowing down an open board. A scene has a
 * heading written on the canvas (one *key word* marked with asterisks) and a few bold blocks.
 * Every beat ADDS blocks to the current scene, or asks the check. The model never sends
 * coordinates, URLs or markup. Pictures are found by the server from a search phrase and
 * attached as `media` (Wikimedia hosts only). Old saved classes (card/step/panel/notes) still load.
 * ---------------------------------------------------------------------------------------------- */
export const TONES = ['blue','green','yellow','red','violet','pink','cyan','orange','gray'];
export const NODE_KINDS = ['point','person','image','draw','diagram','chart','pie','line','sum','stat','table','list','code','recap'];
/** Kinds that are something to look at (drawn first and large in a scene). */
export const VISUAL_KINDS = ['image','draw','diagram','chart','pie','line'];
/** Kinds that are the main thing of a scene: full width on top, the written points under them as plain lines. */
export const MAIN_KINDS = ['diagram','chart','pie','line'];
export const SHAPES = ['flow','cycle','tree','hub','layers','chain'];
export const LAYOUTS = ['flow','steps','compare','timeline','cycle'];
export const LOOKS = ['woman','man','girl','boy','elder'];
export const MAX_CHAPTERS = 6;
export const MAX_NODES_PER_CHAPTER = 8;
export const MAX_BEATS = 14;
const LEGACY_TONE = { primary: 'green', blue: 'blue', amber: 'yellow', red: 'red', brown: 'orange', ink: 'gray' };
const tone = (v, fallback = 'blue') => TONES.includes(v) ? v : LEGACY_TONE[v] ?? fallback;
const cell = (v, n) => typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, n) : text(v, n);
/** Heading text: plain text that may mark key words with *asterisks* (kept for the board). */
const heading = (v, n = 70) => text(v, n).replace(/\*{2,}/g, '*');
/** A heading without its *markup*, for lists, notes and saved titles. */
export const plainTitle = (v) => typeof v === 'string' ? v.replace(/\*/g, '').replace(/\s+/g, ' ').trim() : '';
/** A picture search phrase: plain words only, never a URL, file name or markup. */
export function searchPhrase(v) {
  if (typeof v !== 'string' || /https?:|www\.|\.(com|org|net|jpg|jpeg|png|gif|svg)\b|[/\\]/i.test(v)) return '';
  return v.replace(/[^\p{L}\p{N} ,'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}
function cleanMedia(m) {
  if (!m || typeof m !== 'object') return null;
  const url = safeMediaUrl(m.url);
  if (!url) return null;
  const width = Math.round(Number(m.width)), height = Math.round(Number(m.height));
  if (!(width > 0 && height > 0)) return null;
  const page = typeof m.page === 'string' && /^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^\s<>"]+$/.test(m.page) ? m.page : null;
  return { url, width, height, title: text(m.title, 120), credit: text(m.credit, 120) || 'Wikimedia Commons', license: text(m.license, 40), page, animated: m.animated === true };
}
/** A number from the model: 12, "12", "₦1,500", "25%". */
const num = (v) => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; if (typeof v !== 'string') return null; const t = v.replace(/[^0-9.\-]/g, ''); const n = t ? Number(t) : NaN; return Number.isFinite(n) ? n : null; };
const strings = (v, max, n) => (Array.isArray(v) ? v : []).slice(0, max).map(x => typeof x === 'number' ? String(x) : text(x, n)).filter(Boolean);

/** Validate one model node. `known` holds the ids already in this scene. Old kinds are mapped. */
export function validateClassNode(n, known, _panels = null, { trustMedia = false } = {}) {
  if (!n || typeof n !== 'object' || !id(n.id) || known.has(n.id)) return null;
  let kind = n.kind === 'card' || n.kind === 'step' || n.kind === 'panel' ? 'point' : NODE_KINDS.includes(n.kind) ? n.kind : 'point';
  const label = text(n.label, 48), detail = text(n.detail, 140);
  const node = { id: n.id, kind, label, detail, tone: tone(n.tone, 'blue'), step: Number.isInteger(n.step) && n.step > 0 && n.step <= 12 ? n.step : n.kind === 'step' ? 0 : null,
    icon: ICON_IDS.includes(n.icon) ? n.icon : null, brand: BRAND_IDS.includes(n.brand) ? n.brand : null, visual: typeof n.visual === 'string' ? VISUAL_TO_DRAW[n.visual] ?? drawId(n.visual) : null, motion: MOTION_IDS.includes(n.motion) ? n.motion : null };
  if (kind === 'draw') {
    const d = drawId(n.draw) ?? drawId(label);
    if (d) {
      node.draw = d;
      const count = Math.round(num(n.count) ?? 0); if (count >= 1 && count <= 20) node.count = count;
      const parts = strings(n.parts, 4, 24); if (parts.length) node.parts = parts;
    } else {
      // not in the library: look for a real picture of it instead (the server searches; never a made-up drawing)
      kind = node.kind = 'image'; n = { ...n, image: typeof n.draw === 'string' ? n.draw : label };
    }
  }
  if (kind === 'diagram') {
    // ONE composed drawing: 2 to 7 named things joined by arrows, arranged by its shape
    // the model sends shape/nodes/links; a beat the server already cleaned (or a saved one) carries them in "graph"
    const src = n.graph && typeof n.graph === 'object' && Array.isArray(n.graph.nodes) ? n.graph : n;
    const shape = SHAPES.includes(src.shape) ? src.shape : 'flow';
    const seen = new Set();
    const gnodes = (Array.isArray(src.nodes) ? src.nodes : []).slice(0, 7).map(g => {
      if (!g || typeof g !== 'object' || !id(g.id) || seen.has(g.id)) return null;
      const glabel = text(g.label, 26);
      if (!glabel) return null;
      seen.add(g.id);
      return { id: g.id, label: glabel, draw: drawId(g.draw), tone: TONES.includes(g.tone) ? g.tone : null };
    }).filter(Boolean);
    if (gnodes.length >= 2) {
      const pairs = new Set();
      let links = (Array.isArray(src.links) ? src.links : []).slice(0, 10).map(l => {
        if (!l || !seen.has(l.from) || !seen.has(l.to) || l.from === l.to || pairs.has(`${l.from}>${l.to}`)) return null;
        pairs.add(`${l.from}>${l.to}`);
        return { from: l.from, to: l.to, label: text(l.label, 22) };
      }).filter(Boolean).slice(0, 8);
      if (!links.length && shape !== 'layers') {
        // derive the arrows from the order when the model gave none
        const ids = gnodes.map(g => g.id);
        if (shape === 'tree' || shape === 'hub') links = ids.slice(1).map(t => ({ from: ids[0], to: t, label: '' }));
        else { links = ids.slice(1).map((t, i) => ({ from: ids[i], to: t, label: '' })); if (shape === 'cycle') links.push({ from: ids[ids.length - 1], to: ids[0], label: '' }); }
      }
      node.graph = { shape, nodes: gnodes, links: shape === 'layers' ? [] : links };
    } else node.kind = kind = 'point';
  }
  if (kind === 'chart') {
    const bars = (Array.isArray(n.bars) ? n.bars : []).slice(0, 6).map(b => b && typeof b === 'object' ? { label: text(b.label, 18), value: num(b.value) } : null).filter(b => b && b.label && b.value !== null && b.value >= 0);
    if (bars.length >= 2) { node.bars = bars; node.unit = text(n.unit, 8); } else node.kind = kind = 'point';
  }
  if (kind === 'pie') {
    const slices = (Array.isArray(n.slices) ? n.slices : []).slice(0, 5).map(b => b && typeof b === 'object' ? { label: text(b.label, 18), value: num(b.value) } : null).filter(b => b && b.label && b.value !== null && b.value > 0);
    if (slices.length >= 2) node.slices = slices; else node.kind = kind = 'point';
  }
  if (kind === 'line') {
    const min = num(n.min), max = num(n.max);
    if (min !== null && max !== null && max > min) {
      node.min = min; node.max = max;
      node.marks = (Array.isArray(n.marks) ? n.marks : []).slice(0, 6).map(m => m && typeof m === 'object' ? { at: num(m.at), label: text(m.label, 14) } : null).filter(m => m && m.at !== null && m.at >= min && m.at <= max);
    } else node.kind = kind = 'point';
  }
  if (kind === 'person') { node.look = LOOKS.includes(n.look) ? n.look : 'woman'; if (!label) return null; }
  if (kind === 'image') {
    const phrase = searchPhrase(n.image) || (node.motion ? '' : searchPhrase(label));
    if (phrase) node.image = phrase;
    node.animated = n.animated === true;
    const media = trustMedia ? cleanMedia(n.media) : null;
    if (media) node.media = media;
    if (!node.image && !node.motion && !node.media) node.kind = kind = 'point';
  }
  if (kind === 'sum') { const lines = strings(n.lines, 5, 40); if (lines.length) node.lines = lines; else node.kind = kind = 'point'; }
  if (kind === 'recap') { const items = strings(n.items, 4, 90); if (items.length) { node.items = items; if (!node.label) node.label = 'Remember'; } else node.kind = kind = 'point'; }
  if (kind === 'table') {
    const columns = (Array.isArray(n.columns) ? n.columns : []).slice(0, 4).map(c => cell(c, 18)).filter(Boolean);
    const width = Math.max(columns.length, ...(Array.isArray(n.rows) ? n.rows.slice(0, 5).map(r => Array.isArray(r) ? Math.min(4, r.length) : 0) : [0]));
    const rows = (Array.isArray(n.rows) ? n.rows : []).slice(0, 5).filter(Array.isArray).map(r => Array.from({ length: width }, (_, i) => cell(r[i], 18))).filter(r => r.some(Boolean));
    if (rows.length && width) { node.columns = columns.length ? Array.from({ length: width }, (_, i) => columns[i] ?? '') : []; node.rows = rows; } else node.kind = kind = 'point';
  }
  if (kind === 'list') {
    const items = (Array.isArray(n.items) ? n.items : []).slice(0, 6).map(v => typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+$/,'').slice(0, 60) : '').filter(v => v.trim());
    if (items.length) { node.items = items.map(v => { const indent = Math.min(3, Math.floor((v.length - v.trimStart().length) / 2)); return `${'  '.repeat(indent)}${v.trim().replace(/\s+/g, ' ')}`; }); node.style = n.style === 'files' ? 'files' : 'bullets'; } else node.kind = kind = 'point';
  }
  if (kind === 'code') {
    const code = typeof n.code === 'string' ? n.code.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').split('\n').slice(0, 8).map(l => l.replace(/\s+$/, '').slice(0, 48)).join('\n').trim() : '';
    if (code) node.code = code; else node.kind = kind = 'point';
  }
  if (kind === 'stat') { const value = cell(n.value, 14); if (value) node.value = value; else node.kind = kind = 'point'; }
  if (node.kind === 'point' && !node.label && !node.detail) return null;
  return node;
}

/** Per-stream state: which scene is open and which ids it holds. */
export function createClassState({ followUp = false } = {}) {
  return { chapter: null, chapterCount: 0, layout: 'flow', ids: new Set(), pairs: new Set(), subs: new Map(), steps: 0, forceNew: followUp, field: null, beats: 0, checks: 0 };
}

/**
 * Validate one class beat against the stream state (mutates `state`).
 * - A beat whose heading differs from the open scene starts a new scene (newChapter); its `layout` is kept for the scene.
 * - A beat must add at least one node or carry a check; otherwise it only speaks.
 * - Old beats with `notes` still load: a note about a node becomes that node's written point.
 */
export function validateClassBeat(raw, state, { trustMedia = false } = {}) {
  if (!raw || typeof raw !== 'object' || typeof raw.say !== 'string') return null;
  const say = raw.say.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!say) return null;
  let chapter = heading(raw.chapter, 70);
  let newChapter = state.forceNew || state.chapter === null || raw.newChapter === true || (chapter && plainTitle(chapter) !== plainTitle(state.chapter));
  if (newChapter && state.chapterCount >= MAX_CHAPTERS && state.chapter !== null) newChapter = false;
  if (!chapter || !newChapter) chapter = state.chapter ?? (chapter || 'Getting started');
  if (newChapter) {
    state.chapter = chapter; state.chapterCount++; state.ids = new Set(); state.pairs = new Set(); state.subs = new Map(); state.steps = 0; state.forceNew = false;
    state.layout = LAYOUTS.includes(raw.layout) ? raw.layout : 'flow';
  }
  const rawNodes = Array.isArray(raw.add?.nodes) ? raw.add.nodes : Array.isArray(raw.nodes) ? raw.nodes : [];
  const notes = Array.isArray(raw.notes) ? raw.notes : [];
  const nodes = [];
  for (const n of rawNodes) {
    if (nodes.length >= 4 || state.ids.size >= MAX_NODES_PER_CHAPTER) break;
    const node = validateClassNode(n, state.ids, null, { trustMedia });
    if (!node) continue;
    // old format: the note about a node is its written point
    if (!node.detail) { const note = notes.find(nt => nt && typeof nt === 'object' && nt.ref === node.id); if (note) node.detail = text(note.text, 140); }
    if (node.kind === 'point' && node.step === 0) node.step = ++state.steps; else if (node.step) state.steps = Math.max(state.steps, node.step);
    state.ids.add(node.id); nodes.push(node);
    if (node.graph) for (const g of node.graph.nodes) if (!state.subs.has(g.id)) state.subs.set(g.id, node.id);
  }
  const edges = [];
  for (const e of (Array.isArray(raw.add?.edges) ? raw.add.edges : Array.isArray(raw.edges) ? raw.edges : []).slice(0, 6)) {
    if (!e || !state.ids.has(e.from) || !state.ids.has(e.to) || e.from === e.to || edges.length >= 4) continue;
    const key = `${e.from}>${e.to}`; if (state.pairs.has(key) || state.pairs.has(`${e.to}>${e.from}`)) continue;
    state.pairs.add(key); edges.push({ from: e.from, to: e.to, label: text(e.label, 28), tone: tone(e.tone, 'gray') });
  }
  let check = null;
  const c = raw.check;
  if (c && typeof c === 'object' && Array.isArray(c.options)) {
    const options = c.options.slice(0, 4).map(o => text(typeof o === 'string' ? o : o && o.label, 60)).filter(Boolean);
    const answer = Number(c.answer);
    const question = text(c.question, 140);
    if (question && options.length >= 2 && Number.isInteger(answer) && answer >= 0 && answer < options.length) check = { question, options, answer, explain: text(c.explain, 240) };
  }
  // which diagram nodes this beat talks about (they are drawn now, one at a time)
  if (!state.subs) state.subs = new Map();
  const named = [...(Array.isArray(raw.show) ? raw.show : []), raw.focus].filter(v => typeof v === 'string' && state.subs.has(v));
  const show = [...new Set(named)].slice(0, 7);
  const out = { say, chapter, newChapter, layout: state.layout, nodes, edges, show, focus: null, check, field: null };
  out.focus = id(raw.focus) && state.ids.has(raw.focus) ? raw.focus : show.length ? state.subs.get(show[0]) : nodes[0]?.id ?? null;
  if (!state.field && FIELD_IDS.includes(raw.field)) { state.field = raw.field; out.field = raw.field; }
  if (check) state.checks++;
  state.beats++;
  return out;
}

/** Turn an old saved diagram (complete scene) into a class beat adding what is new. */
export function legacyDiagramBeat(say, chapter, diagram, state) {
  const d = validateDiagram(diagram);
  if (!d) return validateClassBeat({ say, chapter }, state);
  const title = text(chapter, 60) || d.title || 'Saved explanation';
  const nodes = d.nodes.map(n => ({ id: n.id, kind: n.code ? 'code' : n.motion ? 'image' : 'point', label: n.label, detail: n.detail, tone: n.tone, step: n.step, icon: n.icon, brand: n.brand, visual: n.visual, motion: n.motion, code: n.code }));
  const fresh = nodes.filter(n => !(state.chapter === title && state.ids.has(n.id)));
  return validateClassBeat({ say, chapter: title, add: { nodes: fresh, edges: d.edges }, focus: d.focus }, state, { trustMedia: false });
}
