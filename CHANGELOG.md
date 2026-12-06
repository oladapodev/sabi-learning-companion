# Changelog

What changed for the person using Sabi. Newest first.

## On the website now (not in an installer yet) — December 2026

- **Accounts work on the website.** They are kept in a real database (Cloudflare D1), so an account lasts and is the same on the website and in the desktop app.
- **Email.** A new account confirms its address with a 6-digit code. Until then it has the 5 classes a day of a guest; after, 20. A forgotten password is reset with a code sent by email.
- **Sabi asks before it keeps anything for its reports.** One question: "Can Sabi learn from how you use it?". Before a yes, nothing is kept on the device. After a yes, the reports of a signed-in person are linked to their account. After a no, nothing is sent.
- **A thank-you for a yes:** 5 more classes every day while reports are on, for guests and accounts.
- **Talk with Sabi (an experiment, for people the owner allows).** Speak to Sabi; it answers out loud at once, draws on the board while it talks, and you can cut in. It uses Google's Gemini Live API and costs one class. On the website only signed-in people on the owner's list see it (a list of emails on the server, or a feature flag in PostHog).

Not done: nobody has yet received and read a real Sabi email; the talk has not been tried with a real microphone by a person.

## 0.2.3 — December 2026

- **Usage and error reports.** Sabi now tells us what gets used and what breaks, on which system and which version: the web app, the server and the desktop app (its main process and its native helpers), with the full stack of every crash. No content is ever sent (not a question, a topic, a task, what you type, a file name or a name), the id is anonymous, and one switch turns it off: Account → Reports, or Computer → Settings → Reports. Details: `docs/reference/TELEMETRY.md`.
- A page that crashes now shows a plain message with a button to load it again, instead of a blank screen.
- The landing page is laid out as a product page, with a film of a real class.

## 0.2.2 — December 2026

- The installed app waits longer for the website on a slow connection and tries twice, instead of saying it cannot reach Sabi after 3 seconds.

## 0.2.1 — December 2026

- **A website:** Sabi is at sabi.oladapo.dev. The landing page is rewritten: it shows a real class, what the desktop app does, and where to download it for Linux and Windows.
- **The installed app works on its own:** it opens Sabi from the website, so no server has to run on your computer.
- Accounts are closed on the website for now (it has no storage that lasts yet). Classes work without one.
- The `.deb` now asks for the picture library the app needs (`python3-pil`).

## 0.2.0 — December 2026

The first version of Sabi as a product: a teacher for any topic, and a desktop app that teaches you your own computer.

### Web

- Ask for any topic and get a class: Sabi plans it, shows the plan, then teaches it out loud on an open board with diagrams, pictures, charts and sums.
- Choose the level, the look and the way of teaching. Change the plan before the class starts.
- First-time questions (name, age, school, how you learn, fields, voice), all skippable.
- A library of every class, to read as notes or replay.
- Accounts, sessions on other devices, daily class credits.
- Classes and settings are the same on every device you sign in on.
- New landing page and a new flat look everywhere.

### Desktop app (Linux)

- The whole web app in a desktop window, with a Computer page.
- **Teach me:** Sabi rings each part of an app, answers "What is this?" for anything you click, then checks while you do the steps. It never clicks for you in a lesson.
- **Do it for me**, **Do one step**, **Show me.**
- A small bar that floats over your apps: click Sabi to close it into a circle, hold and drag to move it.
- Sabi sees only the app it is helping with, takes a picture only when it must, and reads the words in it on your computer.
- Sign in with your browser.
- App icon, launcher, AppImage and `.deb`.
- A log file for finding out what went wrong.

### Known not to work yet

- Rings and Teach me are verified in test desktops; confirmation on a real desktop with scaled text is pending.
- Icon-only buttons are named but not ringed.
- Calendar events do not keep their times.
- Windows: the installer builds, the app has not been run there.
- No hosted server: the desktop app needs a Sabi server on the same machine.

Full detail: [docs/STATUS.md](docs/STATUS.md).

## 0.1.0 — November 2026

The first build: one guided lesson, "Record your sales", with a practice ledger, a tutor that answers questions, Nigerian voices, and a first desktop overlay. Papers from that time are in [docs/history/](docs/history/).
