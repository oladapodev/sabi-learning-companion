#!/usr/bin/env bash
# Copies the installers of one version to the public downloads repository under names that never change,
# so the links on the website (src/landing/downloads.ts) always give the newest version.
#
#   scripts/publish-downloads.sh v0.2.3            takes the installers from the GitHub release of that tag
#   scripts/publish-downloads.sh v0.2.3 some/dir   takes them from a folder (the release workflow does this)
#
# Needs the GitHub CLI signed in (or GH_TOKEN) with the right to write releases in the downloads repository.
# The new release stays a draft until every file is up, and only then becomes "latest": a half-copied
# release never gets the download links.
set -euo pipefail

TAG=${1:?give the version tag, for example v0.2.3}
FROM=${2:-}
SOURCE_REPO=${SOURCE_REPO:-oladapodev/sabi}
RELEASES_REPO=${RELEASES_REPO:-oladapodev/sabi-releases}
VERSION=${TAG#v}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [ -z "$FROM" ]; then
  FROM=$work/in
  mkdir -p "$FROM"
  echo "Getting the installers of $TAG from $SOURCE_REPO"
  gh release download "$TAG" -R "$SOURCE_REPO" -D "$FROM" --clobber
fi

out=$work/out
mkdir -p "$out"
take() {   # take '<pattern>' <public name>
  local found
  found=$(find "$FROM" -maxdepth 2 -type f -name "$1" | head -n 1)
  [ -n "$found" ] || { echo "No file like $1 in $FROM" >&2; exit 1; }
  cp "$found" "$out/$2"
}
take '*.AppImage' Sabi-linux-x86_64.AppImage
take '*.deb' sabi-linux-amd64.deb
take '*.exe' Sabi-Setup-windows-x64.exe
(cd "$out" && sha256sum Sabi-linux-x86_64.AppImage sabi-linux-amd64.deb Sabi-Setup-windows-x64.exe > SHA256SUMS.txt)

notes="Sabi for Linux and Windows. Website: https://sabi.oladapo.dev

- Linux: \`Sabi-linux-x86_64.AppImage\` (most computers) or \`sabi-linux-amd64.deb\` (Ubuntu, Debian, Pop!_OS, Mint). Made for GNOME on Wayland.
- Windows 10 and 11: \`Sabi-Setup-windows-x64.exe\`. New and not fully tested. The installer is not signed yet, so Windows may warn you.
- Mac: not ready yet. Use Sabi in your browser.

The app opens Sabi from the website, so it needs the internet."

if ! gh release view "$TAG" -R "$RELEASES_REPO" >/dev/null 2>&1; then
  gh release create "$TAG" -R "$RELEASES_REPO" --draft --title "Sabi $VERSION" --notes "$notes"
fi

# One file at a time, and again when the connection drops: these are big files.
for name in SHA256SUMS.txt sabi-linux-amd64.deb Sabi-linux-x86_64.AppImage Sabi-Setup-windows-x64.exe; do
  for try in 1 2 3 4 5; do
    if gh release upload "$TAG" "$out/$name" -R "$RELEASES_REPO" --clobber; then break; fi
    [ "$try" -lt 5 ] || { echo "Could not upload $name" >&2; exit 1; }
    echo "Upload of $name failed, trying again ($try)" >&2
    sleep 15
  done
done

gh release edit "$TAG" -R "$RELEASES_REPO" --draft=false --latest
echo "Public downloads now give Sabi $VERSION: https://github.com/$RELEASES_REPO/releases/latest"
