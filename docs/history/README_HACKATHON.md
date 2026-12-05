# Sabi

A Nigerian everyday-skills companion. The first lesson teaches a trader to record sales and understand **revenue vs. gross profit**.

Two parts:

1. **Web lesson** (`npm start`): a learner-led conversation. Sabi explains, then **waits** for the learner to pick a reply, type in the practice ledger, draw on the shared board, or ask a question. Wrong answers get targeted pictures and tutor marks on the board. Includes independent practice and CSV export.
2. **Desktop Helper** (`npm run desktop`): an overlay on top of your real screen to guide you through the same sale in **LibreOffice Calc**. You do all the typing and clicking. Sabi points (you show it the cell), lets you draw on screen, and checks the CSV file you saved, using deterministic arithmetic.

See [BUILD_GOAL.md](BUILD_GOAL.md) for the brief and [VERIFICATION.md](VERIFICATION.md) for what was actually checked.

## Run it

Needs Node 20+ (tested with Node 24.16, npm 12.2).

```bash
npm install
npm run dev          # web on http://localhost:5173, API on 127.0.0.1:8787
```

Or a single production-style process:

```bash
npm start            # builds, then serves dist/ + API on http://127.0.0.1:8787
```

Checks:

```bash
npm run typecheck
npm test             # unit tests: arithmetic, naira parsing, CSV round-trip, lesson state machine
npm run e2e          # real Chromium walkthrough of the whole lesson (needs Playwright's Chromium: npx playwright install chromium)
npm run demo         # same walkthrough paced for viewing, records demo/sabi-walkthrough.webm
```

## Primary voice (current decision)

ElevenLabs **English** (`eleven_flash_v2_5`) through the server proxy `GET|POST /api/tts`, streamed to the browser.

| Env | Default | Notes |
|---|---|---|
| `ELEVENLABS_VOICE_FEMALE` | `cgSgspJ2msm6clMCkdW9` Jessica (American English) | swap-in: `yvZYgGQRqLg9Q8UIL7VX` Ifeoma (Nigerian, paid plan) |
| `ELEVENLABS_VOICE_MALE` | `TX3LPaxmHKxFdv7VOQHJ` Liam (American English) | swap-in: `FwuHn0Eo7p0DRprtUd4I` Chinedu (Nigerian, paid plan) |
| `ELEVENLABS_MODEL` | `eleven_flash_v2_5` | |
| `SABI_TTS_FIRST_BYTE_MS` | 2500 | after this, the server switches to Azure en-NG |

Fallback order: ElevenLabs, then Azure `en-NG-EzinneNeural` / `AbeoNeural` (same response), then captions. Measured first audio: Jessica 727 ms, Liam 415 ms.

## Voices and languages (background)

Under **Voice settings** you pick a **Language** and then a **Voice**. Language support comes from `shared/languages.mjs`, a capability matrix built from what each provider actually lists, and the server exposes it at `/api/languages`. A language or gender is only offered when a provider voice explicitly lists it **and** the lesson text exists in that language. Sabi never quietly swaps in English.

| Provider | What it really does | Status |
|---|---|---|
| Azure `en-NG-EzinneNeural` (female), `en-NG-AbeoNeural` (male) | Nigerian-**accented English only** | default. Both voices return audio live |
| **YarnGPT (preferred)** (`YARNGPT_BASE_URL`, `YARNGPT_API_KEY`, optional `YARNGPT_FEMALE_VOICE`=mary / `YARNGPT_MALE_VOICE`=jude) | 16 voices. Each one lists english, pidgin, hausa, yoruba and igbo. **The catalogue has no gender field** | key works. All 5 languages synthesise (HTTP 200) for `mary` and `tayo`. Nobody has listened yet and no native speaker has reviewed them. See `demo/yarn-samples/` |
| ElevenLabs Jessica/Liam | American English | **rejected by the user.** Hidden unless `SABI_SHOW_AUDITIONS=1` |
| Browser voice / captions | generic / none | no keys |

The lesson is written in English. When YarnGPT is configured, Pidgin, Yoruba, Igbo and Hausa use YarnGPT's machine translation (`target_language`) and carry the label **experimental, not reviewed by a native speaker**. Without YarnGPT they show as unavailable. Server calls are queued one at a time with a 429 retry, and text is sent in sentence chunks of at least 40 characters. Translated narration currently takes 5–17 s before the first audio arrives. Turning them on needs lesson text in that language that a native speaker has reviewed. YarnGPT voices go under "gender not stated" because the provider does not say whether a voice is male or female, and Sabi does not guess from names.

Speech recognition and translation for these languages are **not verified**. YarnGPT documents ASR and `target_language` translation, but neither has been tested or reviewed.

## AI answers to learner questions

When `GROQ_API_KEY` (primary, `openai/gpt-oss-120b`) and/or `DEEPSEEK_API_KEY` (backup, `deepseek-flash`) are in `.env`, questions typed or spoken in **Ask** go to `/api/tutor`. The reply streams back sentence by sentence, each sentence is spoken with the Azure voice as it arrives, and **Stop** cancels the stream and the audio.

- The header says which parts are scripted (lesson steps, checks, hints) and which are live AI (your questions).
- Guard (`shared/guard.mjs`, tested): every sentence is checked before it reaches the learner. Sentences that contain the answer to the current or a later step (digits or words, e.g. "ten thousand") are replaced with "I will not give you that number…". Jargon (debit/credit/journal…) and links/commands are dropped. At most 4 sentences.
- The model may request one lesson action from a whitelist (`show_me`, `highlight_target`, `repeat_step`, `none`). It cannot edit the book, mark answers or control the computer. Arithmetic is always checked by Sabi's own code.
- If Groq fails, DeepSeek is tried and a notice is shown. If both fail, a scripted answer is shown and labelled "scripted answer".
- `npm run ai:live` / `npm run ai:fallback` run live browser checks (they use real API calls).
- **🔊 Hear Sabi's Nigerian voice** (header): live Azure sentence if configured, otherwise the recorded sample `demo/sabi-nigerian-voice.mp3`, labelled as recorded.

## Desktop Helper (overlay over real apps)

```bash
npm run desktop              # installs Electron in overlay/ the first time, then opens the helper panel
npm run desktop:self-test    # automated smoke test: overlay geometry, callout, emergency stop
```

- **Click-through ON** (default): your clicks pass to the app underneath. Turn it off or use **Draw on screen** to annotate.
- **Show me where**: click the cell you are working on; Sabi circles it and shows the instruction there. Sabi cannot see where cells are by itself.
- **Check my sheet**: reads `~/Documents/Sabi/sales-book.csv` after you save in LibreOffice (Ctrl+S → *Use Text CSV Format*). Formulas such as `=B2*D2` are saved as values by LibreOffice and checked.
- **Emergency stop**: red button, or **Esc** while the overlay is focused. It hides the overlay, clears marks and stops screen sharing. `Ctrl+Alt+Esc` is registered but may not fire on GNOME Wayland while another app is focused.
- **Screen sharing** is optional and goes through the system's own picker (xdg-desktop-portal on GNOME). The panel shows a red "sharing" state and a live preview, and the overlay shows a red badge. In this version Sabi does **not** analyse, record or upload the stream.
- 🔊 **Read aloud** speaks the current step with the Azure en-NG voice through the Sabi server (`npm start` must be running). Emergency stop also stops the voice.
- Never does: click, type, or control other applications.

Platform notes (this laptop runs GNOME on **Wayland**): native Wayland windows cannot keep themselves above other apps or read global coordinates, so the helper relaunches itself under **XWayland** (`--ozone-platform=x11`) as an ARGB dock window covering the screen. GPU acceleration is off because the Haswell GPU process crashed during testing.

## Voice modes (status is always shown in the header)

| Mode | What it is | Needs |
|---|---|---|
| **Azure en-NG neural voice** | Live Nigerian-English TTS (`en-NG-EzinneNeural` / `en-NG-AbeoNeural`) through the local server. Key never reaches the browser. | `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` in `.env` |
| Browser voice | `speechSynthesis`. Labelled **generic, not Nigerian** unless the OS actually has an `en-NG` voice. | Nothing; may be silent on Linux without a speech engine (falls back to captions with a visible notice) |
| Captions only | Silent, timed captions drive the animation. | Nothing |

```bash
cp .env.example .env   # then fill in the Azure values; .env is git-ignored
```

The 🎤 **Talk** button (push-to-talk) uses the browser's built-in speech recognition where available (Chrome/Edge). That may send audio to the browser vendor, so it only listens while pressed. Spoken commands map to a fixed set of actions (repeat, slower, show me, stop, let me try, next, or a number answer); numbers are always checked by deterministic arithmetic.

## What's honest to know

- The lesson is **scripted**, not generated by an AI model. The header says so.
- The ledger is a **practice ledger inside Sabi**, not Microsoft Excel or LibreOffice.
- Export is **CSV** (UTF-8, opens in Excel/LibreOffice/Google Sheets). No XLSX.
- See [VERIFICATION.md](VERIFICATION.md) for limitations.

## Accounts and credits

Sabi keeps its own accounts; no outside service is involved. Server: `server/accounts.mjs` (routes, sessions, credits) and `server/store.mjs` (storage). Client: `src/lib/account.ts`.

- **Storage**: SQLite through Node's built-in `node:sqlite`, in `data/sabi.db` (git-ignored). Set `SABI_DATA_DIR` to put it elsewhere. If that folder is not writable the server uses a file in the system temp folder, and if `node:sqlite` is missing it keeps everything in memory. In both cases, and always on Vercel (its disk is temporary), `/api/account/me` answers `persistent: false`, and accounts can disappear.
- **Sign-in**: passwords are hashed with scrypt (random salt per user). The session cookie `sabi_sid` is HttpOnly, SameSite=Lax, lasts 30 days, and is Secure over https. Only a SHA-256 of the session token is stored. Changing the password signs out every other session.
- **Credits**: one credit is one new class; follow-up questions in a class are free. Guests get 5 classes a day (tracked by the `sabi_gid` cookie), accounts get 20. Balances reset at midnight UTC. Every grant and spend is in the ledger (`GET /api/account/credits`). When nothing is left, `POST /api/explore` answers `402` with a plain message. Buying credits is not built.
- **Routes** (`/api/account`): `POST /signup`, `POST /login`, `POST /logout`, `GET /me`, `POST /profile`, `POST /password`, `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-others`, `GET /credits`, `DELETE /` (with the password). Every write must be `content-type: application/json` from the same site. Errors are `{ "error": "..." }` in plain English.
- **Tests**: `npx vitest run tests/account.test.ts` and `node e2e/account-api.mjs` (real server, temporary data folder, restart check; no `dist/` needed).
- **Limits**: guests can get a fresh allowance by clearing cookies. Rate limits (8 failed sign-ins per 15 minutes per network and email, 10 sign-ups per hour per network) are kept in memory per server instance.
