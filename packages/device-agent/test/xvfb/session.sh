#!/bin/sh
# Starts the desktop session: Xvfb, a session D-Bus (AT-SPI rides on it),
# openbox, then runs "$@" inside that session (the device agent).
set -eu
Xvfb :99 -screen 0 1600x1000x24 -nolisten tcp +extension XTEST +extension RANDR &
for i in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.1; done
eval "$(dbus-launch --sh-syntax)"
export DBUS_SESSION_BUS_ADDRESS
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
openbox >/dev/null 2>&1 &
sleep 0.5
if [ "$#" -gt 0 ]; then exec "$@"; fi
exec sleep infinity
