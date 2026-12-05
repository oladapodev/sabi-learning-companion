# Sabi documentation

Everything written down about Sabi. If you are new, read in this order.

## 1. What it is

- [Product overview](product/OVERVIEW.md): what Sabi does, who it is for, and the rules every screen and sentence follows.
- [Status](STATUS.md): what works today, how it was checked, and what is not done. Kept honest on purpose.

## 2. How it is built

- [Architecture](architecture/ARCHITECTURE.md): the web app, the server, the desktop app, and how they talk.
- [Teaching engine](architecture/TEACHING_ENGINE.md): how a class is planned, taught as a stream of "beats", and drawn on the board.
- [Desktop app](architecture/DESKTOP_APP.md): windows, modes, how Sabi finds things on a screen, how it acts, how it stays safe.
- [Bridge contract](../desktop/APP_CONTRACT.md): the exact calls and events between the desktop engine and its interface.
- [Accounts and sync](architecture/ACCOUNTS_AND_SYNC.md): sign-in, sessions, credits, and keeping classes the same on every device.

## 3. Working on it

- [Development guide](guides/DEVELOPMENT.md): set up, run, test, debug, the throwaway desktop for safe testing.
- [Building the desktop app](guides/BUILDING_DESKTOP.md): installers for Linux and Windows.
- [Releasing](guides/RELEASING.md): cutting a version.
- [API reference](reference/API.md) and [Configuration](reference/CONFIGURATION.md).
- [Analytics and error tracking](guides/ANALYTICS.md) and the [telemetry reference](reference/TELEMETRY.md): what Sabi reports about itself, and how to read it.
- [Safety and privacy](SAFETY_AND_PRIVACY.md): the rules in code, and what data goes where.

## 4. Design

- [Design direction](design/DESIGN_DIRECTION.md) and the [overhaul plan](design/OVERHAUL_PLAN.md) (ends with the current art direction, "Flat ink").
- [Computer helper plan](design/COMPUTER_HELPER_PLAN.md) and the [measured report](design/COMPUTER_HELPER_REPORT.md): every round of work on the desktop engine with timings and what was and was not verified.
- [Asset sources](design/ASSET_SOURCES.md).

## 5. History

[history/](history/) holds the papers from the first version (a hackathon build: one guided lesson on recording sales): the original brief, verification notes, demo script. Kept for reference; they do not describe the product as it is now.
