# Status

Version 0.2.3, December 2026. This page says what works, how we know, and what does not. "Verified" always says where: a claim checked only in a test desktop is not a claim about a real one.

## Tests

| Suite | Count | Covers |
|---|---|---|
| `npm test` (repo root) | 438 | board layout, class model, router, library, credits, accounts on both stores (local file and Cloudflare D1 behind a fake Worker), email codes, sync, the live talk, usage reports, helper rules on the server |
| `npm test` (`desktop/`) | 153 | app matching, the task loop, judging changes, lessons, the click catcher, the bar's layout, screen units, the screen map, the log's redaction |
| `npm run e2e` | 9 browser suites | board, voices, a class end to end, the library, landing, accounts, sync between two browsers, sign-in with the browser |

## Web

| Part | State |
|---|---|
| Landing page, Learn, top bar | works; the owner approved the look |
| Classes: plan, teach, board, voice, questions, library | works with a Groq or DeepSeek key |
| First-time questions | works |
| Accounts, sessions, credits | work locally and on the website (Cloudflare D1). The account flows were run against the real database on 6 December 2026 |
| Confirming an email address, resetting a password | work in a browser test with a local outbox. On the website the mail goes through Cloudflare Email Service; **no real mail has been received and read by a person yet** |
| Talk with Sabi (live voice, an experiment) | works on a developer's computer with a Google AI key: checked in a real browser with a recorded question played into a fake microphone (Sabi heard it, answered out loud and drew on the board). Not tried by a person with a real microphone. On the website it is on only for signed-in people the owner allowed (an email list on the server or the PostHog flag `live-talk`); **the PostHog flag path has not been tried with a real flag** |
| The question about usage reports | works; before a yes nothing is kept on the device. In PostHog a person appears only after a yes; **not yet confirmed by looking in PostHog** |
| Sync of classes and settings | works; tested with two browsers. Not yet tried between real phones and laptops |
| Sign in with your browser | works in tests; not tried in the real desktop app |
| Guided lesson and replay screens | work; not reviewed since the redesign |
| Phone layout | built; not tested on real phones |
| Hosting | the web app and API run at https://sabi.oladapo.dev: a Cloudflare Worker on the domain passes requests to the server on Vercel, and gives the server its database (Cloudflare D1) and its mail (Cloudflare Email Service). Accounts are open there. The limits per network (sign-ups, wrong passwords) are counted per server instance, not across all of them |

Known: the ElevenLabs key in use returns 401, so the voice falls back to Azure.

## Desktop app (Linux, GNOME on Wayland)

| Part | State | Verified where |
|---|---|---|
| Windows: main window with the web app, the small bar, the pointer layer | works | real Electron on a hidden display; run by the owner on their desktop |
| Small bar: close into Sabi, drag, width, bubble, opens when needed | works | real Electron, hidden display |
| App icon, launcher, AppImage, `.deb` | build and start | hidden display; no real install of the `.deb` |
| Permission flow (Sabi's windows step aside) | works | owner's desktop: they allowed it and ran tasks afterwards |
| Do it for me: Calculator | works | owner's desktop (84 in 22.8 s) |
| Do it for me: open a web address, answer a question in words, remember the last task | works | test desktop only |
| Rings at the right place when the desktop text size is not 100% | fixed | reproduced at the owner's exact scale on a hidden display; **not yet confirmed on the owner's desktop** |
| Teach me: tour, questions, "What is this?", practice | works | test desktop: LibreOffice Calc (Standard and Tabbed) and Calculator. **Not yet confirmed on the owner's desktop** |
| Screen map for apps the list is blind to (Calc's Tabbed ribbon) | words: 10/10 tabs, 4/4 groups, 10/10 worded buttons. Icons without words: found but not placed well enough to ring | test desktop; the local text reader was also run on a real screenshot of the owner's ribbon |
| Calendar: event with times | not working: times are not kept | test desktop |
| Voice reading the steps | wired; never heard in tests | none |
| Sabi's own browser, bringing sign-ins from another browser | built; never run against a real profile | none |

Speed: a step is about 1.6 to 2.4 s on Calculator; most of a task's time is the planner. Groq is often rate limited (429), and the backup takes 1 to 3 s per call.

## Windows

Not working until someone runs it. The screen reader and input helpers for Windows are written, the installer is configured and built by CI, but no test has run on a Windows machine. See [Building the desktop app](guides/BUILDING_DESKTOP.md).

## macOS

Not started.

## Decisions waiting on the owner

- Should "how do I …" with no app named start a lesson (today) or just be answered in words?
- A "do this step for me once" button in Teach me practice (today Sabi never clicks in a lesson).
- A web address in a browser that is already open: a new window (today, so Sabi knows which window) or a new tab?
- The text reader adds about 60 MB to the desktop app; it could be about 15 MB with one data set.
- Where the server will be hosted, and with which database.

## Next

1. Confirm rings and Teach me on a real desktop, and fix what the log shows.
2. Placing icon-only buttons well enough to ring.
3. First run on Windows.
4. A hosted server, so the desktop app works without a local one.
