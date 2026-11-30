# Sabi hackathon handoff

Verification date: 30 November 2026. This is a working local demo, not a claim that every item in `design/DESIGN_BRIEF.md` is production-complete.

## Independent final acceptance (20:32 UTC)

Re-ran `npm run check` and `npm --prefix overlay test` against the saved working tree: build and typecheck passed, all 50 web unit tests and all 5 desktop unit tests passed, full canvas lesson/replay/export acceptance passed, and the TTS provider mock suite passed. Escape-to-pause measured 0.6 ms in the mocked acceptance run. The downloaded WebM had a finite 3.081-second duration and both video and audio tracks. These automated timings are not real provider latency. `git diff --check` passed. Real microphone and real-app desktop verification remain limitations below.


## Run the demo

```sh
npm install
npm run dev
# Web: http://localhost:5173, API: http://localhost:8787
# Or serve the production bundle:
npm start
# Desktop helper, in another terminal:
npm run desktop
```

Keep the same browser profile and API server cache for replays. The voice and AI keys belong only in the server's `.env`, never in frontend variables or committed files. No plan upgrades were made. Automated acceptance uses only mocked AI and generated PCM speech clips. Connection warm-up no longer synthesises a hidden extra paid utterance.

## Reliable demonstration path

1. Home: choose female/male voice, optionally play a sample, start **Record your sales**.
2. Sabi captions and draws on the dotted board. It does not advance until the learner responds.
3. Choose **Yes, let's start**, then **Okay, I understand**. Circle exactly one brown yam with the pen. Choose **Okay, I understand**.
4. In the highlighted book cells, type and press Enter: `Yam`, `5`, `1200`. Deliberately enter `10000` for unit selling price to show the correction. Then enter `2000`.
5. Choose **Let me try**. Answer the board quiz with **5 × ₦2,000**. Enter revenue `10000`, total cost `6000`, gross profit `4000`.
6. Continue through the transport discussion. Circle the yellow **Sells ₦5,000** tag for Emeka's tomatoes. Enter revenue `40000`, cost `28000`, gross profit `12000`. Finish.
7. **Watch the replay** opens the recorded board and messages. Seek with the scrubber, chapter dots or message timestamps. Play/pause, ±5 seconds and 0.75–2× work without changing the original lesson.
8. **Download video** renders the replay locally at 1280×720 to WebM with an audio track. Export takes approximately the replay's duration. Leave the tab foreground. The progress indicator has a Cancel button. Each library entry also has its own export button.
9. The lesson overflow menu saves the sales book as CSV. The left rail opens Replays, Voice & AI settings, Help and light/dark themes.

## Implementation delivered

- Preserved and integrated the previous uncommitted canvas redesign, semantic op boundary, deterministic lesson and desktop visual work.
- Self-hosted Inter/Kalam, warm paper/dots, 56px rail, collapsible 360px chat, drawing cursor, captions, accessible labelled controls and laptop-sized targets.
- SVG scene graph with seeded rough shapes, learner pen/highlighter/text, selection/context questions, pan/zoom/map, learner erase, undo/redo for additions/removals, and locked tutor objects.
- Sales book is an interactive board object. Its arithmetic, target steps, geometric stroke checks and quiz grading are deterministic, not AI calculations. Input diagnoses remain on the same step.
- Streamed live answers draw only validated semantic operations and cannot change lesson progression. Scripted contextual answers remain available without providers.
- Barge-in cancels audio, pending beats and live requests, and snaps in-progress tutor strokes. Escape, board interaction, table interaction, first composer input/paste and mic start interrupt.
- Recorder persists board snapshots/mutations, pen progress, camera, captions, chat, status, steps, quizzes and actual audio playback intervals. Resume retains the existing event history.
- IndexedDB transactions commit before replay navigation and close their connections. Replay uses the same read-only scene renderer and original server-cached clips.
- Video export mixes cached audio with WebAudio, records canvas frames with MediaRecorder, embeds the self-hosted fonts, and adds finite WebM Duration metadata. Missing speech clips produce a clear error rather than a silently incomplete export.
- Desktop helper retains the compact draggable panel, shared fonts/tokens, rough annotations, collapse bubble, deterministic CSV checks, explicit screen-share consent and emergency stop.

## Verification commands and artifacts

```sh
npm run check
npm --prefix overlay test
env -u ELECTRON_RUN_AS_NODE npm --prefix overlay run self-test
node overlay/scripts/screenshot.mjs
# Explicit live smoke, never part of the default test suite:
node e2e/live-smoke.mjs
```

- `e2e/canvas.mjs` drives the full lesson using actual mouse pen gestures, a deliberately wrong price, a board quiz, both completed rows and a mocked live question. It measures the real `HTMLMediaElement.pause()` call relative to Escape, verifies that a replay reaches its end, and probes the actual downloaded WebM for finite positive duration plus video/audio tracks.
- Replay/export end-to-end acceptance compresses a copy of the actual captured lesson event log to three seconds. Full-length export is implemented but was not timed as a ten-minute acceptance run.
- `e2e/tts-mock.mjs` exercises the real API against local provider stubs: female/male voice, POST TTS, HTTP 402/429 and first-byte timeout fallback to Azure, accent labels, no exposed key, and interruption closing the upstream audio stream.
- Unit coverage includes deterministic grading, money/ledger, answer guard, streamed parsing, semantic validator (including prototype-name attacks), layout, recorder restore/state, audio offsets and WebM metadata finalisation.
- Screenshots for the required web states at 1280×720 and 1440×900 live in `design/screens/`. Desktop screenshot fixtures replace only the Electron bridge. `acceptance-export.webm` is the actual browser export, not an ffmpeg-generated substitute.
- Electron self-test successfully rendered a callout and hid/cleared the overlay on emergency stop. The environment reported `overlayAlwaysOnTop: false`, so cross-application always-on-top is not certified here.

## Live smoke: actual results, not mocked latency

The bounded smoke issued one tutor request and one speech request. The API may internally fall back to its configured backup. Results are retained in `design/screens/live-smoke.json`:

| Check | Result |
| --- | --- |
| Live AI | Groq returned a valid streamed beat, first beat after **11,183 ms** |
| ElevenLabs | No first audio byte within the configured **2.5 s** budget, switched to backup |
| Actual browser audio start | Azure fallback played after **8,461 ms** |
| API speech first byte | **7,641 ms** including primary timeout/fallback |

**The live sub-second caption / approximately one-second voice target is not met on this connection.** Scripted lesson captions render immediately, but live answers and uncached provider audio depend on network/provider latency. No extra paid retries or account upgrades were attempted to hide this result.

## Remaining limitations and honest blockers

- Only **Record your sales** is a full web lesson. Gross-profit expansion is clearly marked Coming soon. The desktop helper opens separately, not inside a browser iframe.
- Browser speech recognition requires a supported browser, permission and its recognition service. Automated tests do not claim to verify real microphone recognition or Nigerian accent quality.
- The default main voices are honestly labelled American English if those ElevenLabs voices are configured. Azure is Nigerian English. No unverified voice is presented as Nigerian.
- Desktop **Talk** opens the web tutor. Its mic currently displays a local level meter, not end-to-end desktop spoken conversation.
- Desktop logs are JSONL under `~/Documents/Sabi/replays/`; they are not yet imported into the web replay library or exported through the web video pipeline. Explicitly consented screen-video recording is not implemented.
- Actual LibreOffice interaction and always-on-top behaviour across desktop environments still need a human-run desktop demonstration. The helper never remotely clicks or types into other apps.
- Browser replay history is device-local, not cloud-synced. Speech clips are stored by opaque clip ID in the API server cache, not portable IndexedDB content hashes. Deleting the cache or moving to another API server loses those clips.
- Export is real-time and browser-dependent, not an offline faster-than-real-time renderer. Chrome/Edge are the supported demo browsers. Long-session memory, background-tab throttling and alternate WebM encoders have not been certified.
- Learner-object move history is recorded for replay, but move undo/redo is not implemented. Add/remove/erase undo/redo works. Sabi objects are locked rather than exposing a lock toggle.
- Live answers use the streamed beat path, while learner waits come from the scripted deterministic lesson state machine. A general model-driven `wait` protocol is not implemented.
- Historical `walkthrough`, Yarn and old `ai-live` scripts target the former UI. The supported acceptance entry point is `npm run check`; the bounded `live-smoke.mjs` replaces the old live UI smoke for this redesign.
