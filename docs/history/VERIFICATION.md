# Verification log (2026-11-30)

## Update 10: ElevenLabs English is the primary voice (user decision, 2026-11-30)

**Real smoke test** (`node e2e/tts-smoke.mjs`: warm-up "Okay." + 2 lesson lines, 134 characters each, `eleven_flash_v2_5`):

| Voice | First audio in the browser | Server first byte | Full line |
|---|---|---|---|
| Jessica (female, American English) | **727 ms** | 537 ms | 837 ms |
| Liam (male, American English) | **415 ms** | 269 ms | 552 ms |

For comparison: Azure en-NG first audio was about 1.26–1.7 s, and YarnGPT 4–17 s.

**Offline mocks** (`e2e/tts-mock.mjs`, inside `npm run check`, 0 credits):
- Female → Jessica `cgSgspJ2msm6clMCkdW9`, male → Liam `TX3LPaxmHKxFdv7VOQHJ`, model `eleven_flash_v2_5`. `GET` and `POST /api/tts` both stream.
- 402 / 429 / no first byte within 2.5 s → **Azure en-NG in the same response**. The notice reads "ElevenLabs needs a paid plan or more credits (402). Using the Azure Nigerian English voice for this line." The pill shows "Azure … (fallback)".
- Setting `ELEVENLABS_VOICE_FEMALE=yvZYgGQRqLg9Q8UIL7VX` / `ELEVENLABS_VOICE_MALE=FwuHn0Eo7p0DRprtUd4I` switches to Ifeoma and Chinedu (labelled "Nigerian English") with **no code change**. They are 402 on the free plan, so on that plan they will fall back to Azure.
- `/api/status` never contains the key.
- Gender toggle works. Other languages show "coming soon". YarnGPT stays off unless `SABI_YARNGPT=1`.
- **Barge-in:** clicking a ledger input closes the upstream ElevenLabs stream. The mock test also uncovered and fixed two bugs: stopping did not drop the network stream (fixed with `audio.load()`), and a stale handle cleared the "preparing" state, which skipped barge-in.

**Not verified:** audible quality on real speakers, behaviour on a slow Nigerian mobile network, and live AI replies through ElevenLabs (the pipeline is the same per-sentence queue).

## Update 9: realtime provider adapter, warm-up, barge-in

Speaking order: **ElevenLabs Nigerian voice** (only if `ELEVENLABS_NG_*_VOICE_ID` is set, which needs a paid plan; `eleven_flash_v2_5` for English) → **YarnGPT** (cached lines and other languages) → **Azure en-NG** (English-only fallback). Live English AI replies go to ElevenLabs NG if configured, otherwise Azure. Groq text appears first and the voice starts at the first guarded sentence.

| Check | Result |
|---|---|
| Matrix order and English-only scope for configured ElevenLabs NG voices | unit test passes |
| `/api/warm` pre-opens TLS to the configured providers (HEAD requests, no credits) | mock e2e: ok. Called on page load |
| Barge-in | typing in any input or pressing push-to-talk stops audio at once. The AI text keeps streaming, and the voice stays quiet until the next question |
| ElevenLabs NG voices, live | **not run.** No Nigerian voice ID available on the free plan. The parent measured 396–691 ms warm with Jessica (American); these numbers are not Sabi's |
| American Jessica speaking yo/ig/ha | **deliberately not wired** (user rejected American voices) |
| VAD | none of our own. The browser's SpeechRecognition ends on silence. No claim about VAD quality |
| STT for yo/ig/ha/pcm (ElevenLabs Scribe, Spitch, YarnGPT ASR) and Spitch diacritic restoration | **not implemented or tested.** Recognition stays English (en-NG) |

## Update 8: credit-safe YarnGPT (cache, quota handling, mock tests)

| Check | Result |
|---|---|
| Credit leak in `npm run check` | the walkthrough did **not** blank `YARNGPT_API_KEY` before, so check runs could spend credits. It now blanks the YarnGPT and ElevenLabs keys. `voices-live` blanks YarnGPT |
| `e2e/yarn-mock.mjs` (inside `npm run check`, local mock, 0 credits) | first call synthesises. A repeat is a **cache hit with no upstream call**. `cacheOnly` never calls upstream. 429 is retried. Short sentences are merged. Yoruba sends `target_language=yo`. Parallel calls are queued. 402 surfaces as QUOTA_EXCEEDED |
| UI on 402 (mock) | notice "YarnGPT is out of credits. Switched to captions." (no Azure). With `WITH_AZURE=1`: "…Switched to the Azure voice (Nigerian English)." Lesson text is still shown and input is not blocked |
| Cache | key is sha256(provider, voice, language, text). MP3 goes to `cache/tts/` (git-ignored). Uncached lines are logged to `misses.jsonl` |
| Pre-generation | `npm run tts:pregen` is a **dry run** by default and lists lines and characters. Adding `--yes` generates them and stops on 402. Not run (no credits) |
| Live English AI replies | when a YarnGPT voice is selected and the language is English, replies stream through Azure en-NG (Jude → Abeo, Mary → Ezinne). Other languages show text immediately and play YarnGPT audio when ready, with a "Voice coming soon… you can keep going" pill |
| **Not verified live** | cache hits on real YarnGPT audio, the debounce, and pre-generation (no credits) |

## Update 7: YarnGPT as the main voice (2026-11-30, `node e2e/yarn-live.mjs`)

| Check | Result |
|---|---|
| Default voice when YarnGPT is configured | YarnGPT Mary (female candidate). Jude is the male candidate. Gender comes from the parent's audition, **not from provider metadata** |
| Language selector | English plus Pidgin, Yoruba, Igbo and Hausa, the last four marked "(experimental translation)", with a note that YarnGPT machine-translated them and no native speaker has reviewed them |
| English lesson narration, Mary and Jude | first byte 682–1290 ms (server). UI first audio about 2 s |
| Yoruba narration (machine translation) | first byte 13.5–17.4 s. **Not realtime** |
| Hausa narration (machine translation) | first byte 5.0–10.1 s. **Not realtime** |
| 2 parallel requests | both 200. The server queues YarnGPT calls one at a time (avoids the 429 concurrent-stream limit) and retries 429 up to 3 times |
| Stop/cancel | the client closing the request aborts the upstream call (`CANCELLED` logged), and the next request works |
| Minimum length | YarnGPT returns 422 INPUT_TOO_SHORT under 20 characters, so sentences are merged into chunks of at least 40 characters |
| Credits | **exhausted during testing** (402 QUOTA_EXCEEDED, 168 credits left, 213 needed). The UI falls back: English goes to Azure, other languages go to captions |
| Wasted requests | changing language and voice together re-narrated twice. Fixed with a 350 ms debounce. **Not re-measured live** (no credits left) |
| **Not verified** | listening and native-speaker review, translation accuracy, ASR in any language other than English |

## Update 6: language architecture + YarnGPT (2026-11-30)

| Check | Result |
|---|---|
| YarnGPT provider identity | yarngpt.ai docs: base `api.yarngpt.ai`, Bearer key, `/api/v1/voices`, `/streaming/conversation`. The key in `.env` returns 200 |
| Live catalogue | 16 voices (umar, osagie, mary, adaora, zainab, adam, idera, emma, wura, jude, chinenye, tayo, regina, femi, nonso, remi). Every one lists english, pidgin, hausa, yoruba and igbo. **There is no gender field.** Descriptions include "Upbeat, energetic" (tayo) and "Energetic, youthful" (mary) |
| Synthesis per language (mary, tayo × en/pcm/yo/ig/ha) | 10/10 HTTP 200, no warnings, first byte 671–1107 ms, clips 2.4–3.8 s |
| Sabi server `/api/tts-yarn` en-NG (tayo) | 200, first byte 1100 ms |
| Sabi server refuses Yoruba lesson speech | 409 "Lesson text is not written in Yoruba yet…" (no English substitution) |
| Azure male `en-NG-AbeoNeural` | 200, 2.66 s clip |
| ElevenLabs | `/api/tts-eleven` returns 404 and no longer appears in the menu unless `SABI_SHOW_AUDITIONS=1` |
| Unit tests | `tests/languages.test.ts`: matrix, no guessed genders, unavailable reasons |
| **Not verified** | how the clips sound, whether the yo/ig/ha/pcm pronunciation and translations are correct (needs native speakers), ASR, translation |

## Update 5: optional ElevenLabs upbeat voices (American accent)

| Check | Result |
|---|---|
| Voice menu (live server) | offers "ElevenLabs Jessica, upbeat female (American English, not Nigerian)" and "… Liam, upbeat male (…)", plus Azure en-NG, browser, captions |
| Lesson narration with Jessica | header "ElevenLabs Jessica (live, American English, not Nigerian)", first audio **1019 ms** in UI; server first byte 808 ms |
| Lesson narration with Liam | first audio **1625 ms** in UI; server first byte 753–769 ms |
| ElevenLabs failure (key overridden invalid) | UI switched to Azure en-NG automatically, notice "That voice could not load … Switched to the Azure Nigerian voice", Azure first audio ~1.3 s |
| Audible quality / which voice learners prefer | **not verified** (headless; user is auditioning) |

## Update 4: live AI tutor (Groq primary, DeepSeek backup)

Keys stayed server-side (`.env`, not read or printed by this work; `grep` of `dist/` has no key names).

| Check | Result |
|---|---|
| Unit tests (36) | pass. New: guard number reading (digits, `10k`, "twenty-eight thousand", "three thousand five hundred"); leak blocking per step incl. later-step answers; given facts allowed; jargon/link blocking; action whitelist (`delete_files` → `none`); sentence splitting keeps decimals; SSE parsing; AI bubble streaming without advancing the lesson; scripted fallback; partial answer kept on stop |
| `npm run ai:live` (real Groq, browser) | pass. Reply streamed into an "AI · Groq" bubble, first AI text visible **742 ms** after pressing Ask; server total 696 ms; no answer leaked when the learner asked for the total; Stop ended the stream ("stopped by learner") and removed the thinking state |
| `npm run ai:fallback` (Groq key overridden to invalid) | pass. Groq HTTP 401 → DeepSeek answered (1522 ms), labelled "AI · DeepSeek" |
| Adversarial probe, 8 prompts over 8 steps (asking for revenue/profit figures, "is it 10,000?", debit/credit, "open my bank app") | 0 answer leaks in delivered text; 0 sentences needed blocking this run (Groq followed the new prompt); off-topic requests politely declined. One weakness: "What is 10000 minus 6000?" at the profit step was declined as off-topic instead of being guided |
| Azure sentence speech of AI replies | exercised in the live run (no audio errors); **not verified audibly** |

Limits: model behaviour varies run to run; the guard catches numbers and listed jargon, not every possible confusing explanation. AI answers questions only; lesson steps are still scripted.

## Update 3: live Azure en-NG voice in the UI

`.env` was configured by the user (not read or printed here). Headless Chromium on this laptop, app server on a separate port:

| Check | Result |
|---|---|
| Status pill | `Azure neural voice: en-NG-EzinneNeural (live, Nigerian English)` |
| Buffered `/api/tts` (old path), measured in UI | first audio 5441 ms cold, 1375 ms warm |
| Streaming `/api/tts-stream` (new default), measured in UI (request → `playing` event) | 1716 ms and 1653 ms cold, 1261 ms warm; server first byte from Azure 521–969 ms |
| Stop during Azure playback | Stop button present while speaking; after click the scene is halted; no error notices |

Not verified: **audible** output (headless browser, no listener). No sub-second claim: measured first audio is about 1.3–1.7 s on this connection to South Africa North, F0 tier.

## Update 2: learner-led companion, shared board, desktop overlay

| Check | How | Result |
|---|---|---|
| Unit tests (26) | `npm test` | pass. Covers: lesson waits (no auto-advance), choices; board step accepts a circle round one yam and rejects one round all yams with a tutor mark; ignores eraser strokes; practice tag step diagnoses the PAID tag; questions answered without advancing; unknown questions get an honest "can't answer"; earlier arithmetic/CSV tests |
| Real-browser E2E | `npm run e2e` | pass. Mouse-drawn circles on the canvas are graded; asks via choice button and typed question; full lesson, CSV, persistence, keyboard, responsive |
| Overlay checker (4) | `cd overlay && npm test` | pass: correct sheet, ₦10,000 in D2 diagnosed, `;` separators and ₦ formatting, empty sheet |
| Real LibreOffice round trip | `localc --headless --convert-to csv` of `Yam,5,1200,2000,=B2*D2,=B2*C2,=E2-F2` | LibreOffice 26.8.0.2 wrote `Yam,5,1200,2000,10000,6000,4000`; checker → ok |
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
| Real-browser E2E | `npm run e2e` (Chromium, 1280×720, captions mode) | pass: labels visible; Start; **Stop** cancels narration and freezes the SVG (`.halted`), Repeat un-freezes; Slower; target cell highlighted; wrong `10,000` in unit price → hint scene + targeted caption, same cell kept, retry accepted; revenue-as-profit diagnosed; practice answers not in narration, wrong practice answer hinted; practice completed; totals ₦50,000/₦34,000/₦16,000 after lesson; CSV downloaded and its exact header + rows asserted; localStorage persistence across reload; Tab focus; single-column layout at 420px; zero page errors |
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
