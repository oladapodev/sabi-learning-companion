# Development guide

## What you need

- Node 22 or newer (developed on Node 24) and npm.
- For browser tests: `npx playwright install chromium`.
- For the desktop app on Linux: Python 3 with GObject (`python3-gi`), AT-SPI (`gir1.2-atspi-2.0`), GStreamer with the PipeWire plugin, and a desktop with xdg-desktop-portal (GNOME is the tested one).

## Set up

```bash
npm install
cp .env.example .env      # add GROQ_API_KEY or DEEPSEEK_API_KEY; voices are optional
cd desktop && npm install # only if you work on the desktop app
```

## Run

| What | Command | Where |
|---|---|---|
| Web app with hot reload, and the API | `npm run dev` | web `http://localhost:5173`, API `http://127.0.0.1:8787` |
| One process, built app | `npm start` | `http://127.0.0.1:8787` |
| Desktop app | `npm start` in one terminal, `npm run desktop` in another | loads the built app from port 8787 |

The desktop app shows the **built** web app. After a change in `src/`, run `npm run build` (or restart `npm start`) or the window shows the old interface.

## Check your work

```bash
npm run typecheck          # TypeScript
npm test                   # unit tests for src/ and server/ (vitest)
npm run e2e                # browser tests: board, voices, a class, the library, landing, accounts, sync, sign-in link
cd desktop && npm test     # unit tests for the desktop engine (node:test)
```

Everything together: `npm run check`.

The browser tests start their own server with a throwaway data folder. Never point tests at `data/sabi.db`: that file holds real accounts.

## Working on the interface

- The design system is `src/ui.css` (tokens and primitives: `ui-btn`, `ui-input`, `ui-ask`, `ui-chip`, `ui-seg`, …). Use it; do not add new one-off styles for things it already has.
- Read the rules in the [product overview](../product/OVERVIEW.md) first: plain words, flat look, motion that belongs to Sabi.
- Sabi the character is `src/app/Sabi.tsx` (the rig is in `shared/`). One Sabi on screen at a time.
- The desktop pages (`src/app/pages/Computer.tsx`, `ComputerBar.tsx`) can be built in a normal browser with a stand-in for `window.sabi`: any object with `call(name, payload)` and `on(event, handler)` that follows the [bridge contract](../../desktop/APP_CONTRACT.md).

## Working on the desktop engine

The engine must never be tested on your own desktop by accident: it can move the mouse, press keys and take pictures. Two safe ways:

**A hidden display, no real input**

```bash
cd desktop
HOME=$(mktemp -d) SABI_DRY=1 xvfb-run -a -s "-screen 0 1440x900x24" ./node_modules/.bin/electron --ozone-platform=x11 --no-sandbox . --self-test
```

`SABI_DRY=1` logs input instead of sending it. A throwaway `HOME` keeps your own settings, history and files out of it. Use `--drive=<script.cjs>` to run a script inside the app; the script gets the windows, the engine and the settings.

**A throwaway desktop with real apps**

`desktop/tests/sandbox/desktop.sh` starts a headless GNOME Shell with its own D-Bus and accessibility buses and a throwaway home. `teach-lesson.cjs`, `teach-map.cjs` and `owner-tasks.cjs` run whole lessons and tasks there against real apps (LibreOffice with a throwaway profile, Calculator, a browser).

Rules that have cost us before:

- Start apps only with a throwaway `HOME` and profile. An app started with the real one shows real file names and tabs, and those can reach the AI provider.
- Never send a picture of a real desktop to a model while developing.
- Test at more than one screen scale. A laptop with text scaling reported "1607x904 at scale 0.797" for a 1280x720 screen, and everything that mixed the two units broke (`--force-device-scale-factor=0.796875` reproduces it).

## Where things are logged

- Server: its own output.
- Desktop app: `~/.config/sabi-overlay/helper.log` (Help → Open the log folder), plus `helper-history.json` and `replays/` in the same folder.

## Conventions

- Comments say why, in plain words.
- Pure logic goes in small modules with tests (`desktop/lib/bar-layout.cjs`, `units.cjs`, `screenmap.cjs`, `src/lib/syncPlan.ts`).
- Safety rules are code, on the server and in the engine, with tests. Never only a line in a prompt.
- Commit messages: what changed and why, in sentences.
