#!/usr/bin/env bash
# Removes the launcher and icons that install-desktop-entry.sh wrote. Touches nothing else
# (not the settings folder ~/.config/sabi-overlay).
#
#   bash desktop/scripts/uninstall-desktop-entry.sh [--prefix DIR] [--dry-run]
set -euo pipefail

prefix="${XDG_DATA_HOME:-$HOME/.local/share}"
dry=0
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="${2:?--prefix needs a folder}"; shift 2 ;;
    --prefix=*) prefix="${1#--prefix=}"; shift ;;
    --dry-run) dry=1; shift ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

id="dev.sabi.app"
files=("$prefix/applications/$id.desktop")
for f in "$prefix"/icons/hicolor/*/apps/"$id".png; do [ -e "$f" ] && files+=("$f"); done

for f in "${files[@]}"; do
  [ -e "$f" ] || continue
  if [ "$dry" = 1 ]; then echo "would remove $f"; else rm -f -- "$f"; echo "removed $f"; fi
done
[ "$dry" = 1 ] && exit 0

if command -v update-desktop-database >/dev/null && [ -d "$prefix/applications" ]; then
  update-desktop-database -q "$prefix/applications" && echo "refreshed $prefix/applications/mimeinfo.cache"
fi
if command -v gtk-update-icon-cache >/dev/null && [ -d "$prefix/icons/hicolor" ]; then
  gtk-update-icon-cache -q -f -t --ignore-theme-index "$prefix/icons/hicolor" && echo "refreshed $prefix/icons/hicolor/icon-theme.cache"
fi
echo "Done."
