# Verification log (2026-11-30)

## Update 2: learner-led companion, shared board, desktop overlay

| Check | How | Result |
|---|---|---|
| Unit tests (26) | `npm test` | pass. Covers: lesson waits (no auto-advance), choices; board step accepts a circle round one yam and rejects one round all yams with a tutor mark; ignores eraser strokes; practice tag step diagnoses the PAID tag; questions answered without advancing; unknown questions get an honest "can't answer"; earlier arithmetic/CSV tests |
| Real-browser E2E | `npm run e2e` | pass. Mouse-drawn circles on the canvas are graded; asks via choice button and typed question; full lesson, CSV, persistence, keyboard, responsive |
| Overlay checker (4) | `cd overlay && npm test` | pass: correct sheet, ₦10,000 in D2 diagnosed, `;` separators and ₦ formatting, empty sheet |
| Real LibreOffice round trip | `localc --headless --convert-to csv` of `Yam,5,1200,2000,=B2*D2,=B2*C2,=E2-F2` | LibreOffice 7/24-series wrote `Yam,5,1200,2000,10000,6000,4000`; checker → ok |
| Display server | `XDG_SESSION_TYPE` | `wayland`, GNOME, XWayland `:0`, 1280×720, Xft.dpi 77 |
| Overlay window | `npm run desktop:self-test` + `xprop`/`xwininfo` | X11 window "Sabi overlay": `_NET_WM_WINDOW_TYPE_DOCK`, STICKY, depth 32 (ARGB), 1280×720 at 0,0, viewable; callout rendered; after emergency stop hidden with 0 callouts |
| Global shortcut | Electron `globalShortcut.register` | reported registered. Not verified to fire while a Wayland-native app has focus |

**Not verified (needs a person at the screen):** what the overlay looks like over LibreOffice, whether the dock window actually stays above Wayland-native windows, click-through behaviour with a real mouse, the GNOME screen-share portal dialog and preview (GNOME denies programmatic screenshots, `org.gnome.Shell.Screenshot` → AccessDenied), and the full Calc lesson by a learner. The scripted tutor answers only a fixed set of questions. Still no AI model.

## Update 1 (first prototype)

Environment: Dell Latitude E7240 (i5-4310U, 11.6 GiB), Linux, Node 24.16.0, Playwright Chromium headless shell 1255.

## Observed passing checks

| Check | How | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | pass |
| Unit tests (22) | `npm test` | pass: naira parsing (`₦10,000`, `N1,200`, `NGN 500`, spaces, decimals, rejects junk); yam 5×1,200 / 5×2,000 → 10,000 / 6,000 / 4,000, −500 transport → 3,500; tomato practice 40,000 / 28,000 / 12,000; losses; totals; CSV round-trip incl. quotes/commas and formula guard (`=`,`+`,`-`,`@` prefixed with `'`); lesson state machine (₦10,000 in unit price diagnosed + retry, profit misconceptions, input steps can't be skipped, practice narration contains no answers) |
| Production build | `npm run build` | pass |
| Real-browser E2E | `npm run e2e` (Chromium, 1366×768, captions mode) | pass: labels visible; Start; **Stop** cancels narration and freezes the SVG (`.halted`), Repeat un-freezes; Slower; target cell highlighted; wrong `10,000` in unit price → hint scene + targeted caption, same cell kept, retry accepted; revenue-as-profit diagnosed; practice answers not in narration, wrong practice answer hinted; practice completed; totals ₦50,000/₦34,000/₦16,000 after lesson; CSV downloaded and its exact header + rows asserted; localStorage persistence across reload; Tab focus; single-column layout at 420px; zero page errors |
| Server, no key | `curl /api/status`, `POST /api/tts` | `{"azure":false}`, 503 with message |
| Server, invalid key | `AZURE_SPEECH_KEY=bogus` | Azure returns 401 → server 502 with message; client shows it and falls back to captions (code path, not re-run in browser) |
| Key not in bundle | `grep -r AZURE_SPEECH_KEY dist` | no match |
| Demo recording | `npm run demo` | real recorded run of the app: `demo/sabi-walkthrough.mp4` (~100 s, captions mode, no audio) |

## Not verified / known limitations

- **Azure en-NG voice not tested live**: no Azure key was provided in this session. The REST call follows Azure's documented TTS endpoint; first-audio latency for Azure is therefore **unmeasured**. The app measures and displays "first audio N ms" for whichever voice actually plays.
- Browser `speechSynthesis` was not heard in testing (headless). On Linux without speech-dispatcher it may be silent; the app shows a notice after 4 s and switches to captions. Browser voices are labelled generic unless `en-NG`.
- Push-to-talk uses browser speech recognition (Chrome/Edge only, may send audio to the vendor). Not tested with a real microphone. Firefox users won't see the Talk button.
- No LLM is integrated. The lesson is scripted and labelled as such. Voice transcripts map to a fixed command set; numbers are checked by deterministic code.
- Narration/animation sync uses speech progress (boundary events, audio `currentTime`, or caption timer). Beats are approximate, not word-exact.
- Reduced-motion CSS exists (animations off, scenes fully drawn) but was not emulated in E2E. Colour contrast not measured with a tool.
- Only one lesson. CSV only, no XLSX. No external Excel/LibreOffice control. Not deployed.
- Not yet tested by real target learners.
