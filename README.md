# Sabi

**Learn anything you want.**

Sabi is a teacher. Ask about anything and it explains it out loud while it draws the lesson on a board, checks that you followed, and answers when you cut in. On your computer it teaches you your own software: it rings the buttons on your real screen and says what each one is for.

**[Try it now: sabi.oladapo.dev](https://sabi.oladapo.dev)** · no account needed · **[Watch the 2-minute film](https://youtu.be/u7iP3Hlolw0)** · [Download the desktop app](https://github.com/oladapodev/sabi-releases/releases/latest) (Windows, Linux)

![Sabi teaching a class: it talks and the board fills in as it speaks](docs/screens/class-film.webp)

*A real class, recorded from the app. Nothing in it is staged: the plan, the words, the drawings and the question all come from the teaching engine.*

## Why

Most people who ask an AI to explain something get a wall of text. That works for people who already read well and already know the words. It does not work for a market trader learning what interest is, a child, or someone who has never used a spreadsheet.

A good teacher does three things a chat box does not: talks in plain words, **draws while talking**, and stops to check you are still there. Sabi is built to do those three things, for any topic, in simple English, with examples from everyday life in Nigeria.

## What it does

| | |
|---|---|
| ![Learn](docs/screens/learn.png) | ![A class on the board](docs/screens/class.png) |
| **Ask anything.** Type a topic or a question. | **A class, not an answer.** Sabi plans it, then teaches it: voice, diagrams, charts, drawings, a question for you. |
| ![The desktop app](docs/screens/computer.png) | ![Teach me on a real app](docs/screens/computer-lesson.png) |
| **A desktop app.** The same Sabi, with the right to see and help on your computer. | **Teach me.** Sabi rings each part of an app on your screen and explains it. Then you do the steps and Sabi checks each one. |

**On the web**

- **Classes.** Sabi makes a plan and shows it to you (you can change it), then teaches scene by scene. The board builds while Sabi speaks; nothing is pasted in at once.
- **Your level and your way.** Very simple, normal or more detail. Pictures first or notes first. Story, how-to, compare, cause and effect, timeline, worked sum.
- **Your turn.** Each class asks you a question. A wrong answer gets a new explanation, not a repeat.
- **Cut in.** Ask a question in the middle; Sabi answers that first, on the same board.
- **Library.** Every class is saved. Open it as notes or watch it again.
- **Accounts.** Classes and settings follow you to every device. A new account confirms its email with a code. Guests can use Sabi with no account.
- **Talk with Sabi (experiment).** A live voice conversation: you speak, Sabi answers at once in its own voice and draws while it talks, and you can interrupt it.

**On your computer** (the desktop app)

- **Teach me.** Sabi never clicks or types in this mode. It points, explains, and checks what you do.
- **Do it for me.** Say what you want ("open Calculator and work out 12 times 7"). Sabi does it while you watch. Stop it at any time.
- **Do one step / Show me.** One step at a time after your OK, or Sabi only points while you click.
- **A small bar** that floats above your apps and folds into a circle.

Sabi asks before anything that sends, deletes, pays, buys or installs. It never types passwords or card numbers. Those rules are code, not instructions to a model.

## How it uses AI

| Job | What does it |
|---|---|
| Planning and teaching a class | A large language model (DeepSeek, with Groq-hosted `gpt-oss-120b` as the other provider; either can lead and the other is the fallback). The model writes the class as a stream of small steps ("beats"), so Sabi starts talking in about 1.4 seconds |
| The board | The model never writes HTML or code that runs. Each beat is data (a point, a drawing from a library of 218, a diagram shape, a chart, a sum) and is **checked by a validator** before it is drawn. What does not fit the rules is dropped |
| Voice | Azure neural voices (Nigerian English), ElevenLabs, and YarnGPT for Nigerian languages, with fallback between them |
| Live talk | Google's Gemini Live API. The browser gets a token that is good for one talk only, with Sabi's rules and its one tool (the board) locked inside it |
| Facts and pictures | A short Wikipedia summary keeps a class correct; real pictures come from Wikimedia Commons with their sources and licences |
| Seeing a computer | The app's own list of controls first (accessibility). Only when that is missing: text recognition on the device, and then a picture of that one window, never the whole screen |
| Acting on a computer | A planner model proposes one step; rules in code decide whether it may happen, whether to ask first, and what must never be typed |

**Responsible use, concretely**

- Model output is treated as untrusted: validated shapes on the board, fixed rules for actions, no markup, no links.
- Health, law and money are taught as general ideas; Sabi says to ask a doctor, a lawyer or a bank for a personal decision.
- Sabi asks before it keeps anything for its usage reports, and the reports never hold a question, a topic, a voice or a screen. [What is reported](docs/reference/TELEMETRY.md) is one page, and the server drops anything not on it.
- Limits are written down, not hidden: **[docs/STATUS.md](docs/STATUS.md)** says what works, how it was checked, and what does not work yet.

## How it is built

```mermaid
flowchart LR
  B["Web app<br/>React, TypeScript, Vite<br/><i>board, classes, library</i>"]
  D["Desktop app<br/>Electron<br/><i>sees and helps on the computer</i>"]
  W["Cloudflare Worker<br/>sabi.oladapo.dev"]
  S["Sabi server<br/>Node, plain http<br/><i>teaching engine, voices,<br/>accounts, planner, reports</i>"]
  DB[("Cloudflare D1<br/>accounts, credits, classes")]
  M["Cloudflare Email<br/>codes"]
  AI["Language models<br/>DeepSeek, Groq"]
  V["Voices<br/>Azure, ElevenLabs, YarnGPT"]
  G["Gemini Live<br/>voice conversation"]
  K["Wikipedia, Wikimedia Commons"]
  B --> W
  D -- "shows the same web app" --> W
  W --> S
  S --> DB
  S --> M
  S --> AI
  S --> V
  S --> K
  B -. "one-talk token" .-> G
  D --> A["The person's apps<br/><i>read by accessibility,<br/>rules in code before any action</i>"]
```

- **One interface.** The desktop app shows the web app in its window and adds one bridge to the engine, so there is one design and one sign-in.
- **Streaming classes.** A class arrives as lines of JSON, one step per line, so there is no wait for a whole lesson.
- **A real backend.** Accounts, sessions, daily credits and synced classes live in Cloudflare D1; every read-then-write is one atomic operation. Email goes through Cloudflare Email Service.
- **Checked.** 438 unit tests for the web app and server, 172 for the desktop engine, and browser tests that run a class, the library, accounts, sync between two browsers, and the email steps.

More: [Architecture](docs/architecture/ARCHITECTURE.md) · [Teaching engine](docs/architecture/TEACHING_ENGINE.md) · [Desktop app](docs/architecture/DESKTOP_APP.md) · [Accounts and sync](docs/architecture/ACCOUNTS_AND_SYNC.md) · [Safety and privacy](docs/SAFETY_AND_PRIVACY.md)

## Real people have used it

The website opened on 5 December 2026. In the first two days, with no advertising:

- 104 visits, most from Nigeria, and the first installs of the desktop app on Windows.
- 26 classes started by 13 people.
- People who finished a class stayed about **15 minutes** (the median).
- 3 of 4 people who answered the question about usage reports said yes.

These numbers come from Sabi's own reports and its database. They are small and they are real.

## Built for SLAY HACKS 2026

Sabi was started on **30 November 2026** and built during the hackathon period. The first version was one guided lesson on recording sales in a book. It is kept on the branch [`first-version`](../../tree/first-version). Everything on `main` came after: the open board, classes on any topic, accounts and sync, the desktop app, Teach me, the live talk.

Built by David Oladapo, working with AI coding agents. The agents wrote most of the code; the product, the direction, the testing with real people and every decision about what Sabi may and may not do are David's.

## Run it yourself

Needs Node 22 or newer (developed on Node 24) and npm.

```bash
git clone https://github.com/oladapodev/sabi-learning-companion.git sabi && cd sabi
npm install
cp .env.example .env          # add at least GROQ_API_KEY or DEEPSEEK_API_KEY (see docs/reference/CONFIGURATION.md)
npm run dev                   # web on http://localhost:5173, API on http://127.0.0.1:8787
```

Without a voice key Sabi still teaches, with captions. The desktop app:

```bash
npm start                     # builds the web app and serves it with the API on http://127.0.0.1:8787
npm run desktop               # in a second terminal: installs and starts the desktop app
```

Checks:

```bash
npm run typecheck
npm test                      # 438 unit tests (web, server)
npm run e2e                   # browser tests of the whole web app (needs: npx playwright install chromium)
cd desktop && npm test        # 172 unit tests (desktop engine)
```

## How the repository is laid out

```
src/        the web app (React, TypeScript, Vite): landing page, Learn, classes, library, accounts,
            the live talk, and the two pages the desktop app shows (Computer, the small bar)
server/     the API (plain Node http): teaching engine, voices, accounts, sync, mail, the helper's planner
shared/     code used by both: Sabi the character, drawings, diagrams, fields of study
desktop/    the desktop app (Electron): windows, the engine that sees and controls the computer,
            the screen readers for Linux and Windows, packaging
api/        the wrapper that runs the server on Vercel
infra/      the Cloudflare Worker on the public address: pass-through, database and mail for the server
tests/      unit tests for src/ and server/
e2e/        browser tests
docs/       everything written down: product, architecture, guides, reference, design, history
scripts/    small tools (voice pre-generation, asset generation, reports)
public/     static files for the web app
```

## Documentation

Start at **[docs/README.md](docs/README.md)**.

| | |
|---|---|
| [Product overview](docs/product/OVERVIEW.md) | what Sabi is, who it is for, the rules it follows |
| [Status](docs/STATUS.md) | what works, how it was checked, what does not work yet |
| [Architecture](docs/architecture/ARCHITECTURE.md) | the parts and how they talk |
| [Teaching engine](docs/architecture/TEACHING_ENGINE.md) | how a class is planned, taught and drawn |
| [Desktop app](docs/architecture/DESKTOP_APP.md) | how Sabi sees and controls a computer |
| [Accounts and sync](docs/architecture/ACCOUNTS_AND_SYNC.md) | sign-in, sessions, credits, email codes, sync |
| [API reference](docs/reference/API.md) | every HTTP route |
| [Configuration](docs/reference/CONFIGURATION.md) | every setting and key |
| [Development guide](docs/guides/DEVELOPMENT.md) | set up, run, test, debug |
| [Building the desktop app](docs/guides/BUILDING_DESKTOP.md) | Linux and Windows installers |
| [Analytics and error tracking](docs/guides/ANALYTICS.md) | usage and error reports: switching them on, reading them |
| [Telemetry reference](docs/reference/TELEMETRY.md) | every event Sabi reports, and what it never reports |
| [Safety and privacy](docs/SAFETY_AND_PRIVACY.md) | what Sabi may do, what leaves the computer |
| [Changelog](CHANGELOG.md) | what changed in each version |

## What is not done

Said plainly, because a judge or a user should not have to find out:

- The desktop app is furthest along on Linux (GNOME). On Windows it installs and runs, and the helper that clicks for you has crashed for some people. That is not fixed yet. Mac installers can be built, but they have not been run on a Mac and Sabi cannot see or control a Mac's screen yet.
- Teach me finds most controls, but not icon-only buttons in every app.
- An AI teacher can be wrong. Sabi keeps to a reference summary and simple claims, and it is still not a replacement for a qualified teacher.
- Talking with Sabi is an experiment and is open only to people the owner allows, because each talk costs money.

## Licence

The source is here to be read and reviewed. It is not open source: all rights reserved. See [LICENSE.md](LICENSE.md).
