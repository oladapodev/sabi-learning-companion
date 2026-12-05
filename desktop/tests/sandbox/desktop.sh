#!/bin/sh
# A throwaway GNOME desktop for live checks of the helper engine, isolated from the owner's desktop:
#   - throwaway HOME, XDG folders and XDG_RUNTIME_DIR (so no Wayland/X socket, profile or file of the owner is used)
#   - a private session bus (dbus-run-session) with its own accessibility bus (activated on that bus)
#   - a private "system" bus for the shell (so it never talks to the real logind/upower)
#   - GNOME Shell --headless with one virtual monitor (a real Mutter, real window focus, real Wayland apps)
# No portal session, no real input (the engine runs with SABI_DRY=1: input is logged, not sent).
# Usage: tests/sandbox/desktop.sh <command...>    (runs the command inside, then tears everything down)
#   SABI_SANDBOX_SIZE=1280x720 for the owner's screen size (default 1280x800)
set -e
if [ -z "$SABI_SANDBOX_INNER" ]; then
  H=$(mktemp -d /tmp/sabi-sandbox-XXXXXX)
  mkdir -p "$H/.config" "$H/.local/share" "$H/.cache" "$H/run"; chmod 700 "$H/run"
  # (the forked bus daemons are stopped at the end by PID: --print-pid)
  SYSOUT=$(dbus-daemon --session --print-address=1 --print-pid=1 --fork --nopidfile --address="unix:path=$H/run/system_bus")
  SYS=$(echo "$SYSOUT" | head -1); SYS_PID=$(echo "$SYSOUT" | sed -n 2p)
  trap 'kill $SYS_PID 2>/dev/null' EXIT
  env -i PATH="$PATH" LANG="${LANG:-en_GB.UTF-8}" TERM=dumb \
    HOME="$H" XDG_CONFIG_HOME="$H/.config" XDG_DATA_HOME="$H/.local/share" XDG_CACHE_HOME="$H/.cache" XDG_RUNTIME_DIR="$H/run" \
    XDG_DATA_DIRS="$H/.local/share/flatpak/exports/share:/var/lib/flatpak/exports/share:/usr/local/share:/usr/share" \
    XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME DBUS_SYSTEM_BUS_ADDRESS="$SYS" \
    SABI_SANDBOX_INNER=1 SABI_ISOLATED=1 SABI_SANDBOX_HOME="$H" SABI_SANDBOX_SIZE="${SABI_SANDBOX_SIZE:-1280x800}" ${SABI_SERVER:+SABI_SERVER="$SABI_SERVER"} \
    dbus-run-session -- sh "$0" "$@"
  CODE=$?; kill "$SYS_PID" 2>/dev/null; exit $CODE
fi
# the owner's desktop has this on (toolkit-accessibility = true); a fresh HOME has it off
gsettings set org.gnome.desktop.interface toolkit-accessibility true
# no notification banners over the apps in the pictures ("Screen Lock disabled" covers the ribbon's tabs)
gsettings set org.gnome.desktop.notifications show-banners false
# a private accessibility bus (plain dbus-daemon: the system one is dbus-broker, which needs systemd to start the
# registry) and its registry, for the shell, the apps and Sabi's reader alike
A11YOUT=$(dbus-daemon --config-file=/usr/share/defaults/at-spi2/accessibility.conf --print-address=1 --print-pid=1 --fork --nopidfile 2>/dev/null)
export AT_SPI_BUS_ADDRESS=$(echo "$A11YOUT" | head -1); A11Y_PID=$(echo "$A11YOUT" | sed -n 2p)
/usr/libexec/at-spi2-registryd --use-gnome-session=false >/dev/null 2>&1 &
REG_PID=$!
sleep 0.5
gnome-shell --headless --wayland --virtual-monitor "${SABI_SANDBOX_SIZE:-1280x800}" --no-x11 >"$HOME/shell.log" 2>&1 &
SHELL_PID=$!
for i in $(seq 1 60); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.25; done
export WAYLAND_DISPLAY=wayland-0
sleep 1.5
set +e
"$@"
CODE=$?
kill "$REG_PID" "$SHELL_PID" "$A11Y_PID" 2>/dev/null
# everything else this throwaway desktop started (apps, ibus...): by PID, only processes with this throwaway HOME
sleep 0.5
for p in $(ls /proc | grep -E '^[0-9]+$'); do
  [ "$p" = "$$" ] && continue
  { tr '\0' '\n' < /proc/$p/environ; } 2>/dev/null | grep -qx "HOME=$HOME" && kill "$p" 2>/dev/null
done 2>/dev/null
exit $CODE
