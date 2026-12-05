# Building the desktop app

The desktop app is `desktop/` (Electron, packaged with electron-builder; config in `desktop/electron-builder.yml`).

One thing to know first: **the app contains no AI keys, so it needs a Sabi server.** An installed app opens Sabi from the website (`https://sabi.oladapo.dev`). A checkout run with `npm run desktop` uses the local server, `http://127.0.0.1:8787` (`npm start` in the repo). Either can be changed in Computer → Settings or with `SABI_SERVER`.

## Run without building (development)

```bash
npm start                 # repo root: the web app and API on port 8787
npm run desktop           # second terminal
```

Add Sabi to the app menu with its icon (runs this checkout, no build):

```bash
cd desktop
npm run desktop-entry:install      # undo: npm run desktop-entry:uninstall
```

## Linux installers

```bash
cd desktop
npm install
npm run pack              # fastest check: an unpacked app in desktop/dist/linux-unpacked/
npm run dist:linux        # desktop/dist/Sabi-<version>.AppImage and sabi-desktop_<version>_amd64.deb
```

If a build says Electron is missing, fetch it once: `node node_modules/electron/install.js` (Electron's program is downloaded the first time it runs, and a fresh install has not run it yet).

The `.deb` declares what the screen reader needs (Python 3, GObject, AT-SPI). The AppImage expects them to be installed.

## Windows installer

There are two ways. Both make `desktop/dist/Sabi Setup <version>.exe` (a per-user installer, no admin needed).

### 1. On GitHub (no Windows PC needed)

Push a version tag and the release workflow builds Linux and Windows installers and attaches them to the release:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

Or run it by hand: GitHub → Actions → Release → Run workflow. See [Releasing](RELEASING.md).

### 2. On a Windows PC

Install [Node 22+](https://nodejs.org) and Git, then in PowerShell:

```powershell
git clone https://github.com/oladapodev/sabi.git
cd sabi\desktop
npm install
npm run dist:win
```

The installer appears in `desktop\dist\`.

### After installing on Windows

Open Sabi. It loads from the website, so it needs the internet. To use your own server instead, set its address in Computer → Settings, or start Sabi with the environment variable `SABI_SERVER`.

### What to expect on Windows today

**Nothing on Windows has been run yet.** The pieces are there (`desktop/native/win_uia.ps1` reads apps through UI Automation, `win_control.ps1` sends input, the installer is configured), but no build and no test has happened on a Windows machine. Expect the web side (classes, library, accounts) to work in the window and the computer features (Teach me, Do it for me) to need fixing. The first job on a Windows PC is:

```powershell
cd desktop
npm test
npm run helper:selftest     # checks the Windows screen reader against a small test window it opens itself
```

and reporting what fails.

The installer is not code-signed, so Windows SmartScreen will warn ("Windows protected your PC" → More info → Run anyway). Signing needs a certificate.

## What is inside a build

Only what the app needs: `main.cjs`, the preloads, `lib/`, `native/`, `ring.html`, `offline.html`, fonts, icons, the local text reader and its English data, and Sabi's character files from `shared/`. Never `.env`, `data/`, tests or reports. Check with `npm run pack` and look in `desktop/dist/linux-unpacked/resources/`.

## Icons

Drawn from the real Sabi character so they never go out of date:

```bash
node desktop/scripts/make-icons.mjs     # PNG sizes, tray pictures, the web favicon
python3 desktop/scripts/make-ico.py     # the Windows .ico
```
