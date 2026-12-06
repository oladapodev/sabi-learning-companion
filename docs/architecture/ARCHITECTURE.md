# Architecture

Sabi is three programs and one shared library.

```
                         ┌──────────────────────────────────────────┐
                         │ server/  (Node, plain http, port 8787)   │
                         │  teaching engine   /api/explore[/plan]   │
                         │  voices            /api/tts …            │
                         │  accounts + sync   /api/account/…        │
   browser  ───────────► │  pictures + facts  /api/media/…          │ ──► AI providers (Groq, DeepSeek)
   (src/, React)         │  helper planner    /api/helper/…         │ ──► voices (ElevenLabs, Azure, YarnGPT)
                         │  accounts: data/sabi.db (local), or      │ ──► Wikipedia / Wikimedia Commons
                         │  Cloudflare D1 (website)                 │ ──► Cloudflare Worker: D1 + mail
                         └──────────────────────────────────────────┘
                                         ▲
                                         │ the same web app, loaded in a window
                         ┌──────────────────────────────────────────┐
                         │ desktop/  (Electron)                     │
                         │  main window  → <server>/#/computer      │
                         │  bar window   → <server>/#/bar           │
                         │  pointer layer (ring.html, bundled)      │
                         │  engine: sees the screen, plans, acts    │ ──► the person's apps
                         │  screen readers (AT-SPI / UI Automation) │
                         │  control session (portal, real input)    │
                         └──────────────────────────────────────────┘
        shared/  Sabi the character, drawings, diagrams, fields of study (used by all three)
```

## The web app (`src/`)

React 19, TypeScript, Vite. One page application with a hash router (`src/app/router.ts`): no hash is the landing page, `#/` is Learn.

| Folder | What is in it |
|---|---|
| `src/landing/` | the landing page (GSAP, loaded only when opened) |
| `src/app/` | the shell (top bar, tabs), Learn, the class screen (`Explore.tsx`), pages (`pages/`), account state |
| `src/app/pages/Computer.tsx`, `ComputerBar.tsx` | the two pages only the desktop app uses |
| `src/board/` | the board: layout of a class, each kind of block |
| `src/engine/` | the class state machine (`useExplore`), the guided lesson, the recorder that saves classes |
| `src/lib/` | small modules: account client, sync, levels, styles, profile, the desktop bridge (`desktop.ts`) |
| `src/ui.css`, `src/theme.css` | the design system: tokens and primitives |

State lives in React and in the browser (preferences in `localStorage`, classes in IndexedDB). Signed-in people also get them from the server (see [Accounts and sync](ACCOUNTS_AND_SYNC.md)).

## The server (`server/`)

Plain `node:http`, no framework. One process serves the API and, with `--serve-dist`, the built web app.

| File | What it does |
|---|---|
| `index.mjs` | routing, the AI provider list with fallback, voices and audio cache, `/api/explore` |
| `explore.mjs` | the teaching prompts: plan, class, levels, ways of teaching |
| `helper.mjs` | the planner for the desktop app: one step, a lesson plan, a question, "where is it". The always-ask rules live here, in code |
| `accounts.mjs`, `accountSync.mjs`, `store.mjs` | accounts, sessions, credits, class and settings sync, sign-in with the browser, confirming an address, resetting a password; SQLite through `node:sqlite` |
| `remoteStore.mjs`, `mail.mjs` | the same account store on Cloudflare D1, and sending mail; both through the Worker on the public address |
| `media.mjs` | a short fact summary (Wikipedia) and pictures (Wikimedia Commons) for a class |

AI providers are tried in order with a fallback: Groq first, DeepSeek as backup. Keys are only on the server.

## The desktop app (`desktop/`)

Electron. It has no interface of its own: its windows load the web app from the server and get one extra object, `window.sabi`, the bridge to the engine. See [Desktop app](DESKTOP_APP.md) and the [bridge contract](../../desktop/APP_CONTRACT.md).

## Shared (`shared/`)

- `persona.mjs`, `persona.css`: Sabi. One SVG rig with states (idle, listening, thinking, speaking, drawing, pointing, your turn, celebrate) and emotions (curious, surprised, oops, wink, proud). The same rig draws the app icon.
- `drawings.mjs`: the library of simple drawings a class can use.
- `diagram.mjs`: diagram shapes (flow, chain, cycle, tree, hub, layers).
- `fields.mjs`: the fields of study and their example questions.

## Deploying the web side

The website is **https://sabi.oladapo.dev**. The domain is on Cloudflare: a small Worker (`infra/cloudflare-proxy`) is attached to that name and passes every request on to the deployment on Vercel, telling the server who the visitor really is with a shared key (`server/proxy.mjs`).

`api/index.mjs` wraps the server for Vercel (`vercel.json`). Vercel's disk does not last, so the website keeps accounts somewhere else:

```
   browser ──► Worker (sabi.oladapo.dev) ──► server on Vercel
                  ▲                              │
                  └── /__sabi/db, /__sabi/mail ──┘   (only with the key SABI_CLOUD_KEY = CLOUD_KEY)
                  │
                  ├── D1 database "sabi": accounts, sessions, credits, classes, settings
                  └── Email Service: codes to confirm an address and to reset a password
```

The server calls the same Worker back on internal routes. Each call runs a batch of SQL statements as one transaction, or sends one mail. With `SABI_CLOUD_URL` and `SABI_CLOUD_KEY` set, the server uses them; without them it uses the local file, as on a computer. Steps: [infra/cloudflare-proxy/README.md](../../infra/cloudflare-proxy/README.md).

## Design choices worth knowing

- **One interface.** The desktop app shows the web app, so there is one design system and one sign-in. The cost: the desktop app needs a reachable Sabi server.
- **Streaming classes.** A class arrives as lines of JSON ("beats") so Sabi can start talking in about a second instead of waiting for the whole lesson.
- **Rules in code, not in prompts.** Anything about safety (what needs a yes, what is never typed, what Teach me may do) is checked in code on the server and again in the engine. The model is never trusted with it.
- **List first, picture second.** On a computer Sabi reads the app's own list of controls. It looks at a picture only when that list is missing things, and then only at that app's window.
