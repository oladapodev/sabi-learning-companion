# Sabi computer helper (desktop app)

Sabi uses the computer for a person. The person says what they want ("Open Calculator and work out 12 times 7");
Sabi opens the app, then repeats **observe → choose → locate → show → act → check** until the task is done:

- **Observe**: the app's accessibility list (names, roles, states, places) and, when the list is poor or has no
  places, a picture of the screen (Sabi's own windows are blacked out in every picture).
- **Choose**: one call to the Sabi server (`POST /api/helper/step`) returns one checked action and a plain sentence.
- **Locate**: exact places from the list (XWayland apps, or the GNOME add-on's window frame plus the list), else
  from the picture (`POST /api/helper/locate`, one or two passes), else none.
- **Show**: the ring and Sabi land on the thing (`ring.html`), about 150 ms before Sabi acts.
- **Act**: a real click or typing through the control helper; without a place, the app's own accessibility action.
- **Check**: Sabi waits (briefly) for the change it expects; with no change it looks again once, then says so.

Modes: **Do it for me** (by itself), **Do one step** (waits for OK before each action), **Show me** (never acts;
the person does each step and Sabi watches for it). Send, pay, delete, install, sign out and the person's own words
always need a yes; passwords and card numbers are never typed (decided in `server/helper.mjs`).

## Run it

From the repo root: `npm run desktop` (needs the Sabi server on port 8787: `npm run server`, or set `SABI_SERVER`).
The first task that acts asks once for control. Your computer then shows its own window (GNOME: "Share screen /
Allow remote interaction"): choose the screen and allow it. Sabi keeps the system's restore token in its settings
folder, so the system asks only once. Stop at any time: the Stop button, **Ctrl + Alt + Esc**, or Task > Stop.

The window is frameless and can be moved by its top bar and side rail, resized, and made into a small floating bar
(the button at the top right). Its menu (Sabi, Task, View, Help) opens with a right-click on the window or F10.

## Install and build

The app is called **Sabi** (package `sabi-desktop`, app id `dev.sabi.app`, version from `package.json`). Its
settings, history, sign-in and permission token stay in `~/.config/sabi-overlay` (the folder it always used; the
packaged app uses it too, so nothing moves). Icons are in `build/` (`icons/<size>.png`, `icon.ico`, `tray.png`).

**The server.** The app shows the Sabi web app from a Sabi server. The server holds the secret keys (`.env`), so it
is never packed into the app and the app never starts it. The address is a setting (Settings, `server`); the
`SABI_SERVER` environment variable overrides it, e.g. `SABI_SERVER=https://sabi.example sabi`.

**Start flags.** `--bar` starts as the small bar. Starting Sabi while it runs brings the running one forward
(with `--bar`, it switches to the bar).

Run these in `desktop/`:

| What | Command |
| --- | --- |
| Run from the code | `npm start` |
| Add Sabi to this computer's app menu (runs this checkout) | `npm run desktop-entry:install` (try first: `bash scripts/install-desktop-entry.sh --prefix "$(mktemp -d)"`) |
| Remove it again | `npm run desktop-entry:uninstall` (`-- --dry-run` lists the files first) |
| Unpacked app, quickest check | `npm run pack` → `dist/linux-unpacked/sabi` |
| Linux installers | `npm run dist:linux` → `dist/Sabi-<version>-x86_64.AppImage`, `dist/sabi-desktop_<version>_amd64.deb` |
| Windows installer | `npm run dist:win` → `dist/Sabi-Setup-<version>.exe` |

The installers hold only the app's own files (`main.cjs`, the preloads, `lib/`,
`native/`, the bundled pages, fonts, icons, and `persona.css`/`persona.mjs` from `../shared/`), never `.env`,
`data/`, tests, proofs or pictures. The deb asks for `python3-gi` and the AT-SPI and GStreamer GObject bindings
that the helpers in `native/` use.

Not tested: the Windows installer (cannot be built or run here); installing the `.deb` and the AppImage on a real
desktop (they were built and their contents started on a virtual display); the tray icon picture (no tray on the
virtual display); the "Small bar" launcher action exists only in the dev launcher, not in the installers.

## Files

- `main.cjs` windows (app window + bar, pointer layer, Sabi's browser), the menu, the stop key, the bridge
- `preload.cjs` exactly `window.sabi.call` and `window.sabi.on` (APP_CONTRACT.md); `browserbar-preload.cjs` the browser toolbar's own
- `app.html`, `app.css`, `app.js`, `ring.html`, `app-mock.js` the interface (design lead's; not changed by engine work)
- `lib/engine.cjs` the contract calls, state, history and the step loop (Electron-free; tested with fakes)
- `lib/control.cjs` + `native/linux_control.py` seeing and controlling: app list and launch (Gio), ONE portal
  session (RemoteDesktop + ScreenCast, persist mode 2), PipeWire frames through GStreamer, input through the portal;
  fallback ydotool + the Screenshot portal. `native/win_control.ps1` the Windows twin (**NOT TESTED**)
- `lib/native.cjs` + `native/linux_atspi.py` the accessibility reader; `lib/window-info.cjs` + `gnome-extension/` window places on GNOME
- `lib/apps.cjs` which app a task names; `lib/locate.cjs` the coordinate maths; `lib/vision.cjs` the two-pass locate
- `lib/cookie-import.cjs` sign-ins (cookies) and bookmarks from Firefox, Chrome, Chromium, Brave, Edge into Sabi's browser
- `lib/settings.cjs`, `lib/history.cjs`, `lib/brain.cjs`, `replay.cjs`; `lib/browser.cjs`, `lib/page.cjs`, `lib/surfaces.cjs` Sabi's browser
- `sim/desktop.html` + `lib/sim.cjs` a pretend desktop for dry runs; `scripts/` drivers; `proofs/` measurements

## Dry mode and tests (nothing touches the real desktop)

- `SABI_DRY=1`: the control helper logs every input (`SABI_DRY_LOG`, typed text only as a length) instead of
  sending it, and serves pictures from a file (`SABI_DRY_SHOT`) or a GStreamer test pattern (`SABI_DRY_SOURCE=videotest`).
- `npm test`: engine, matcher, locate maths, cookie import (synthetic profiles), control protocol (dry), task runner.
- `npm run contract-check`: the real window, preload and engine on a virtual display, dry, against the pretend
  desktop. `SABI_CC_BRAIN=script` for a scripted brain. Writes `contract-check-report.json` and `design/screens/helper-v6/`.
- `node scripts/contract-check-run.cjs scripts/brain-bench.cjs`: eleven tasks with the real brain, scored.
- `node proofs/locate-bench.mjs [--p1width=640]`: locate accuracy on pictures of Sabi's own test windows.
- `xvfb-run -a npm run self-test`: windows, bar, pointer layer, menu, bridge.
- `npm run helper:live-check`: **for the owner, on the real desktop** (it moves the mouse and types): Calculator,
  Text Editor (throwaway profile), Files (temp folder); writes `live-check-report.json`.

## Pointing on GNOME Wayland

Native Wayland apps only say where things are inside their own window. The optional GNOME add-on tells Sabi where
each window is: `npm --prefix overlay run helper:extension -- install`, then log out and in. Without it, Sabi finds
the place from a picture instead (slower: one or two extra model calls).
