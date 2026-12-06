# Configuration

## Server (`.env` in the repo root)

Copy `.env.example` to `.env`. The file is git-ignored. Keys stay on the server and never reach the browser or the desktop app. Sabi starts without any key; features that need one say so plainly.

### AI

| Name | What it is for |
|---|---|
| `GROQ_API_KEY` | first AI provider (classes, plans, the helper's planner and vision) |
| `DEEPSEEK_API_KEY` | backup provider, used when the first fails or is rate limited |
| `GROQ_BASE_URL` | another address for the first provider (tests) |
| `SABI_TEACHER_PROVIDER`, `SABI_TEACHER_MODEL` | force one provider or model for classes |
| `SABI_PLAN_LIMIT` | how many class plans one person may ask for in a short time (default 30) |

At least one of the two keys is needed for classes and for the desktop helper.

### Voices

| Name | What it is for |
|---|---|
| `ELEVENLABS_API_KEY` | first choice voice |
| `ELEVENLABS_VOICE_FEMALE`, `ELEVENLABS_VOICE_MALE`, `ELEVENLABS_MODEL`, `ELEVENLABS_EN_MODEL`, `ELEVENLABS_MULTI_MODEL` | which voices and models |
| `ELEVENLABS_NG_FEMALE_VOICE_ID`, `ELEVENLABS_NG_MALE_VOICE_ID` (and `_NAME`) | Nigerian library voices, when unlocked on a paid plan |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `AZURE_SPEECH_VOICE` | fallback: Azure AI Speech, Nigerian English voices |
| `YARNGPT_API_KEY`, `YARNGPT_BASE_URL`, `YARNGPT_FEMALE_VOICE`, `YARNGPT_MALE_VOICE`, `SABI_YARNGPT` | optional: Nigerian languages |
| `SABI_TTS_FIRST_BYTE_MS` | how long to wait for the first sound before falling back |
| `SABI_TTS_CACHE`, `SABI_AUDIO_DIR` | the audio cache |

With no voice key the app falls back to the browser's own speech.

### Server and data

| Name | Default | What it is for |
|---|---|---|
| `PORT`, `HOST` | `8787`, `127.0.0.1` | where the server listens |
| `SABI_DATA_DIR` | `data/` | where the accounts database lives |
| `SABI_GUEST_CLASSES` | `5` | classes a guest may start each day |
| `SABI_ACCOUNT_CLASSES` | `20` | classes an account may start each day |
| `SABI_REPORTS_CLASSES` | `5` | extra classes a day for someone who said yes to usage and error reports |
| `SABI_PUBLIC_URL` | the request's own origin | the address the "sign in with your browser" link uses |
| `SABI_MEDIA` | on | set to `off` to turn off fetching facts and pictures (offline tests) |
| `SABI_HELPER_RATE` | `60` | helper calls allowed per minute |
| `SABI_PUBLIC_DEMO` | off | `1` turns on extra limits for a public demo deployment (`server/publicLimits.mjs`) |
| `SABI_PROXY_KEY` | none | the key shared with the Cloudflare Worker on the public address (`infra/cloudflare-proxy`). With it, the server trusts that proxy's word on the visitor's address, country and the public host name. Without it nothing of the kind is trusted |
| `SABI_ACCOUNTS` | open, except on Vercel without the cloud store | `off` closes sign-up and sign-in with a plain message (for a host without storage that lasts); `on` opens them |
| `SABI_CLOUD_URL` | none | the Worker's internal address, `https://sabi.oladapo.dev/__sabi`. With `SABI_CLOUD_KEY`, accounts are kept in Cloudflare D1 and mail goes out through Cloudflare Email Service. Without both, accounts are kept in the local file (`SABI_DATA_DIR`) |
| `SABI_CLOUD_KEY` | none | the key for those internal routes: the same value as the Worker's secret `CLOUD_KEY`. Not the same as `SABI_PROXY_KEY` |
| `SABI_MAIL` | on | `off` sends no mail at all. `outbox` makes the development outbox count as a mail service, so sign-up asks for a code (for tests and local trials). Without the cloud, mails are written to `<SABI_DATA_DIR>/outbox.jsonl` and the server logs one line saying so |
| `SABI_DEBUG` | off | more server logging |

### Usage and error reports

See [the analytics guide](../guides/ANALYTICS.md).

| Name | Default | What it is for |
|---|---|---|
| `POSTHOG_KEY` | none | the PostHog project API key. With it, reports are forwarded to PostHog. Without it they are written to a local file (and nothing is recorded on a host with a read-only disk) |
| `POSTHOG_HOST` | `https://us.i.posthog.com` | use `https://eu.i.posthog.com` for the EU cloud |
| `SABI_TELEMETRY` | on | `off` records nothing; `/api/t` still answers |
| `SABI_TELEMETRY_IDENTITY` | `id` | what the analytics store learns about a signed-in person who said yes to reports: `id` (the account id only) or `email` (also the name and email). Tell people before you set `email` |
| `GEMINI_API_KEY` | none | a Google AI key. With it, "Talk with Sabi" (the live voice experiment) is on. It stays on the server: the browser gets a token for one talk |
| `SABI_LIVE` | on with a key | who may talk with Sabi: `on` (everybody), `allowed` (only signed-in people the owner allowed, see the next two rows) or `off`. On a public demo (`SABI_PUBLIC_DEMO=1`) it is off until this is set, because every talk costs money |
| `SABI_LIVE_ALLOW` | none | with `SABI_LIVE=allowed`: the emails of accounts that may talk with Sabi, separated by commas |
| `SABI_LIVE_FLAG` | `live-talk` | with `SABI_LIVE=allowed`: the key of a feature flag in PostHog (`POSTHOG_KEY`). An account the flag is on for may talk with Sabi. The server asks PostHog with the account id only, and remembers the answer for five minutes |
| `SABI_LIVE_MODEL` | `gemini-4-live` | the default model of a talk: `gemini-4-live`, `gemini-3.8-live` or `gemini-3.1-flash-live-preview` |
| `SABI_TELEMETRY_FILE` | `data/telemetry.jsonl` | where the local file goes |

The build writes the web app's source maps to `maps/` (git-ignored, never served). The server reads them to turn a crash in minified code into real file names and lines, so `maps/` must be deployed with the server.

Start the server with `--serve-dist` to also serve the built web app (the desktop app needs this).

## Desktop app

Settings the person changes are in the app (Computer → Settings) and saved to `<userData>/helper-settings.json`. See [Desktop app](../architecture/DESKTOP_APP.md).

Environment (mostly for testing):

| Name | What it does |
|---|---|
| `SABI_SERVER` | the Sabi server to load, overriding the setting |
| `SABI_DEFAULT_SERVER` | the server used when none was ever saved: the website for an installed app, `http://127.0.0.1:8787` for a checkout |
| `SABI_DRY=1` | input is logged, never sent; pictures come from a file. For tests on a throwaway display |
| `SABI_SIM=1` | a pretend desktop inside the app, for tests without any real app |
| `SABI_HELPER_HOME` | another folder for settings, history and the log |
| `SABI_OCR_DATA` | which data set the local text reader uses |
| `SABI_LOCATE_FORMAT` | coordinate format asked of the vision model |

Flags: `--bar` starts as the small bar; `--self-test` runs the built-in check; `--drive=<script>` runs a test script inside the app; `--native-wayland` skips XWayland (not recommended: the pointer layer needs it).

## Secrets

Never commit `.env`. Never put a key in `src/` or `desktop/`: both ship to the person's machine. The packaged desktop app contains no keys, which is why it needs a server.
