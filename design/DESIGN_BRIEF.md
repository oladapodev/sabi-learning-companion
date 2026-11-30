# Sabi redesign brief (v2)

The user's verdict on the current UI: "very bad". It needs to look and feel like a polished product: clean, smooth, well laid out, nice fonts, nothing janky. The bar is to be **better than HeyPapin**. Reference frames from their demo video are in `design/reference/papin-*.jpg`. Study them before writing code.

## What Papin gets right (copy the quality, not the brand)
- One big **infinite dotted canvas**. The tutor **draws live while it talks**: hand-drawn boxes, ellipses, arrows, sticky notes, numbered step badges, check marks, and an inline multiple-choice quiz drawn on the board.
- A **named AI cursor** ("Papin") moves to wherever it is drawing or pointing.
- A **caption pill** at the bottom centre shows the phrase being spoken right now.
- A floating bottom toolbar (status, Select, Pan, Write), zoom % and a "Map" minimap bottom-left, and a thin icon rail on the far left.
- A right-hand chat panel:
  - user bubbles on the right;
  - AI text with small **reference chips** that link to board objects;
  - a "Papin is speaking" indicator;
  - quick-reply chips (Give me a hint / I'm not sure / Skip, Continue / Quiz me);
  - a composer saying "type to interrupt…" with a mic, mode, 1.0x speed, language and a big voice button;
  - a tiny disclaimer.
- Barge-in: the learner can stop it mid-stroke.

## Where Sabi must be better
1. **It waits for the learner.** Every beat ends with a task or question. Sabi checks the answer with deterministic code (arithmetic is never done by the AI) and never just lectures.
2. **Nigerian context and voice.** Use naira, market-trader examples and warm encouraging praise. Voice: ElevenLabs (English for now), with Azure en-NG as the fallback.
3. **Replay.** Every session can be replayed later, and exported as a video.
4. **Real software.** The desktop overlay guides the learner over LibreOffice and other apps in the same visual language.
5. Speed: the first caption shows in under 1 s and voice starts in about 1 s.

## Layout (design for a 1280×720 laptop first, then check 1440×900)
- **Left rail, 56px, icons only with tooltips:** Lessons, Replays, Settings, Help, and a theme toggle.
- **Centre: the board**, filling all remaining space.
  - Dotted grid on warm paper.
  - The lesson title is handwritten at the top-left of the board.
  - **The sales book is a board object:** a hand-drawn table card the learner types into. It is no longer a separate grey spreadsheet pane.
  - Floating bottom toolbar: a status pill, then Select (V), Pan (H), Pen (P), Highlighter, Text (T), Eraser (E), Undo/Redo.
  - Bottom-left: zoom −/%/+ and a collapsible Map.
  - Bottom-centre, above the toolbar: the caption pill.
- **Right panel, 360px, collapsible:**
  - Header: lesson name, "Step 3 of 19" with a thin progress bar, and an overflow menu.
  - Messages.
  - Quick-reply chips.
  - Composer: "Type or speak to interrupt…", mic button with a live level meter, speed (0.75 / 1 / 1.25 / 1.5), voice ♀/♂, language (English only, others "coming soon"), and a big primary Talk button.
  - Footer: "Sabi can make mistakes. Your sums are checked by Sabi's calculator."
- **No provider jargon in the main UI.** "Groq / DeepSeek / Azure / scripted" badges go into a Settings drawer called "Voice & AI", which shows status and latency for each provider. The header shows only a single status pill.
- **Home screen:**
  - Lesson cards (Record your sales, Gross profit, Use a spreadsheet [desktop helper], with more coming soon).
  - A voice picker with a play-sample button.
  - A "Continue where you stopped" card.
  - A Replays list.

## Visual system
- **Fonts:** self-host with @fontsource, no CDN.
  - UI: **Inter**, weights 400/500/600, with tabular numbers for money.
  - Board handwriting: **Kalam** (OFL), 400/700. It is readable for lower-literacy learners.
  - Never use handwriting for numbers inside the sales book. Use Inter tabular there.
- **Colour tokens** (CSS variables, with light theme first and a dark theme second):
  - paper `#FBFAF7`; dots `#E4DFD5`; ink `#1E2125`; muted `#6B6F76`; line `#E8E4DC`
  - primary (Sabi green) `#0F7B4F`; primary hover `#0B643F`; primary tint `#E3F2EA`
  - attention red `#E5484D`; note amber fill `#FFF3D1` with stroke `#E9A100`; focus blue `#3B6EF5`; success `#2F9E5B`
- **Spacing:** 4px grid. Radii 10px for controls and 14px for cards.
- **Shadows:** `0 1px 2px rgba(0,0,0,.06), 0 4px 16px rgba(0,0,0,.06)`.
- **Hit targets** are at least 40px.
- **Contrast** must meet WCAG AA.
- **Icons:** lucide-react only. No emoji in chrome.
- **Motion:**
  - Strokes draw progressively, about 350–700 ms per shape, eased.
  - The camera eases to the focus area (400 ms).
  - Panels slide in 200 ms.
  - Honour `prefers-reduced-motion`.
  - Hold 60fps and never cause layout shift.

## Board engine
- SVG scene graph in React inside a pan/zoom viewport (pointer events plus wheel/pinch zoom).
- **rough.js** (MIT), with a fixed seed per object so shapes don't jitter on re-render, for boxes, ellipses and arrows.
- **perfect-freehand** (MIT) for the learner's pen and highlighter strokes.
- Do **not** use tldraw, because its licence key and watermark don't fit here.
- Object model: `{id, kind, x, y, w, h, style, text, author: 'sabi'|'learner', createdAt}`.
  - Kinds: note, box, ellipse, arrow (bound to object ids), text, table (the sales book), badge (numbered step), check, cross, circle-highlight, underline, quiz (question plus 2–4 options the learner clicks), and freehand.
- **The AI never sends raw pixel layout.** It sends semantic ops (for example "note near X", "arrow from A to B", "circle cell revenue.row1"). A layout helper places them in free space, clamps everything into view and wraps text.
- **Validator** (unit-tested): drops unknown ops and fields, caps the op count per beat, and blocks answers (reuse `shared/guard.mjs`).
- **Sabi cursor:** a small pointer with a "Sabi" label. It glides (with easing) to each op before drawing and rests near the learner's target while waiting.
- **Learner interaction:** select any object to get a floating chip, "Ask Sabi about this", which sends that object's context. The learner can move, draw and erase their own items. Sabi's items are lockable.

## Tutor protocol (streamed)
- `/api/tutor` streams **beats** as NDJSON: `{say: "one short sentence", ops: [...], wait?: {type:'answer'|'click'|'type', target}}`.
- When each beat arrives:
  1. Show the caption and the chat text immediately.
  2. Start TTS for that sentence.
  3. Animate the ops while it speaks.
- When `wait` is set, stop, show the status "Your turn", and highlight the target.
- **Barge-in:** typing, mic speech, a click on the board or Esc does all of the following:
  - stops audio within 100 ms;
  - snaps any in-progress stroke to its finished state;
  - cancels pending beats;
  - sends the interruption, with board context, to the model.
- One **status pill** with these states: Ready · Listening (with a level meter) · Thinking · Speaking + drawing · Your turn · Offline (scripted). Errors appear as plain-language toasts, never stack traces.

## Replay (a must-have)
- **Recorder:** an append-only event log `{t, kind, payload}`. It records:
  - every board op from both Sabi and the learner, including in-progress pen points (throttled);
  - camera moves, chat messages, captions, status changes and quiz answers;
  - audio clip references.
- **Audio** goes into IndexedDB (or the server cache), keyed by content hash.
- **Replay player:** it opens from the Replays list.
  - Same board, read-only.
  - Bottom transport: play/pause, scrubber with chapter markers (one per lesson step), ±5 s, speed 0.75–2x, and captions.
  - Clicking a chat message seeks to that moment.
- **Export as video:**
  - Render the replay into an offscreen canvas at 1280×720 (board, cursor and caption).
  - Mix the audio clips with WebAudio and record with MediaRecorder to WebM, then offer "Download video".
  - Show a progress bar, and allow cancel.
- Sessions save automatically. The learner can delete a replay, and every replay has its own export button.

## Desktop helper (overlay over real apps)
- Use the same tokens, fonts and rough.js renderer for the on-screen circles and arrows, so it looks like the board.
- **Compact floating Sabi panel**, about 320px wide and draggable. It contains:
  - the current step card ("Step 2 of 6 · Type the price in C2");
  - the caption;
  - mic and Talk buttons;
  - Read aloud;
  - Show me where;
  - Check my sheet;
  - a big red Stop.
- Collapses to a small round Sabi bubble.
- Clear status states: Watching your screen (red dot when sharing) · Your turn · Checking…
- Overlay sessions are recorded into Replays as an event log too. Screen video is recorded **only** after explicit consent.

## Quality gates before claiming "done"
- Playwright screenshots at 1280×720 and 1440×900 for each of these, saved in `design/screens/`:
  - home;
  - lesson start;
  - mid-beat drawing;
  - "Your turn";
  - wrong answer with a correction drawn;
  - quiz on the board;
  - replay player;
  - export in progress;
  - settings drawer;
  - desktop helper panel.
- Review each screenshot yourself:
  - no overlap, clipping or scrollbars in chrome;
  - text never truncated mid-word;
  - consistent spacing.
- e2e tests:
  - full lesson using mocked AI and TTS;
  - barge-in stops audio in under 150 ms (measure it);
  - a replay plays back and reaches the end;
  - video export produces a WebM with duration > 0 and an audio track.
- Unit tests: op validator, layout placement, recorder serialise/restore, deterministic checks.
- Live smoke test with real Groq and ElevenLabs: 1–2 calls only. Report the measured caption latency and first-audio latency.
- Commit in small phases:
  1. tokens, fonts and shell layout
  2. board engine
  3. streamed beats and barge-in
  4. sales-book table on the board
  5. recorder and replay
  6. video export
  7. desktop helper restyle
  8. polish pass
