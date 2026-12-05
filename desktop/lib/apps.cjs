// Which installed app does a task name? Forgiving: "calculator", "calc", "text editor", "files", "notepad".
// Pure and Electron-free (tested in desktop/tests/apps.test.cjs). Apps come from the control helper:
// [{ id, name, generic, keywords, exec, wm }].
const norm = (s) => ` ${String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const has = (text, phrase) => { const p = norm(phrase).trim(); return p.length >= 2 && text.includes(` ${p} `); };

// Words people use -> names apps really have (first installed one wins, in this order). An optional third entry is
// the context the words must stand in: "word" opens a word processor only in "open Word", "a Word document"..., never
// in "type the word cat".
const SHEETS = ['libreoffice calc', 'excel', 'microsoft excel', 'gnumeric', 'onlyoffice spreadsheet', 'wps spreadsheets', 'calligra sheets'];
const ALIASES = [
  [['calculator', 'calculator app'], ['calculator', 'gnome calculator', 'kcalc', 'galculator']],
  [['text editor', 'notepad', 'editor', 'text app', 'note pad'], ['text editor', 'notepad', 'gedit', 'kate', 'mousepad', 'xed', 'pluma']],
  [['files', 'file manager', 'file explorer', 'explorer', 'my files', 'folders app'], ['files', 'file explorer', 'nautilus', 'dolphin', 'thunar', 'nemo', 'caja']],
  [['browser', 'web browser', 'internet'], ['firefox web browser', 'firefox', 'google chrome', 'chromium', 'microsoft edge', 'brave web browser', 'brave']],
  [['terminal', 'command line', 'console', 'command prompt'], ['terminal', 'console', 'konsole', 'windows terminal', 'command prompt', 'ptyxis']],
  [['settings', 'control panel', 'system settings'], ['settings', 'system settings']],
  [['word', 'word processor', 'microsoft word', 'ms word'], ['libreoffice writer', 'word', 'microsoft word', 'onlyoffice document editor', 'wps writer'],
    /\b(open|use|using|start|launch|in|on|with|learn|teach|me|about|ms|microsoft) word\b|\bword (app|document|doc|docs|processor|file|program)\b|^ word $/],
  [['excel', 'spreadsheet', 'spreadsheets', 'microsoft excel', 'calc sheet', 'spread sheet', 'sheets app'], SHEETS],
  [['powerpoint', 'slides app', 'presentation app'], ['libreoffice impress', 'powerpoint', 'microsoft powerpoint']],
  [['paint'], ['paint', 'pinta', 'kolourpaint']],
  [['calendar'], ['calendar']],
  [['clock', 'alarm', 'timer app'], ['clocks', 'clock', 'alarms clock']],
  [['pdf reader', 'document viewer'], ['document viewer', 'papers', 'evince', 'okular']],
];
// "calc" alone is both Calculator and LibreOffice Calc: the words around it decide, else Sabi asks
const SHEET_CONTEXT = /\b(sheet|sheets|spreadsheet|spreadsheets|cell|cells|formula|formulas|excel|libre|libreoffice|office|column|columns|row|rows|table|budget|accounting|chart)\b/;
const CALC_CONTEXT = /\b(calculator|work out|times|plus|minus|divided|multiply|multiplied|add \d|\d+\s*(x|\*|\+|-|\/)\s*\d+|square root|percent of)\b|\d\s*(times|plus|minus|x)\s*\d/;
// Words that are too common to pick an app on their own
const WEAK = new Set(['the', 'app', 'and', 'my', 'new', 'open', 'a', 'to', 'of', 'in', 'on', 'for', 'manager', 'viewer', 'tool', 'tools', 'web', 'help', 'text', 'system']);

/** Where a phrase stands in the text, in words: [first, last] or null. */
function spanOf(text, phrase) {
  const p = norm(phrase).trim();
  if (p.length < 2) return null;
  const i = text.indexOf(` ${p} `);
  if (i < 0) return null;
  const first = text.slice(0, i + 1).trim() ? text.slice(0, i + 1).trim().split(' ').length : 0;
  return [first, first + p.split(' ').length - 1];
}

/** [score, how, span] for one app. A longer, more specific name covers more words of the text (span). */
function scoreApp(text, app) {
  const name = norm(app.name).trim();
  const exec = norm(String(app.exec || '').replace(/^gnome-/, '').replace(/\.exe$/i, '')).trim();
  const words = text.trim().split(' ');
  const out = [];
  const add = (score, by, span) => out.push([score, by, span]);
  let sp;
  if (name && (sp = spanOf(text, name))) add(100 + name.length, 'name', sp);
  if (app.generic && (sp = spanOf(text, app.generic))) add(70 + norm(app.generic).trim().length, 'kind', sp);
  if (exec.length >= 4 && !['env', 'flatpak', 'sh', 'python', 'wine', 'gapplication'].includes(exec) && (sp = spanOf(text, exec))) add(75 + exec.length, 'program', sp);
  for (const [said, names, context] of ALIASES) {
    if (context && !context.test(text)) continue;
    const hit = said.map((w) => [w, spanOf(text, w)]).find(([, s]) => s);
    if (!hit) continue;
    const rank = names.indexOf(name);
    if (rank >= 0) add(90 + hit[0].length - rank, 'alias', hit[1]);
  }
  // part of a long name: "writer" for LibreOffice Writer ("calc" is decided apart: it is two apps)
  const parts = name.split(' ').filter((w) => w.length >= 4 && !WEAK.has(w) && w !== 'calc');
  if (parts.length > 1) { const w = parts.find((x) => spanOf(text, x)); if (w) add(50, 'word', spanOf(text, w)); }
  if ((app.keywords || []).some((k) => k.length >= 4 && spanOf(text, k))) add(30, 'keyword', null);
  // the full name with a small slip or with its words run together or split ("zen broser", "calculater",
  // "libre office calc", "librea office calc"): one letter per 6 may differ, at least one
  if (name.length >= 6 && !out.some(([, by]) => by === 'name')) {
    const squashed = name.replace(/ /g, '');
    const allow = Math.max(1, Math.floor(squashed.length / 6));
    search: for (let n = 1; n <= Math.min(5, words.length); n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const piece = words.slice(i, i + n).join('');
        if (piece[0] !== squashed[0] || Math.abs(piece.length - squashed.length) > allow + 1) continue;
        const dd = distance(piece, squashed);
        if (dd <= allow) { add(dd === 0 ? 99 + name.length : 95 + name.length, 'typo', [i, i + n - 1]); break search; }
      }
    }
  }
  return out.sort((a, b) => b[0] - a[0])[0] || [0, null, null];
}

/** Edit distance (letters added, removed or changed). Short strings only. */
function distance(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

const inside = (a, b) => !!a && !!b && b[0] <= a[0] && a[1] <= b[1] && (b[1] - b[0]) > (a[1] - a[0]);

/**
 * The app a task names, or null. Keywords alone never pick an app (score 30 < 45). When one match covers a part of
 * another (the "calc" of "librea office calc"), the longer one wins: one request never opens two apps.
 * "calc" alone: the spreadsheet when the words speak of sheets or cells, Calculator when they speak of sums to
 * work out, else { ambiguous } (the engine asks).
 */
function matchApp(task, apps, { min = 45 } = {}) {
  const text = norm(task);
  const list = apps || [];
  const ranked = list.map((app) => { const [score, by, span] = scoreApp(text, app); return { app, score, by, span }; }).filter((r) => r.score >= min);
  const calcSpan = spanOf(text, 'calc');
  if (calcSpan && !ranked.some((r) => inside(calcSpan, r.span) || (r.span && r.span[0] === calcSpan[0] && r.span[1] >= calcSpan[1]))) {
    const sheet = list.find((a) => SHEETS.includes(norm(a.name).trim()));
    const calcApp = list.find((a) => ['calculator', 'gnome calculator', 'kcalc', 'galculator'].includes(norm(a.name).trim()));
    const sheetWords = SHEET_CONTEXT.test(text), sumWords = CALC_CONTEXT.test(text);
    if (sheet && (sheetWords || !calcApp) && !(sumWords && !sheetWords && calcApp)) ranked.push({ app: sheet, score: sheetWords ? 96 : 60, by: 'calc', span: calcSpan });
    else if (calcApp && (sumWords || !sheet)) ranked.push({ app: calcApp, score: sumWords ? 96 : 60, by: 'calc', span: calcSpan });
    else if (sheet && calcApp) return { app: sheet, score: 60, by: 'calc', ambiguous: [sheet.name, calcApp.name], choices: [sheet, calcApp] };
  }
  if (!ranked.length) return null;
  // a match that covers only part of another match's words loses to it ("calc" inside "librea office calc")
  const kept = ranked.filter((r) => !ranked.some((o) => o !== r && o.app !== r.app && inside(r.span, o.span)));
  kept.sort((a, b) => b.score - a.score || (b.span ? b.span[1] - b.span[0] : -1) - (a.span ? a.span[1] - a.span[0] : -1) || a.app.name.length - b.app.name.length);
  const [top, next] = kept;
  // two different apps that fit equally well: do not guess
  if (next && next.score === top.score && next.app.name !== top.app.name && top.by !== 'alias') return { ...top, ambiguous: [top.app.name, next.app.name], choices: [top.app, next.app] };
  return top;
}

/** Does this accessibility window belong to the app? AT-SPI names are usually the program ("gnome-calculator"). */
function windowMatchesApp(win, app) {
  if (!win || !app) return false;
  const a = norm(win.app).trim(), t = norm(win.title).trim();
  const exec = norm(app.exec).trim(), name = norm(app.name).trim(), wm = norm(app.wm).trim();
  const id = norm(String(app.id || '').replace(/\.desktop$/, '').split('.').pop()).trim();
  const fullId = norm(String(app.id || '').replace(/\.desktop$/, '')).trim();
  return [exec, wm, id, fullId, name].some((k) => k && (a === k || a.replace(/^gnome /, '') === k.replace(/^gnome /, ''))) ||
    (!!name && (t === name || t.endsWith(` ${name}`)));
}

/** Does the task look like a job on the web? */
function looksLikeWeb(task) {
  const t = norm(task);
  return /\b(https?|www)\b/.test(t) || /\b[a-z0-9-]+\s(com|org|net|ng|io|co|edu|gov)\b/.test(t) ||
    /\b(website|web site|web page|webpage|online|google|search the web|search the internet|youtube|gmail|wikipedia)\b/.test(t);
}

/**
 * The system's own windows: the top bar, Activities, the dock, notifications, system dialogs and helpers. Sabi
 * never presses, types or looks in them to find something out (B3, 3 Dec 2026: "what apps do I have" made the
 * planner click Activities twice).
 */
const SYSTEM_APPS = /^(gnome-shell|mutter-x11-frames|xdg-desktop-portal(-gnome|-gtk|-kde|-wlr|-hyprland)?|gnome-panel|plasmashell|kwin(_wayland|_x11)?|xfce4-panel|xfdesktop|xfwm4|budgie-panel|budgie-wm|cinnamon|muffin|mate-panel|lxqt-panel|ibus.*|gsd-.*|evolution-alarm-notify|gnome-flashback|nautilus-desktop|desktop-icons.*|ding|polkit-gnome-authentication-agent-1|gcr-prompter|gnome-keyring.*|seahorse)$/i;
const isSystemWindow = (win) => !!win && SYSTEM_APPS.test(String(win.app || '').trim());

/** Is this installed app a web browser? */
const BROWSER_WORDS = /\b(firefox|zen|librewolf|floorp|waterfox|chrome|chromium|brave|edge|vivaldi|opera|epiphany|web browser|ladybird|falkon|midori|qutebrowser)\b/;
const isBrowserApp = (app) => !!app && !/\b(forwarder|remote desktop|helper)\b/i.test(app.name || '') && (norm(app.generic).includes(' web browser ') || BROWSER_WORDS.test(norm(`${app.name} ${app.exec} ${app.wm} ${String(app.id || '').replace(/\./g, ' ')}`)));

// Endings that make a word with a dot a web address. File endings (.pdf, .txt, .docx...) are not among them.
const TLDS = 'com|org|net|dev|io|co|ng|uk|app|ai|edu|gov|info|me|tv|xyz|site|online|tech|blog|us|ca|de|fr|eu|nl|es|it|in|za|ke|gh|so|ly|gg|sh|to|fm|page|link|store|shop|news|africa|global|world|live|biz|pro|cloud|codes|website|space|club|design|studio|academy|school|church|ngo|int|mil|au|nz|jp|br|mx|ch|se|no|dk|fi|pl|pt|ie|be|at|ru|cn|kr|tr|il|ae|sa|eg|ma|tz|ug|rw|cm|sn|ci|et|zw|zm|mw|na|bw';
const ADDRESS = new RegExp(`(?:^|[\\s(<"'])((?:https?:\\/\\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${TLDS})(?::\\d{2,5})?(?:\\/[^\\s)>"']*)?)(?=$|[\\s)>"',.!?])`, 'i');
/** The web address a task names, as an https URL, or null ("go to oladapo.dev" -> https://oladapo.dev/). */
function addressIn(task) {
  const m = ADDRESS.exec(String(task || ''));
  if (!m) return null;
  let raw = m[1].replace(/[.,!?]+$/, '');
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try { const u = new URL(raw); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}

/** Is the task a question to answer in words, not a job to do? ("what apps do I have", "how do I ...") */
function looksLikeQuestion(task) {
  const t = norm(task).trim();
  if (/^(please )?(open|start|launch|run|go|visit|click|type|press|make|create|write|send|close|play|find|search|turn|set|add|delete|remove|install|do|work|calculate|check|save|show me how)\b/.test(t)) return false;
  return /^(what|whats|which|how|why|when|who|where|is there|are there|do i|does|can you tell|tell me|list|explain|what s)\b/.test(t) || /\?\s*$/.test(String(task || ''));
}

module.exports = { matchApp, windowMatchesApp, looksLikeWeb, norm, isSystemWindow, isBrowserApp, addressIn, looksLikeQuestion, distance };
