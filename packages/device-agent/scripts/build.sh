#!/usr/bin/env bash
# Builds one agent binary with the release version and update key stamped in.
#   scripts/build.sh <goos> <goarch> <version> <out> [update-public-key-b64]
set -euo pipefail
cd "$(dirname "$0")/.."
goos=$1 goarch=$2 version=$3 out=$4 pub=${5:-}
ldflags="-s -w -X jagentdesk/device-agent/internal/sysinfo.Version=${version}"
if [[ -n "$pub" ]]; then
  ldflags+=" -X jagentdesk/device-agent/internal/update.PublicKey=${pub}"
fi
cgo=0
if [[ "$goos" == darwin ]]; then
  cgo=1
  export MACOSX_DEPLOYMENT_TARGET=13.0
fi
GOOS=$goos GOARCH=$goarch CGO_ENABLED=$cgo go build -trimpath -ldflags "$ldflags" -o "$out" ./cmd/jagentdesk-device-agent
