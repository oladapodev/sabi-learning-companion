// Pre-generate YarnGPT audio for fixed lesson lines into the server cache (cache/tts, git-ignored).
// SPENDS CREDITS. Dry run by default; add --yes to actually generate. Requires the Sabi server running (npm start).
//   npm run tts:pregen                       → list what would be generated
//   npm run tts:pregen -- --yes --voices mary,jude --langs en-NG
import fs from 'node:fs';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const YES = args.includes('--yes');
const base = opt('--server', 'http://127.0.0.1:8787');
const voices = opt('--voices', 'mary,jude').split(',');
const langs = opt('--langs', 'en-NG').split(',');
const lines = new Set();
// 1) Lines the app actually asked for but were not cached (exact text = exact cache key).
const missFile = 'cache/tts/misses.jsonl';
if (fs.existsSync(missFile)) for (const l of fs.readFileSync(missFile, 'utf8').split('\n').filter(Boolean)) { try { const m = JSON.parse(l); if (voices.includes(m.voice) && langs.includes(m.lang)) lines.add(JSON.stringify([m.voice, m.lang, m.text])); } catch {} }
// 2) Optional extra text file, one line per row.
const extra = opt('--file', null);
if (extra) for (const t of fs.readFileSync(extra, 'utf8').split('\n').map((x) => x.trim()).filter((x) => x.length >= 20)) for (const v of voices) for (const L of langs) lines.add(JSON.stringify([v, L, t]));
const jobs = [...lines].map((x) => JSON.parse(x));
const chars = jobs.reduce((a, [, , t]) => a + t.length, 0);
console.log(`${jobs.length} lines, ${chars} characters (YarnGPT bills per character; check your balance first).`);
if (!YES) { for (const [v, L, t] of jobs.slice(0, 20)) console.log(` - ${v} ${L}: ${t.slice(0, 80)}`); console.log('Dry run. Re-run with --yes to generate.'); process.exit(0); }
for (const [v, L, t] of jobs) {
  const r = await fetch(`${base}/api/tts-yarn?voice=${encodeURIComponent(v)}&lang=${encodeURIComponent(L)}&text=${encodeURIComponent(t)}`);
  const n = (await r.arrayBuffer()).byteLength;
  console.log(r.status, r.headers.get('x-sabi-cache') ?? 'new', v, L, n, 'bytes');
  if (r.status === 402) { console.log('Out of credits, stopping.'); break; }
}
