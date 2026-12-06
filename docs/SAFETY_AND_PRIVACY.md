# Safety and privacy

Sabi can see and use a person's computer. These are the rules, where they live in code, and what data goes where.

## Rules for acting on a computer

| Rule | Where it is enforced |
|---|---|
| Nothing is read from the screen before the person allowed seeing; nothing is clicked or typed before they allowed control | `desktop/lib/engine.cjs` (permission state), the system's own permission window |
| Sabi asks before anything that sends, posts, deletes, removes, pays, buys, orders, installs, uninstalls, signs out, confirms, submits or formats. The person can add words | `server/helper.mjs` (decides `confirm` in code from the name of the thing being used), again in the engine |
| Sabi never types a password, a card number or a PIN. The person types those | `server/helper.mjs`, `desktop/lib/engine.cjs` |
| Apps on the person's never-touch list are never used | engine |
| Sabi never clicks the desktop shell (the top bar, the dock, system menus) or its own windows | engine |
| In Teach me, Sabi never clicks, types, presses keys or scrolls in the app | `desktop/lib/teach.cjs`, `engine.cjs` `act()`; the lesson route returns no actions at all |
| Real mouse and keyboard are used only after a yes (once per task), or never, as the person set it | engine, setting `realInput` |
| Keys go only to the app's own active window | engine |
| Text is typed only where the cursor was seen; a task never ends with a field left half-edited | engine |
| Stop works at once: the Stop button, the stop key, Escape, or moving the mouse | `desktop/main.cjs`, engine |
| While the system asks for permission, no Sabi window is above it | `desktop/main.cjs` |
| "What is this?" can never leave the screen blocked: the click catcher turns off before anything else, on any error, and after 20 seconds | `desktop/lib/pick.cjs` |

The model is never trusted with any of these. Each has unit tests (`tests/helper.test.ts`, `desktop/tests/`).

## What Sabi sees

- **The app's own list of controls** (accessibility): names, roles, values, places. Read on the computer. Document apps are treated carefully: names that look like files, paths or page titles are replaced with a count before anything is sent.
- **A picture of one app's window**, only when the list cannot answer. Never the whole screen. Sabi's own windows and the document area are blacked out. Words in the picture are read on the computer; only what the local reader cannot do (things without words) goes to a vision model.

Settings let the person turn pictures off, keep "only the app" on, and stop Sabi from making apps fill the screen.

## What leaves the computer

| Data | Goes to | When |
|---|---|---|
| The topic and the learner's level and answers | the Sabi server, then an AI provider (Groq or DeepSeek) | a class is planned or taught |
| The words Sabi speaks | the Sabi server, then a voice provider (ElevenLabs, Azure, YarnGPT) | when the voice is on |
| The topic | Wikipedia and Wikimedia Commons | to fetch a summary and pictures |
| The task text, the list of controls of the app in use, the names of installed and open apps | the Sabi server, then an AI provider | a desktop task or lesson |
| A picture of the app window (masked) | the Sabi server, then a vision model | only when the list is not enough |
| Account email, name, password hash, classes, settings | the Sabi server's database: on the website, Cloudflare D1 (through Sabi's own Worker); on a computer, a local file | for accounts |
| The email address and a 6-digit code | Cloudflare Email Service, then the person's mail provider | to confirm an address or reset a password |
| Usage and error reports: event names, counts, timings, the system and version, error stacks | the Sabi server, then the analytics store (PostHog) when one is set up | while reports are switched on |
| Talk with Sabi (the live voice experiment): the sound of the microphone while a talk is on, what is typed into the talk, the topic, the level and what the learner told Sabi about themselves | Google (the Gemini Live API), straight from the browser, with a token that is good for one talk | to understand the learner and to answer out loud. Nothing of a talk is saved by Sabi |

Never sent: passwords typed by the person into apps, the whole screen, other apps' windows, file contents (beyond what a visible control's name shows), the helper's log.

### Usage and error reports

Sabi reports what gets used and what breaks, so problems on a system or a version we cannot see get fixed. The reports hold no content: never a question, a topic, a task, anything typed, a file name, a window title, a name or an email. Sabi asks once whether it may send them. Until the answer, a report carries an id that lasts for one visit and nothing is kept on the device. After a yes, the device keeps one random id and the reports of a signed-in person are joined to their account id (and to their name and email where the owner of the server switched that on, as on sabi.oladapo.dev; the question says which). After a no, nothing is sent. The server does not keep the sender's address. Every event is listed in [the telemetry reference](reference/TELEMETRY.md), and the server drops anything that is not on that list. One switch turns them off for a device: Account → Reports on the web, Computer → Settings → Reports in the desktop app.

Keys for AI and voice providers exist only on the server.

## What is stored

- **Server:** accounts, sessions, credits, synced classes and settings. On the website these are in Cloudflare D1 (database `sabi`); a server on a computer keeps them in `data/sabi.db`. Also `cache/tts` (audio by text).
- **Mail:** a mail holds only what the code is for, the code, that it lasts 15 minutes, and "If you did not ask for this, you can ignore this email." No images, no links that track. The server keeps a hash of the code (never the code), and a hash of the address with a count, for an hour, to limit how many mails go to it. Logs show an address only as `a***@domain` and never show a code.
- **Browser:** preferences in `localStorage`, classes in IndexedDB.
- **Desktop app:** `~/.config/sabi-overlay/`: settings, history of tasks (the task text and the steps), replays, the bar's place, the log (no typed text, document content, file names or keys), the permission token, the sign-in cookie.

Deleting an account deletes its rows on the server. Classes already on a device stay on that device.

## Known gaps

Written here so nobody assumes more than is true.

- After a person signs out on a shared device, settings changed there can still be sent to the next account that signs in on it.
- The desktop history keeps task texts in plain files in the person's own folder.
- The Windows helpers have not been run, so none of the rules above have been checked on Windows.
- The always-ask list is English words. Interfaces in other languages are not covered.
- There has been no outside security review.

## While developing

See the rules in the [development guide](guides/DEVELOPMENT.md): throwaway home and profile for every app a test starts, never a picture of a real desktop to a model, never tests against the real accounts database.
