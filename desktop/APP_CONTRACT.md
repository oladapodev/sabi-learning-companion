# Sabi helper: how the interface talks to the engine

The interface (`app.html`, `app.css`, `app.js`, `ring.html`; the small bar is the same page with `shape: 'bar'`) is written by the design lead and must not be restyled by engine work. The engine (main process and its helpers) owns everything else. They meet at one bridge in the preload:

```js
window.sabi.call(name, payload?)  // -> Promise<result>; rejects with Error(plain English message)
window.sabi.on(event, handler)    // engine -> interface
```

## Calls (interface → engine)
| name | payload | result |
|---|---|---|
| `state` | – | `State` (below) |
| `task.start` | `{ text, mode: 'auto'|'step'|'show' }` | `{ id }` |
| `task.stop` | – | – |
| `task.answer` | `{ yes: boolean, text?: string }` | – (answers the current question; `text` when the question asked for words) |
| `task.ok` | – | – (Do one step: do the step shown) |
| `task.skip` | – | – |
| `task.did` | – | – (Show me: the person did the step) |
| `task.again` | – | – (point again / re-read) |
| `perm.ask` | `{ kind: 'see'|'control'|'point' }` | `{ status }` |
| `settings.set` | partial `Settings` | `Settings` |
| `history.open` | `{ id }` | `HistoryItem` with `steps` |
| `history.clear` | – | – |
| `history.again` | `{ id }` | `{ id }` (starts the same task again) |
| `window.shape` | `{ shape: 'app'|'bar' }` | – |
| `window.close` / `window.min` | – | – |
| `window.menu` | – | – (opens the application menu at the pointer) |
| `browser.find` | – | `[{ id, name, profiles: [{ id, name }] }]` installed browsers |
| `browser.import` | `{ browser, profile, what: ('signins'|'bookmarks')[] }` | `{ signins: number, bookmarks: number }` |
| `browser.open` | – | – |
| `voice.sample` | – | – |

## Events (engine → interface)
| event | data |
|---|---|
| `state` | full `State`, sent whenever anything in it changes |
| `task` | `Task`, sent on every change of the running task |
| `shape` | `'app'|'bar'` |

## Shapes
```ts
State = {
  platform: 'linux'|'win32'|'darwin',
  settings: Settings,
  perms: { see: Perm, control: Perm, point: Perm },   // Perm = 'ok'|'needed'|'off'|'unavailable'
  task: Task | null,
  history: HistoryItem[],                              // newest first, without steps
  browser: { on: boolean, imported: { signins: number, bookmarks: number } | null },
}
Task = {
  id, text, mode, app: string | null,
  status: 'starting'|'looking'|'thinking'|'acting'|'asking'|'waiting'|'done'|'stopped'|'error',
  steps: Step[], question: { text: string, kind?: 'yesno' | 'text' } | null, error: string | null, startedAt: number, endedAt: number | null,
}
Step = { n, say: string, kind: 'open'|'click'|'type'|'key'|'scroll'|'wait'|'look'|'ask'|'done', target: string | null, status: 'doing'|'done'|'failed'|'skipped', ms: number | null }
HistoryItem = { id, text, mode, app, result: 'done'|'stopped'|'error', when: number, steps?: Step[] }
Settings = {
  mode: 'auto'|'step'|'show', speed: 'slow'|'normal'|'fast', theme: 'dark'|'light',
  askWords: string[], neverApps: string[], stopKey: string,
  pointer: { color: 'yellow'|'blue'|'green'|'red'|'violet'|'pink'|'cyan'|'orange', size: 'small'|'normal'|'large', ring: boolean },
  voice: boolean, onTop: boolean, startAs: 'app'|'bar', useVision: boolean, realInput: 'ask'|'yes'|'no',
}
```

## The ring window (`ring.html`)
A transparent, click-through window that covers one monitor. The engine sends it:
`ring` `{ x, y, w, h, label, kind }` — draw the ring on this rectangle (screen pixels of that monitor), with a small label such as "Click · Save"; Sabi travels there.
`press` `{ x, y }` — show the press at this point (a flat ripple). `type` `{ text }` — show what is being typed beside the ring.
`clear` — hide everything. `style` `{ color, size, ring }` — from settings.
It answers `ring.ready` through `window.sabi.call('ring.ready')` once loaded.

## Rules for the engine
- Never send a control action to the computer before `perms.control` is `ok`, and never read the screen before `perms.see` is `ok`.
- The always-ask rules and the password/card rules are decided in code (`server/helper.mjs`), in every mode.
- `task.stop` and the stop key must stop within 200 ms and release any held mouse button or key.
- Moving the real mouse or pressing the Escape key by the person pauses the task and asks whether to go on.

## Version 2: the interface is the web app

The owner wants ONE interface: the desktop app shows the same web app as the browser (Learn, Classes, Lessons, Account, sign-in), plus a "Computer" page and a small pill bar. `app.html` / `app.js` / `app.css` are no longer the interface; they stay only as the offline fallback.

### Windows
| window | loads | shape |
|---|---|---|
| main | `<server>/#/computer` (server = setting `server`, default `http://127.0.0.1:8787`) | frameless, opaque, movable, resizable, maximisable, min 820x560. The web top bar (`.ax-top`) is the drag region; the page draws the window buttons. Normal window, NOT always on top unless `settings.onTop`. |
| bar | `<server>/#/bar` | its own window: frameless, transparent, always on top, movable (the page marks the drag region), resizable in width only (340 to 1100), fixed height 72, position and width remembered. Never takes focus away while Sabi types into another app, but must accept typing when the person clicks its input. |
| ring | `ring.html` (bundled, unchanged) | as before |

- `window.shape { shape: 'bar' }` hides the main window and shows the bar. `{ shape: 'app' }` shows and focuses the main window and hides the bar. State carries `shape`.
- When a task starts in mode `auto` or `step`, the main window must get out of the way: switch to the bar on its own (setting `hideOnTask`, default true) so it never covers the app Sabi uses.
- When the system asks for permission (screen sharing, remote control), NO Sabi window may be above it: drop always-on-top on every Sabi window (bar and ring too), hide or minimise the main window, and bring things back after the answer.
- The bridge (`window.sabi`) is given only to pages whose origin is the configured server origin (and to the bundled files). Check the sender's origin in the main process on every call. Any other navigation opens in the person's default browser, never inside the window.
- If the server cannot be reached, show the bundled fallback with a plain message and a "Try again" button.

### New calls
| name | payload | result |
|---|---|---|
| `window.max` | – | – (maximise, or back to normal) |
| `link.open` | `{ url }` | – (opens an http(s) link in the person's default browser; used for "Sign in with your browser") |
| `bar.focus` | – | – (make the bar able to take typing now) |

### New state fields
`State.shape: 'app'|'bar'`, `State.server: string`, `Settings.hideOnTask: boolean`, `Settings.windowOnly: boolean` (default true: Sabi's pictures show only the app it is using, never the whole screen), `Settings.fitApp: boolean` (default true: Sabi makes the app fill the screen while it works, so it knows exactly where the app is).
`Step.saw?: 'list'|'picture'|null` — how Sabi looked for this step, so the page can say "Looked at a picture of Calculator".
`Task.sees?: string|null` — one plain line of what Sabi sees now in the app (for example "The display shows 84"), shown on the Computer page.

### Engine facts (v2, as built 3 Dec 2026)
- `perm.ask` (`see` or `control`): ONE system session gives both, so the second call answers at once. It resolves `{ status: 'ok' }`; a "no", a cancel or no answer within 120 s rejects with a plain sentence, and a second `perm.ask` within 4 s of a "no" rejects the same way without asking the system again. While the system window shows, every Sabi window drops always-on-top, the main window is minimised, the bar and the ring are hidden; all come back after the answer.
- `State.perms.see/control` are `ok` at start-up when the session was re-opened silently from the restore token (the person said yes once before). A restore that takes longer than 0.9 s is showing the system window, so Sabi steps aside for it too.
- `Task.question.kind` is `'text'` for the planner's own questions (and for "nothing changed, what should I do?"); `'yesno'` for yes-questions. `task.answer { yes, text }` gives the words to the planner.
- `Step.kind: 'look'` is a step where Sabi took a picture of the app window because the planner asked; `saw: 'picture'` only when a picture was really taken.
- `Settings.onTop` defaults to `false` (a saved `true` from before stays).
- The bar is not focusable while Sabi works by itself; `bar.focus` makes it take the keyboard until it loses focus.
- `app.retry` (no payload): the bundled `offline.html` page (engine-owned and plain; the design lead may restyle it) uses it to load the web app again.
- Changing `Settings.server` makes the main window, the bar and the ring again with the new origin.
- `Settings.voice`: each step's `say` and each question is played from `<server>/api/tts` in the ring window.

## Version 3: the small bar closes into Sabi

The bar's window is anchored at Sabi's circle and is NOT resizable by the window manager (the old one stretched when it was dragged near its edge). Its rectangle is worked out in `lib/bar-layout.cjs` from `{ x, y, width, open, bubble }`, kept in `bar.json`.

| call (bar page only) | payload | result |
|---|---|---|
| `bar.layout` | `{ open?: boolean, width?: number, bubble?: number }` (any part; `{}` just reads) | `BarInfo` |
| `bar.drag` | `{ phase: 'start' }`, then `{ phase: 'move', dx, dy }` (screen pixels from the start), then `{ phase: 'end' }` | `BarInfo` |

`BarInfo = { open, side: 'left'|'right', up: boolean, width, bubble }`: the pill grows to `side` of the circle (left when there is no room on the right), Sabi's words (`bubble` = their height in px, 0 = none) go above the pill, or below when `up` is false. Event `bar` carries a new `BarInfo` whenever it changes (for example the side flips during a drag).

The page decides click or drag: a press on Sabi that moves less than 5 px is a click (close into the circle / open), more is a drag. Closing: the page shrinks the pill first, then calls `bar.layout { open: false }`. Opening: the page calls `bar.layout { open: true }` first, then grows the pill. Closed, the circle still shows the task (ring, colour, face); the page opens the bar by itself when Sabi needs the person.

`Task.answer: string | null`: words Sabi answers with when the task was a question. The bar shows them in the bubble, the Computer page under the steps.

### Engine facts (v3, built 3 Dec 2026 evening: the owner's five failed tasks)
- `Task.answer: string | null` is set when the planner answers a question in words (action `answer`: "What apps do I have?", "What is open now?", "How do I …?"). It may hold several lines (`\n`), plain words, at most 1500 characters. The task then ends `done` with ONE step of kind `'done'` whose `say` is a one-line summary; nothing on the computer was touched. `HistoryItem.answer: string | null` keeps it (typed words redacted as in steps).
- Opening a web address is one step: `Step.kind: 'open'`, `target` = the host (`"oladapo.dev"`). It works whether the browser is open or not.
- `Step.status` is honest: a step Sabi could not do is `'failed'` and its `say` ends with `Not done: <why>.` (for example "Firefox did not have the keyboard, so the keys were not sent"). In Do it for me Sabi never asks the person to do its work.
- An `open` step for an app that runs but cannot be read says so in its `say` ("Zen Browser is open, but it does not let Sabi read it.") and is `'done'`, not an error.
- The real-input question (`realInput: 'ask'`) is ONE `'yesno'` question per task: "This needs the real mouse and keyboard. May I use them for this task? …". The planner's own `'text'` questions come at most once per task in Do it for me; "nothing changed, what should I do?" is asked only in Do one step (in Do it for me the task ends with a plain `error` instead).
- No new `Step.kind`; no other new State fields.

## Version 4: Teach me

A fourth mode, `mode: 'teach'`. The owner's words: "I said teach, not just go off and do stuff. Teach me: draw around where I should click, lecture me on every part of the app, let me point at things and ask what they are for and how to use them, then teach me the basics of what I want to do." In this mode Sabi NEVER clicks or types in the app. It may open the app, make it fill the screen (with a yes), draw rings, talk, and check what the person did.

A task is a lesson when the person chose Teach me, OR when their words ask to be taught ("teach me", "show me how", "how do I", "learn", "explain", "what is this for") whatever mode is selected. The engine decides this in code and sets `Task.mode = 'teach'`.

### Shape
```ts
Task.lesson: {
  title: string,                 // "LibreOffice Calc: do sums"
  phase: 'tour' | 'practice' | 'done',
  parts: { n: number, kind: 'part' | 'do', name: string, status: 'todo' | 'now' | 'done' | 'skipped' }[],
  at: number,                    // index into parts of the one shown now
  say: string,                   // what Sabi says about the part shown now: 1 to 4 short plain sentences
  picking: boolean,              // true while Sabi waits for the person to click a thing on the screen
} | null
```
- `kind: 'part'` is a stop on the tour: a named part of the app (menu bar, formula bar, the grid, a cell, the sheet tabs, …), ringed on the screen, explained in `say`: what it is, what it is for, when you use it.
- `kind: 'do'` is a practice step toward what the person wants (after the tour): Sabi rings the thing and says what to do; the PERSON does it; Sabi sees that it happened (as in Show me) and moves on by itself, or the person presses "I did it".
- While a part is shown the task's `status` is `'waiting'`. The ring stays on the part.

### Calls
| name | payload | what it does |
|---|---|---|
| `task.next` | – | go to the next part (tour), or skip this practice step |
| `task.back` | – | go to the part before |
| `task.again` | – | say it and ring it again (exists) |
| `task.did` | – | practice: the person did the step (exists) |
| `task.ask` | `{ text }` | a question in the middle of the lesson ("what is this for?", "how do I add two cells?"). Answered about the part shown now (or the thing last picked), in `lesson.say` style; shows as a `Step` of kind `explain` and in `Task.answer`. The lesson stays where it was. |
| `task.point` | – | "What is this?": `lesson.picking = true`, the ring layer catches ONE click (see below). Sabi finds the thing under it, rings it, and explains it (`Task.answer`, a `Step` kind `explain`). Then back to the lesson. |
| `task.point.cancel` | – | stop picking |

New `Step.kind` values: `'explain'` (Sabi explained a part or answered) and `'do'` (the person's practice step).

### The ring window while picking
Engine → ring page: `pick` `{ on: boolean }`. While on, the ring window takes mouse input (not click-through), shows a crosshair pointer and the line "Click the thing you want to know about. Esc to stop." The page calls `window.sabi.call('ring.picked', { x, y })` (pixels of that monitor) on the click, or `ring.picked { cancel: true }` on Esc / right-click. The engine turns pick off at once (click-through again) before it does anything else, so the person's click never reaches the app twice and the screen is never left blocked: a hard timeout (20 s) also turns it off.

### Engine facts (v4, built 3 Dec 2026 night)
- **Which tasks are lessons** (code, `lib/teach.cjs` `wantsLesson`): `mode: 'teach'` from `task.start` or from `Settings.mode` (now accepts `'teach'`), OR words that ask to be taught, whatever mode is chosen: "teach" (also slips like "teahc me", "tech me"), "learn"/"lern", "explain", "show me how", "how do I / how can I", "how to", "lecture", "tutor(ial)", "walk/guide me through", "what is this for", "what does it do". Not lessons: "show me my files", "open Calculator and work out 12 times 7", "teach me nothing, just do it", "do it for me: …". The task then has `mode: 'teach'` (so the page can show Teach me even when the person had Do it for me selected). Changing `Settings.mode` during a lesson does not change it.
- **In a lesson Sabi never clicks, types, presses keys or scrolls in the app** (refused in `act()` in code; the lesson planner returns no actions at all). Allowed: open the app, make it fill the screen, rings, words, reading.
- **Filling the screen** asks ONE `'yesno'` question first, only when Sabi cannot know the window's place otherwise: "To draw around the parts of <App>, <App> must fill the screen. May Sabi make it fill the screen now? Sabi will not click or type in <App>." (its Maximize button when the title bar has one, else Super+Up through the control session, only when real input is not "no" and the app is the active window). No yes, or no way: the lesson goes on **without rings**, and every part's `say` ends with where it is in words ("It is at the top left of the window.").
- **`task.start` while a lesson runs** (and is not finished) is a QUESTION: it answers `{ id: <the lesson's id>, asked: true }` and works like `task.ask`. The bar may simply keep calling `task.start` for what the person types.
- `task.ask` / `task.point` reject with a plain sentence when no lesson runs. `task.point` also rejects when the ring window is not there (`perms.point` not `ok`). `task.point` while a part is being prepared is remembered and runs as soon as the lesson waits.
- **"calc" alone** (no words about sheets or sums) asks first: `'yesno'` "Do you want to learn LibreOffice Calc? Press No for Calculator." (in Do it for me / Do one step: "Do you mean LibreOffice Calc? Press No for Calculator."). One request never opens two apps: in Do it for me a planner `open` of a second app the person's words do not name is refused (a `failed` `open` step: "… Not done: you asked for X, so Sabi does not open a second app.").
- `Task.lesson` is sent with every `task` event while a lesson runs (shape above). `lesson.say` is what Sabi says NOW: the part's words, an answer, an explanation, or ONE kind sentence after a wrong practice action ("You clicked D7. That is a different cell. Click A1."). When the step is already true before the person acts (the cursor is already in A1), `say` ends with "(It is already so: press "I did it" when you have done it.)".
- Each part is one `Step`: tour parts `kind: 'explain'`, practice `kind: 'do'`; `target` = the part's name. A practice step's `say` gets " You did it: <what Sabi saw>." (seen by itself), " You said you did it." (`task.did`) or " (skipped)" (`task.next`/`task.skip`). Questions and "What is this?" add a `kind: 'explain'` step whose `say` is first "You asked: …" and then the answer; `Task.answer` holds the latest answer. At the end `lesson.phase = 'done'`, `Task.answer` = the 2–3 line recap, and one `kind: 'done'` step "The lesson is finished. You did N of M practice steps."
- `task.next` = next part (tour) or skip (practice); `task.back` = the part before; `task.again` = the same ring and words again; `task.did` = done (tour: next; practice: done without proof).
- **Ring page**: tour parts and answers use `ring` `{ …, label: <part name> | 'Answer', kind: 'look' }`; practice uses `kind: 'do'` with label `"You do · <name>"`. A part without a verified rectangle sends `clear` (no ring) instead. Picking: event `pick` `{ on }` (also sent when the engine turns it off); `main.cjs` makes the ring window take the mouse and the keyboard focus while on and registers Esc as a global key when no other task holds it.
- `HistoryItem.lesson: { title, parts: [{ kind, name, status }] } | null` (no rectangles, no typed text).
- Not added: a stand-in page for the lead (the fakes in `desktop/tests/teach.test.cjs` `sheetDesktop()` + `lessonBrain()` drive the whole lesson without a screen and can be reused for one).

## Version 5: real screen units, the screen map, the log

- **Units.** The engine works in real screen units (what apps, the accessibility list and screen pictures use). Electron's own units differ when the desktop text size is not 100% (the owner's 1280x720 screen is "1607x904 at scale 0.797"). `main.cjs` converts at the edge (`lib/units.cjs`): displays given to the engine are real; `ring` / `press` rectangles are converted for the pointer layer's page; `ring.picked { x, y }` from the page is converted back. The page itself needs no change.
- **Screen map.** When the accessibility list leaves a large part of the app window uncovered (for example LibreOffice's Tabbed ribbon), Sabi takes ONE picture of that app's window, reads its words on this computer (`lib/ocr.cjs`) and asks the vision model only for things without words. Lessons and answers may only name things on the map; place words are written by code. A lesson that took a picture starts with a `Step` of kind `look`: "Sabi looked at a picture of <App>."
- **Log.** `<userData>/helper.log` (about 1 MB, one old file kept; never typed text, document content, file names or keys). Call `log.open` → `{ file }` opens the folder; also Help → "Open the log folder".

## Version 6: reports

- `State.version: string`: the desktop app's version (`desktop/package.json`, for example `"0.2.2"`).
- `Settings.telemetry: boolean` (default `true`): "Share usage and error reports" (docs/reference/TELEMETRY.md). Set it with `settings.set { telemetry: false }`. Off: nothing more is sent from the main process, and the reports still waiting (in memory and in `<userData>/telemetry-queue.json`) are deleted. `SABI_TELEMETRY=off` turns reports off whatever the setting says; dry runs, the self-test and `--drive` scripts send nothing unless `SABI_TELEMETRY=test`.
- The main process sends to `POST <server>/api/t` (the configured `Settings.server`) without an `Origin` header, with `ctx.app = 'desktop-main'`. Its events and props are the "Desktop app, main process" rows of docs/reference/TELEMETRY.md; failure reasons are the fixed codes in `lib/telemetry.cjs` `REASONS`.
- The anonymous id is kept in `<userData>/telemetry-id`. No new calls, no new events to the page.
