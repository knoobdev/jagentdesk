#!/bin/sh
# Downloads Cisco's OpenH264 binary into the user's data dir, where the agent looks for it
# (docs/device-agent.md § H.264). Run inside the test container only.
set -eu
VERSION=${OPENH264_VERSION:-2.5.0}
case "$(uname -m)" in
  x86_64) ARCH=linux64 ;;
  aarch64) ARCH=linux-arm64 ;;
  *) echo "no Cisco OpenH264 binary for $(uname -m)" >&2; exit 1 ;;
esac
DIR="${XDG_DATA_HOME:-$HOME/.local/share}/jagentdesk/openh264"
FILE="libopenh264-${VERSION}-${ARCH}.7.so"
mkdir -p "$DIR"
curl -fsSL "http://ciscobinary.openh264.org/${FILE}.bz2" -o "$DIR/${FILE}.bz2"
bunzip2 -f "$DIR/${FILE}.bz2"
echo "$DIR/$FILE"
