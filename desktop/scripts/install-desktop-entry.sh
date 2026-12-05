#!/usr/bin/env bash
# Adds a "Sabi" launcher for THIS checkout (dev install): the app menu entry, its "Small bar" action and the icons.
# Runs the repo's own Electron on desktop/, so no build is needed. Safe to run again (it overwrites its own files).
#
#   bash desktop/scripts/install-desktop-entry.sh                # into ~/.local/share
#   bash desktop/scripts/install-desktop-entry.sh --prefix DIR   # into DIR instead (for trying it out)
#
# Writes:  <prefix>/applications/dev.sabi.app.desktop
#          <prefix>/icons/hicolor/<size>x<size>/apps/dev.sabi.app.png   (16 … 1024)
# Undo:    bash desktop/scripts/uninstall-desktop-entry.sh [--prefix DIR]
set -euo pipefail

prefix="${XDG_DATA_HOME:-$HOME/.local/share}"
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="${2:?--prefix needs a folder}"; shift 2 ;;
    --prefix=*) prefix="${1#--prefix=}"; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"   # desktop/
electron="$here/node_modules/electron/dist/electron"
icons="$here/build/icons"
id="dev.sabi.app"
[ -x "$electron" ] || { echo "Electron is not installed: run 'npm install' in $here first." >&2; exit 1; }
[ -d "$icons" ] || { echo "No icons in $icons." >&2; exit 1; }
case "$here" in *[\"\`\$\\]*) echo "The folder path has a character a launcher cannot hold: $here" >&2; exit 1 ;; esac

desktop="$prefix/applications/$id.desktop"
mkdir -p "$prefix/applications"
cat > "$desktop.tmp" <<EOF
[Desktop Entry]
Type=Application
Version=1.5
Name=Sabi
GenericName=Learning helper
Comment=Sabi teaches you anything and helps you use your computer.
Exec="$electron" --ozone-platform=x11 "$here"
Path=$here
Icon=$id
Terminal=false
Categories=Education;Utility;
Keywords=learn;teach;lesson;helper;computer;
StartupWMClass=$id
StartupNotify=true
SingleMainWindow=true
Actions=bar;

[Desktop Action bar]
Name=Small bar
Exec="$electron" --ozone-platform=x11 "$here" --bar
EOF
mv -f "$desktop.tmp" "$desktop"
chmod 644 "$desktop"
echo "wrote $desktop"

for f in "$icons"/*x*.png; do
  size="$(basename "$f" .png)"            # e.g. 256x256
  dir="$prefix/icons/hicolor/$size/apps"
  mkdir -p "$dir"
  install -m 644 "$f" "$dir/$id.png"
  echo "wrote $dir/$id.png"
done

if command -v desktop-file-validate >/dev/null; then
  desktop-file-validate "$desktop" && echo "checked $desktop with desktop-file-validate: no problems"
fi
if command -v update-desktop-database >/dev/null; then
  update-desktop-database -q "$prefix/applications" && echo "refreshed $prefix/applications/mimeinfo.cache"
fi
if command -v gtk-update-icon-cache >/dev/null; then
  gtk-update-icon-cache -q -f -t --ignore-theme-index "$prefix/icons/hicolor" && echo "refreshed $prefix/icons/hicolor/icon-theme.cache"
fi
echo "Done. Sabi is in the app menu (log out and in if the icon does not show yet)."
