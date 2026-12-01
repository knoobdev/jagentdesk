#!/bin/sh
# Starts the desktop session: Xvfb, a session D-Bus (AT-SPI rides on it),
# openbox, then runs "$@" inside that session (the device agent).
set -eu
# XVFB_SCREEN sizes the root window; XVFB_MONITORS splits it into RandR monitors
# ("WxH+X+Y,WxH+X+Y", the first primary) like a multi-monitor desktop.
Xvfb :99 -screen 0 "${XVFB_SCREEN:-1600x1000x24}" -nolisten tcp +extension XTEST +extension RANDR &
for i in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.1; done
eval "$(dbus-launch --sh-syntax)"
export DBUS_SESSION_BUS_ADDRESS
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
openbox >/dev/null 2>&1 &
sleep 0.5
# Monitors set before the window manager is up do not stay.
if [ -n "${XVFB_MONITORS:-}" ]; then
  n=0
  for m in $(echo "$XVFB_MONITORS" | tr ',' ' '); do
    w=${m%%x*}; rest=${m#*x}; h=${rest%%[+-]*}; pos=${rest#"$h"}
    # The first monitor takes Xvfb's only output; the others are outputless (virtual) monitors.
    if [ $n -eq 0 ]; then out=screen; else out=none; fi
    xrandr --display :99 --setmonitor "MON-$((n + 1))" "$w/300x$h/200$pos" "$out"
    n=$((n + 1))
  done
  xrandr --display :99 --listmonitors
fi
if [ "$#" -gt 0 ]; then exec "$@"; fi
exec sleep infinity
