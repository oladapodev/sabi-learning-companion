#!/usr/bin/env bash
# Copies the installers of one version to the public downloads repository under names that never change,
# so the links on the website (src/landing/downloads.ts) always give the newest version.
#
#   scripts/publish-downloads.sh v0.2.3            takes the installers from the GitHub release of that tag
#   scripts/publish-downloads.sh v0.2.3 some/dir   takes them from a folder (the release workflow does this)
#
# Needs the GitHub CLI signed in (or GH_TOKEN) with the right to write releases in the downloads repository.
#
# Nothing broken may reach the download links, so:
#   - a download that is cut off is carried on from where it stopped, and every file is checked against the
#     size and SHA-256 GitHub holds for it before it is used;
#   - the new release stays a draft until every file is up and has the right size, and only then becomes "latest".
#
# SABI_DOWNLOAD_DIR=some/dir keeps the downloaded installers there, so a second run carries on instead of
# starting again (useful on a slow connection).
set -euo pipefail

TAG=${1:?give the version tag, for example v0.2.3}
FROM=${2:-}
SOURCE_REPO=${SOURCE_REPO:-oladapodev/sabi}
RELEASES_REPO=${RELEASES_REPO:-oladapodev/sabi-releases}
VERSION=${TAG#v}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

size_of() { stat -c %s "$1" 2>/dev/null || echo 0; }

if [ -z "$FROM" ]; then
  FROM=${SABI_DOWNLOAD_DIR:-$work/in}
  mkdir -p "$FROM"
  token=${GH_TOKEN:-$(gh auth token)}
  echo "Getting the installers of $TAG from $SOURCE_REPO"
  gh api "repos/$SOURCE_REPO/releases/tags/$TAG" --jq '.assets[] | "\(.id) \(.size) \(.digest // "-") \(.name)"' > "$work/assets"
  [ -s "$work/assets" ] || { echo "The release $TAG of $SOURCE_REPO has no files" >&2; exit 1; }
  while read -r id size digest name; do
    file=$FROM/$name
    for try in $(seq 1 60); do
      [ "$(size_of "$file")" = "$size" ] && break
      [ "$(size_of "$file")" -lt "$size" ] || : > "$file"     # bigger than it should be: start this one again
      curl -fsSL -C - --connect-timeout 30 --speed-limit 1 --speed-time 120 \
        -H "Authorization: Bearer $token" -H 'Accept: application/octet-stream' \
        -o "$file" "https://api.github.com/repos/$SOURCE_REPO/releases/assets/$id" || sleep 5
      echo "  $name: $(size_of "$file") of $size bytes"
    done
    [ "$(size_of "$file")" = "$size" ] || { echo "Could not finish downloading $name" >&2; exit 1; }
    if [ "$digest" != "-" ]; then
      [ "sha256:$(sha256sum "$file" | cut -d' ' -f1)" = "$digest" ] || { echo "$name does not match its checksum on GitHub. Delete $file and run again." >&2; exit 1; }
    fi
  done < "$work/assets"
fi

out=$work/out
mkdir -p "$out"
take() {   # take '<pattern>' <public name>
  local found
  found=$(find "$FROM" -maxdepth 2 -type f -name "$1")
  [ -n "$found" ] || { echo "No file like $1 in $FROM" >&2; exit 1; }
  [ "$(printf '%s\n' "$found" | wc -l)" = 1 ] || { echo "More than one file like $1 in $FROM" >&2; exit 1; }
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

# What is up there must be what is here, byte for byte in size, before anyone is sent to it.
for name in SHA256SUMS.txt sabi-linux-amd64.deb Sabi-linux-x86_64.AppImage Sabi-Setup-windows-x64.exe; do
  up=$(gh release view "$TAG" -R "$RELEASES_REPO" --json assets --jq ".assets[] | select(.name == \"$name\") | .size")
  [ "$up" = "$(size_of "$out/$name")" ] || { echo "$name on $RELEASES_REPO is ${up:-missing}, expected $(size_of "$out/$name") bytes. Left as a draft." >&2; exit 1; }
done

gh release edit "$TAG" -R "$RELEASES_REPO" --draft=false --latest
echo "Public downloads now give Sabi $VERSION: https://github.com/$RELEASES_REPO/releases/latest"
