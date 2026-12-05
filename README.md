# Sabi

**Learn anything you want.** · [sabi.oladapo.dev](https://sabi.oladapo.dev) · [downloads](https://github.com/oladapodev/sabi-releases/releases/latest)

Sabi is a teacher that explains any topic out loud while it builds the lesson on a board, and a desktop app that teaches you how to use the software on your own computer.

| | |
|---|---|
| ![Learn](docs/screens/learn.png) | ![A class](docs/screens/class.png) |
| ![Computer page](docs/screens/computer.png) | ![A lesson on an app](docs/screens/computer-lesson.png) |

## What it does

**On the web**

- **Classes.** Type a topic or a question. Sabi plans the class, shows you the plan (you can change it), then teaches it: it talks, draws diagrams, charts and pictures on an open board, and asks you questions as it goes.
- **Your way.** Three levels (very simple, normal, more detail), a look (pictures first or notes first) and a way of teaching (story, how-to, compare, cause and effect, timeline, worked sum).
- **Library.** Every class is saved. Open it again as notes or replay it.
- **Accounts.** Sign in to keep classes, settings and daily class credits the same on every device. Guests can use it without an account.

**On your computer** (the desktop app, Linux first)

- **Teach me.** Sabi rings each part of an app on your screen and says what it is for. Click anything and ask "What is this?". Then you do the steps yourself and Sabi checks each one. In this mode Sabi never clicks or types for you.
- **Do it for me.** Say what you want ("open Calculator and work out 12 times 7"). Sabi does it while you watch, and you can stop it at any time.
- **Do one step / Show me.** Sabi does one step at a time after your OK, or only points while you do the clicks.
- **A small bar.** A pill that floats above your apps. Click Sabi to close it into a circle, hold and drag to move it. It opens by itself when Sabi needs you.

Sabi asks before anything that sends, deletes, pays, buys or installs. It never types passwords or card numbers.

## Status

Version 0.2.0. A working product in active development, not finished. What works, how it was checked, and what is not done yet is written down honestly in **[docs/STATUS.md](docs/STATUS.md)**. Read that before you rely on anything.

## Quick start

Needs Node 22 or newer (developed on Node 24) and npm.

```bash
git clone <this repo> sabi && cd sabi
npm install
cp .env.example .env          # add at least GROQ_API_KEY or DEEPSEEK_API_KEY (see docs/reference/CONFIGURATION.md)
npm run dev                   # web on http://localhost:5173, API on http://127.0.0.1:8787
```

The desktop app (Linux):

```bash
npm start                     # builds the web app and serves it with the API on http://127.0.0.1:8787
npm run desktop               # in a second terminal: installs and starts the desktop app
```

Checks:

```bash
npm run typecheck
npm test                      # 282 unit tests (web, server)
npm run e2e                   # browser tests of the whole web app (needs: npx playwright install chromium)
cd desktop && npm test        # 153 unit tests (desktop engine)
```

## How the repository is laid out

```
src/        the web app (React, TypeScript, Vite): landing page, Learn, classes, library, accounts,
            and the two pages the desktop app shows (Computer, the small bar)
server/     the API (plain Node http): teaching engine, voices, accounts, sync, the helper's planner
shared/     code used by both: Sabi the character, drawings, diagrams, fields of study
desktop/    the desktop app (Electron): windows, the engine that sees and controls the computer,
            the screen readers for Linux and Windows, packaging
api/        the wrapper that runs the server on Vercel
infra/      the Cloudflare Worker on the public address (sabi.oladapo.dev)
tests/      unit tests for src/ and server/
e2e/        browser tests
docs/       everything written down: product, architecture, guides, reference, design, history
scripts/    small tools (voice pre-generation, asset generation)
public/     static files for the web app
```

## Documentation

Start at **[docs/README.md](docs/README.md)**.

| | |
|---|---|
| [Product overview](docs/product/OVERVIEW.md) | what Sabi is, who it is for, the rules it follows |
| [Architecture](docs/architecture/ARCHITECTURE.md) | the parts and how they talk |
| [Teaching engine](docs/architecture/TEACHING_ENGINE.md) | how a class is planned, taught and drawn |
| [Desktop app](docs/architecture/DESKTOP_APP.md) | how Sabi sees and controls a computer |
| [Accounts and sync](docs/architecture/ACCOUNTS_AND_SYNC.md) | sign-in, sessions, credits, sync |
| [API reference](docs/reference/API.md) | every HTTP route |
| [Configuration](docs/reference/CONFIGURATION.md) | every setting and key |
| [Development guide](docs/guides/DEVELOPMENT.md) | set up, run, test, debug |
| [Building the desktop app](docs/guides/BUILDING_DESKTOP.md) | Linux and Windows installers |
| [Releasing](docs/guides/RELEASING.md) | how a version is cut |
| [Analytics and error tracking](docs/guides/ANALYTICS.md) | usage and error reports: switching them on, reading them |
| [Telemetry reference](docs/reference/TELEMETRY.md) | every event Sabi reports, and what it never reports |
| [Safety and privacy](docs/SAFETY_AND_PRIVACY.md) | what Sabi may do, what leaves the computer |
| [Status](docs/STATUS.md) | what works, what does not |
| [Changelog](CHANGELOG.md) | what changed in each version |

## Licence

Private. All rights reserved. See [LICENSE.md](LICENSE.md).
