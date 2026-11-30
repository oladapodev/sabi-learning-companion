# Sabi Desktop Helper (overlay)

Electron helper that points at things on top of real apps (LibreOffice Calc). It never clicks or types into other apps.

- `npm start` runs it, `npm run self-test` runs the automated window/IPC smoke test, `npm test` runs unit tests.
- Screenshots: from the repo root, `node overlay/scripts/screenshot.mjs` writes `design/screens/desktop-*.png` (uses a stub for the Electron bridge).
- Visual system: `sabi.css` (tokens), self-hosted Inter + Kalam in `fonts/`, Lucide icons in `icons.js` (generated from lucide-react), rough.js in `vendor/` for on-screen circles and arrows (fixed seed per shape).
- Panel: 320px frameless, draggable by its header, fits its content height, collapses to a 72px round bubble (red dot while the screen is shared).
- Status: Your turn · Watching your screen (while sharing) · Checking…
- Safety: big red Stop, Esc on the panel or overlay, Ctrl+Alt+Esc / Ctrl+Shift+F12 global shortcuts. Click-through by default. Screen share is a portal-picked preview only.
- Talk opens the Sabi tutor web app (`http://127.0.0.1:5173/`) in the browser. The mic button only turns the microphone on with a level meter, so learners can check it works. No audio is recorded or sent.
- Read aloud uses the Sabi server on port 8787.

## Replays

Each session appends JSON lines `{t, kind, payload}` to `~/Documents/Sabi/replays/desktop-<timestamp>.jsonl`
(`t` = ms since the session started). Kinds: session, step, caption, annotation, check, status, mode, stop, share, voice.

Screen **video is not recorded** (not implemented). The event log never contains pixels.
