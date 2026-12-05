#!/usr/bin/env node
// Report from the local telemetry file (docs/reference/TELEMETRY.md, "Where it goes").
//   npm run telemetry                      everything in data/telemetry.jsonl (and the rotated .1 file)
//   npm run telemetry -- --since 24h       only the last 24 hours (also 30m, 7d)
//   npm run telemetry -- --json            machine output
//   npm run telemetry -- --file a.jsonl    another file (may be given more than once)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { telemetryFile } from '../server/telemetry.mjs';

export function parseArgs(argv) {
  const o = { json: false, since: null, files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--since') o.since = argv[++i];
    else if (a.startsWith('--since=')) o.since = a.slice(8);
    else if (a === '--file') o.files.push(argv[++i]);
    else if (a.startsWith('--file=')) o.files.push(a.slice(7));
  }
  return o;
}
export function sinceMs(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|h|d|w)$/.exec(String(s || '').trim());
  if (!m) return null;
  return Number(m[1]) * { m: 60e3, min: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3 }[m[2]];
}
export function readRecords(files) {
  const out = [];
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (r && typeof r.name === 'string') out.push(r); } catch { /* a cut line */ }
    }
  }
  return out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

const count = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n);
const sorted = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);
const frameText = (f) => `${f.function || '?'} (${f.filename || '?'}${f.lineno ? `:${f.lineno}` : ''}${f.colno ? `:${f.colno}` : ''})${f.in_app === false ? ' [not ours]' : ''}${f.resolved ? '' : f.lang === 'javascript' && /\/assets\//.test(f.filename || '') ? ' [not resolved]' : ''}`;
const system = (c = {}) => [c.os || '?', c.osVersion].filter(Boolean).join(' ');
const normalise = (s) => String(s || '').replace(/\d+/g, '#').slice(0, 200);

/** Records → the report as data. */
export function summarise(records, { since = null, now = Date.now() } = {}) {
  const from = since ? now - since : -Infinity;
  const rs = records.filter((r) => (r.t ?? 0) >= from);
  const byName = new Map(), byApp = new Map(), bySystem = new Map(), byVersion = new Map();
  const tasks = new Map(); // mode → Map(result → n)
  const failReasons = new Map(), stepReasons = new Map();
  const errors = new Map();
  for (const r of rs) {
    const c = r.ctx || {};
    count(byName, r.name);
    count(byApp, c.app || '?');
    count(bySystem, `${c.app || '?'} on ${system(c)}`);
    count(byVersion, `${c.app || '?'} ${c.version || '?'} (${c.build || '?'})`);
    if (r.name === 'task_ended') {
      const mode = r.props?.mode || '?';
      if (!tasks.has(mode)) tasks.set(mode, new Map());
      count(tasks.get(mode), r.props?.result || '?');
      if (r.props?.result && r.props.result !== 'done') count(failReasons, `${mode}: ${r.props.result}${r.props.reason ? ` (${r.props.reason})` : ''}`);
    }
    if (r.name === 'step_failed') count(stepReasons, `${r.props?.kind || '?'}: ${r.props?.reason || '?'}`);
    if (r.name === '$error' && r.error) {
      const frames = Array.isArray(r.error.frames) ? r.error.frames : [];
      const top = frames.find((f) => f.in_app !== false) || frames[0];
      const key = [r.error.type, normalise(r.error.message), top ? `${top.function}@${top.filename}:${top.lineno ?? ''}` : ''].join(' | ');
      let g = errors.get(key);
      if (!g) {
        g = { type: r.error.type, message: r.error.message, top: top ? frameText(top) : null, count: 0, first: r.t, last: r.t, handled: r.error.handled, sources: new Set(), versions: new Set(), systems: new Set(), apps: new Set(), frames: frames.slice(0, 5).map(frameText), component: r.error.component || null };
        errors.set(key, g);
      }
      g.count++;
      g.first = Math.min(g.first, r.t); g.last = Math.max(g.last, r.t);
      g.sources.add(r.error.source); g.apps.add(c.app || '?');
      g.versions.add(`${c.app || '?'} ${c.version || '?'} (${c.build || '?'})`);
      g.systems.add(system(c) + (c.browser ? `, ${c.browser}` : '') + (c.electron ? `, Electron ${c.electron}` : ''));
    }
  }
  return {
    events: rs.length,
    from: rs.length ? new Date(rs[0].t).toISOString() : null,
    to: rs.length ? new Date(rs[rs.length - 1].t).toISOString() : null,
    byName: sorted(byName), byApp: sorted(byApp), bySystem: sorted(bySystem), byVersion: sorted(byVersion),
    tasks: [...tasks.entries()].map(([mode, m]) => ({ mode, results: sorted(m) })),
    taskFailures: sorted(failReasons), stepFailures: sorted(stepReasons),
    errors: [...errors.values()].sort((a, b) => b.count - a.count).map((g) => ({ ...g, first: new Date(g.first).toISOString(), last: new Date(g.last).toISOString(), sources: [...g.sources], versions: [...g.versions], systems: [...g.systems], apps: [...g.apps] })),
  };
}

export function format(s) {
  const L = [];
  const table = (title, rows) => { L.push('', title); if (!rows.length) L.push('  (none)'); for (const [k, n] of rows) L.push(`  ${String(n).padStart(6)}  ${k}`); };
  L.push(`Sabi usage and error report: ${s.events} events${s.from ? `, ${s.from} to ${s.to}` : ''}`);
  table('Events by name', s.byName);
  table('Events by program', s.byApp);
  table('Events by program and system', s.bySystem);
  table('Events by program and version', s.byVersion);
  L.push('', 'Desktop tasks by mode');
  if (!s.tasks.length) L.push('  (none)');
  for (const t of s.tasks) L.push(`  ${t.mode}: ${t.results.map(([r, n]) => `${r} ${n}`).join(', ')}`);
  table('Tasks that did not finish (mode: result (reason))', s.taskFailures);
  table('Failed steps (kind: reason)', s.stepFailures);
  L.push('', `Errors (${s.errors.length} kinds)`);
  if (!s.errors.length) L.push('  (none)');
  s.errors.forEach((e, i) => {
    L.push('', `  ${i + 1}. ${e.type}: ${e.message || '(no message)'}  × ${e.count}${e.handled ? '' : ', not caught'}`);
    L.push(`     first ${e.first}, last ${e.last}; from ${e.sources.join(', ')}`);
    L.push(`     versions: ${e.versions.join('; ')}`);
    L.push(`     systems: ${e.systems.join('; ')}`);
    if (e.component) L.push(`     component: ${e.component.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 3).join(' < ')}`);
    if (e.frames.length) { L.push('     frames:'); for (const f of e.frames) L.push(`       at ${f}`); }
  });
  return L.join('\n') + '\n';
}

export function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv);
  const def = telemetryFile();
  const files = o.files.length ? o.files : [`${def}.1`, def];
  const since = o.since ? sinceMs(o.since) : null;
  if (o.since && !since) { process.stderr.write(`--since takes a time like 30m, 24h or 7d (got "${o.since}")\n`); return 2; }
  const records = readRecords(files);
  const s = summarise(records, { since });
  if (o.json) process.stdout.write(JSON.stringify({ files: files.filter((f) => fs.existsSync(f)), ...s }, null, 2) + '\n');
  else {
    if (!records.length) process.stdout.write(`No reports found in ${files.filter((f) => !f.endsWith('.1')).join(', ')}.\n`);
    process.stdout.write(format(s));
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
