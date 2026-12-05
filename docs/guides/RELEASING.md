# Releasing

A release is a version tag. GitHub builds the installers and attaches them.

## Steps

1. **Check.** `npm run check` in the repo root and `npm test` in `desktop/` must pass.
2. **Version.** Set the same version in `package.json` and `desktop/package.json` (the desktop one names the installers).
3. **Changelog.** Add a section to [CHANGELOG.md](../../CHANGELOG.md): what changed for the person using Sabi, then what is known not to work.
4. **Commit and tag.**

   ```bash
   git commit -am "Sabi 0.3.0"
   git tag v0.3.0
   git push origin main v0.3.0
   ```

5. **Wait for the workflow.** `.github/workflows/release.yml` runs on the tag:
   - on Linux: tests, then the AppImage and the `.deb`;
   - on Windows: the desktop tests, then the installer;
   - creates the GitHub release for the tag (as a draft if it does not exist) and uploads the files.
6. **Publish.** Open the release on GitHub, paste the changelog section, and publish.

The workflow can also be run by hand (Actions → Release → Run workflow) to build installers without a tag; the files are then kept as workflow artifacts.

## Build numbers

`v<major>.<minor>.<patch>`. Until 1.0, a minor bump may change anything.

## Before telling anyone to install it

- Try the Linux AppImage or `.deb` on a clean machine or user.
- The Windows installer is built but the app has not been run on Windows: say so in the release notes until it has.
- The app needs a Sabi server (see [Building the desktop app](BUILDING_DESKTOP.md)). A release for other people needs a hosted server address.
