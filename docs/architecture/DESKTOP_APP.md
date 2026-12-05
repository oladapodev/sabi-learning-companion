# Desktop app

The desktop app is the web app in a window, plus an engine that can see and use the computer. This page explains the engine. The exact calls between engine and interface are in the [bridge contract](../../desktop/APP_CONTRACT.md); every round of measurements is in the [report](../design/COMPUTER_HELPER_REPORT.md).

## Windows

| Window | Loads | Notes |
|---|---|---|
| Main | `<server>/#/computer` | frameless; the web top bar moves it and holds the window buttons |
| Bar | `<server>/#/bar` | see-through, always on top, anchored at Sabi's circle |
| Pointer layer | `desktop/ring.html` (bundled) | see-through, click-through, covers one screen: the ring, the label, Sabi with a pointer, the press ripple |

The main window and the bar share one browser session, so both are signed in. Only pages from the configured server get the bridge (`window.sabi`); the main process checks the sender on every call. Other links open in the person's own browser.

### The bar

`desktop/lib/bar-layout.cjs` works out the bar's window from `{ x, y, width, open, bubble }`, anchored at Sabi's circle so the circle never jumps:

- closed: the window is the circle only;
- open: the pill grows to the right, or to the left when there is no room;
- with words: a bubble above the pill, or below when there is no room.

The window cannot be resized by the window manager (that is what once stretched it while dragging). The page decides click or drag: a press on Sabi that moves less than 5 px toggles open/closed, more moves the bar.

## Four modes

| Mode | Who acts |
|---|---|
| Do it for me (`auto`) | Sabi does every step; the person watches and can stop |
| Do one step (`step`) | Sabi shows a step and does it after an OK |
| Show me (`show`) | Sabi points and tells; the person clicks |
| Teach me (`teach`) | a lesson: Sabi shows the parts of the app, answers questions, then the person does practice steps. Sabi never clicks or types here; the engine refuses those actions in code |

Words that ask to be taught ("teach me", "show me how", "how do I") start a lesson whatever mode is selected (`desktop/lib/teach.cjs`).

## The loop (Do it for me)

```
read the app → ask the planner for the next step(s) → check the rules → ring → act → see what changed → repeat
```

1. **Read.** The screen reader lists the app's controls with names, roles, values and places (`desktop/native/linux_atspi.py` through AT-SPI on Linux; `win_uia.ps1` through UI Automation on Windows). The planner is also told what the app shows now ("the display is empty").
2. **Plan.** `POST /api/helper/step` returns the next step, or up to five certain steps at once. The planner also gets the installed apps, what is open, today's date and the last few tasks of the session.
3. **Rules.** The server and the engine both check the step: always-ask words, passwords and card numbers, apps on the never-touch list, the desktop shell and Sabi's own windows.
4. **Ring, then act.** The pointer layer rings the thing first. Then the action: a quiet accessibility action when there is one, or a real click/keys through the control session when the person allowed real input.
5. **Judge.** The engine reads the app again (`desktop/lib/judge.cjs`). "Nothing changed" is fine for steps that may change nothing (clearing an empty display). The same action is never repeated after it changed nothing.

Actions: `open` (an app, or a web address in a named or the default browser), `click`, `type`, `key`, `scroll`, `wait`, `look`, `ask` (a real question, at most one per task), `answer` (words only, touches nothing), `done`.

## Seeing the screen

**List first.** The accessibility list is exact and private. Things inside a zero-size container are treated as not on screen (`desktop/native/visible.py`): some apps keep hidden menus in the list.

**Knowing when the list is blind.** `desktop/lib/screenmap.cjs` measures how much of the app window the list covers. A large uncovered band (LibreOffice's Tabbed ribbon reports nothing at all) means the list is poor.

**Then one picture, of that app only.** Sabi takes a picture of the app's window (never the whole screen; Sabi's own windows and the document area are blacked out) and builds a **screen map**:

- words on screen are read **on the computer** with a local text reader (`desktop/lib/ocr.cjs`, tesseract.js with bundled English data): exact boxes, nothing leaves the machine;
- things without words (icon buttons, areas) come from a vision model (`desktop/lib/mapper.cjs`); every box is checked against the exact words, and a box that cannot be trusted gets no ring.

Lessons and answers may only name things on the map. Place words ("between Home and Layout") are written by code from rectangles. A thing that is not found is reported as not seen.

## Where the app's window is

On GNOME with Wayland a program cannot ask where another window is, and the accessibility list gives places inside the window only. So Sabi makes the app fill the screen (its own Maximize button, or Super+Up after one yes) and checks that the window's size equals the screen's work area: then the window **is** the work area and every place is known. If a GNOME add-on (`desktop/gnome-extension/`, optional, not installed by default) gives the rectangle, that is used instead.

### Real units and Electron's units

Apps, the accessibility list and screen pictures use the screen's real units. Electron, through XWayland, scales by the desktop text size: one 1280x720 laptop reported itself as "1607x904 at scale 0.797". The engine works only in real units; `desktop/lib/units.cjs` converts at the edge (displays in, ring rectangles out, clicks on the pointer layer back in). Mixing the two once made Sabi believe it never knew where an app was, so it drew no ring.

## Acting on the computer

`desktop/lib/control.cjs` talks to a long-running helper (`native/linux_control.py`): one xdg-desktop-portal session gives both screen pictures (ScreenCast, read with GStreamer) and input (RemoteDesktop). The system asks the person once; a restore token keeps the yes. While the system's permission window shows, every Sabi window drops "always on top" and gets out of the way.

Apps are started through their desktop entries with accessibility switched on for each family (GTK, Firefox, Chromium/Electron, Qt). An app that is already open is used as it is.

## Teach me

1. Decide it is a lesson. Open the right app (`desktop/lib/apps.cjs`: longer, more specific names win, typos match).
2. Ask once to make it fill the screen, so rings are possible. A no still gives the lesson, in words.
3. Build the screen map if the list is poor.
4. `POST /api/helper/lesson` (`plan`): a tour of 5 to 9 real parts, then 3 to 7 practice steps, then a recap. The server rejects parts that are not on the map.
5. Tour: ring a part, say what it is, what it is for and when it is used. Next, Back, Say it again.
6. "What is this?": the pointer layer catches one click (`desktop/lib/pick.cjs`, off again before anything else happens, and after 20 s whatever happens). Sabi finds the thing under it and explains it.
7. Questions typed during a lesson are answered about the lesson and never start a new task.
8. Practice: Sabi rings where to act and watches for the change; a wrong action gets one kind sentence.

## Settings, history, log

- Settings: `<userData>/helper-settings.json` (mode, speed, always-ask words, apps never to touch, pointer look, voice, real input, pictures, fill the screen, small bar on start, server address).
- History: `<userData>/helper-history.json`.
- Log: `<userData>/helper.log` (about 1 MB, one old file kept; never typed text, document content, file names or keys). Help → Open the log folder.

`<userData>` is `~/.config/sabi-overlay` on Linux (the name is kept from the first version so nobody loses settings).

## Windows

`desktop/native/win_uia.ps1` and `win_control.ps1` exist and the installer is configured, but nothing on Windows has been run. Treat Windows as not working until tested. See [Building the desktop app](../guides/BUILDING_DESKTOP.md).
