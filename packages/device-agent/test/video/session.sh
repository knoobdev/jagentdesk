#!/bin/sh
# Xvfb desktop with a full-screen xterm that scrolls all the time (changing content for the
# encoder), then "$@" (the device agent) inside the session.
set -eu
Xvfb :99 -screen 0 ${SCREEN:-1920x1080x24} -nolisten tcp +extension XTEST +extension RANDR +extension MIT-SHM &
for i in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.1; done
eval "$(dbus-launch --sh-syntax)"
export DBUS_SESSION_BUS_ADDRESS
openbox >/dev/null 2>&1 &
sleep 0.3
xterm -maximized -fa 'DejaVu Sans Mono' -fs 11 -e sh -c 'while true; do ls -la /usr/bin /usr/lib; done' >/dev/null 2>&1 &
if [ "$#" -gt 0 ]; then exec "$@"; fi
exec sleep infinity
