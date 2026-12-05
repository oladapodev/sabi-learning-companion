// What Sabi did: the newest 50 tasks, saved as JSON in the userData folder. Steps are kept without pictures and
// without typed text (a typing step says only where Sabi typed).
const fs = require('node:fs');
const path = require('node:path');

const MAX = 50;
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A step for the history: typing steps say only where; any typed text in other sentences becomes "...". */
const cleanStep = (s, redact = []) => ({ n: s.n, say: s.kind === 'type' ? `Typed into ${s.target || 'the box'}.` : redact.reduce((say, t) => (t && t.length >= 2 ? say.replace(new RegExp(esc(t), 'gi'), '…') : say), String(s.say || '')).slice(0, 300), kind: s.kind, target: s.target ? String(s.target).slice(0, 80) : null, status: s.status, ms: s.ms ?? null });

const redactText = (text, redact = []) => redact.reduce((say, t) => (t && t.length >= 2 ? say.replace(new RegExp(esc(t), 'gi'), '…') : say), text);

function createHistory(dir) {
  const file = dir ? path.join(dir, 'helper-history.json') : null;
  let items = [];
  try { if (file) items = JSON.parse(fs.readFileSync(file, 'utf8')).filter((h) => h && h.id && h.text).slice(0, MAX); } catch { items = []; }
  const save = () => { if (!file) return; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(items)); } catch { /* memory only */ } };
  return {
    list: () => items.map(({ steps, ...h }) => h),
    get: (id) => { const h = items.find((x) => x.id === id); return h ? { ...h, steps: (h.steps || []).map((s) => ({ ...s })) } : null; },
    add(task, { redact = [], lesson = null } = {}) {
      const item = { id: task.id, text: task.text, mode: task.mode, app: task.app || null, result: task.status === 'done' ? 'done' : task.status === 'stopped' ? 'stopped' : 'error', when: task.endedAt || Date.now(), answer: task.answer ? redactText(String(task.answer), redact).slice(0, 1500) : null, lesson: lesson || null, steps: task.steps.map((s) => cleanStep(s, redact)) };
      items = [item, ...items.filter((h) => h.id !== item.id)].slice(0, MAX);
      save();
      return item;
    },
    clear() { items = []; save(); },
  };
}

module.exports = { createHistory, cleanStep };
