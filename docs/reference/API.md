# API reference

The server listens on `127.0.0.1:8787` by default (`PORT`, `HOST`). All routes are under `/api`. Bodies are JSON unless said otherwise. Errors come back as `{ "error": "plain words" }` with a fitting status.

Writes to `/api/account/*` must be JSON and same-origin (the Origin header must match the Host).

## Teaching

| Route | What it does |
|---|---|
| `POST /api/explore/plan` | body: topic, level, look, way, learner → a short outline of the class (chapters). No credit is charged |
| `POST /api/explore` | body: topic, level, look, way, learner, optional outline and note → the class as a stream of JSON lines, one beat per line. Charges one credit just before the stream starts; answers `402` with a plain message when none are left |
| `POST /api/tutor` | a learner's question inside the guided lesson → a short answer |
| `GET /api/status` | which voice and AI providers are set up (no keys) |
| `GET /api/warm` | wakes the providers so the first class starts faster |
| `POST /api/t` | usage and error reports from the apps. Always answers `204`. See [the telemetry reference](TELEMETRY.md) |

See [Teaching engine](../architecture/TEACHING_ENGINE.md) for the shape of a beat.

## Voices

| Route | What it does |
|---|---|
| `GET` / `POST /api/tts` | text → speech, streamed. Chooses the configured voice and falls back when a provider fails |
| `GET /api/tts-stream`, `/api/tts-eleven`, `/api/tts-yarn` | one provider directly (used by the voice settings) |
| `GET /api/tts-info`, `/api/languages`, `/api/yarn-health` | what voices and languages exist and whether a provider answers |
| `GET /api/audio/<id>` | a cached audio file |

## Facts and pictures

| Route | What it does |
|---|---|
| `GET /api/media/summary?q=` | a short summary of the topic with its source (Wikipedia) |
| `GET /api/media/image?q=` | pictures for the topic with their sources and licences (Wikimedia Commons) |

## Accounts

| Route | Needs sign-in | What it does |
|---|---|---|
| `GET /api/account/me` | no | who is signed in (or the guest), with credits |
| `POST /api/account/signup` | no | `{ name, email, password }` → account and session |
| `POST /api/account/login` | no | `{ email, password }` → session |
| `POST /api/account/logout` | yes | ends this session |
| `POST /api/account/profile` | yes | change the name |
| `POST /api/account/password` | yes | change the password (needs the current one) |
| `GET /api/account/sessions` | yes | the devices signed in |
| `DELETE /api/account/sessions/<id>` | yes | sign one device out |
| `POST /api/account/sessions/revoke-others` | yes | sign every other device out |
| `GET /api/account/credits` | no | balance, daily allowance, when more come back, the ledger |
| `DELETE /api/account` | yes | delete the account (needs the password) |

### Sync

| Route | What it does |
|---|---|
| `GET /api/account/classes?since=<ms>` | metadata of classes changed since then: `{ classes, serverTime, count, maxCount }`. Never the class bodies |
| `GET /api/account/classes/<id>` | one class: `{ class, updatedAt, deletedAt }` (`class` is `null` when deleted) |
| `PUT /api/account/classes/<id>` | `{ session }` → `{ applied, updatedAt, deletedAt }`. The newer `updatedAt` wins. `413` over 2 MB, `409` over 500 classes or 200 MB |
| `DELETE /api/account/classes/<id>` | `{ deletedAt }` → keeps a marker for 180 days |
| `GET` / `PUT /api/account/prefs` | `{ prefs, updatedAt }`; newer wins; 8 KB cap |

### Sign in with your browser

| Route | Needs sign-in | What it does |
|---|---|---|
| `POST /api/account/link/start` | no | `{ code, url, expiresAt }` and a device cookie |
| `POST /api/account/link/claim` | no (needs the device cookie) | `{ state: pending / approved / expired / refused }`; `approved` starts a session |
| `POST /api/account/link/info` | yes | `{ state, device, expiresAt }` for the approve page |
| `POST /api/account/link/approve`, `/refuse` | yes | the person's answer |

Details: [Accounts and sync](../architecture/ACCOUNTS_AND_SYNC.md).

## Desktop helper

Used only by the desktop app. Each call is checked in code for the always-ask words and the password and card rules before anything goes back.

| Route | What it does |
|---|---|
| `POST /api/helper/step` | the task, the mode, what the app shows now, the list of things on screen, recent steps → the next step (or up to five certain steps) |
| `POST /api/helper/locate` | a picture of the app window and a name → where that thing is |
| `POST /api/helper/lesson` | Teach me. `kind: plan` → tour, practice and recap; `kind: ask` → an answer to a question; `kind: what` → what the clicked thing is; `kind: map` → labelled boxes for things without words |

The shapes of these bodies follow the engine (`desktop/lib/brain.cjs`, `server/helper.mjs`) and are tested in `tests/helper.test.ts`.
