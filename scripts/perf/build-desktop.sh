#!/usr/bin/env bash
# Builds an unsigned, unpacked desktop app (<Name>.app under packages/desktop/release/mac-*/)
# for the bench (spec 47.3). Same layout and production renderer bundle as a release, without
# signing, notarization, dmg/zip, or the session-share web bundle (served only to share guests).
#
#   scripts/perf/build-desktop.sh jagentdesk /abs/path/to/jagentdesk-checkout
#   scripts/perf/build-desktop.sh paseo      /abs/path/to/paseo-checkout
#
# Heavy: run it alone, under nice.
set -euo pipefail

PRODUCT="${1:?product: jagentdesk or paseo}"
ROOT="$(cd "${2:?checkout root}" && pwd)"
SKIP_SERVER="${SKIP_SERVER:-0}"

cd "$ROOT"
export CSC_IDENTITY_AUTO_DISCOVERY=false
for name in $(env | grep -E '^CLAUDE' | cut -d= -f1); do unset "$name"; done

builder_flags=(--config electron-builder.yml --dir -c.mac.notarize=false -c.mac.identity=null)

case "$PRODUCT" in
  jagentdesk)
    [ "$SKIP_SERVER" = 1 ] || npm run build:server
    npm run build --workspace=@jagentdesk/expo-two-way-audio
    (cd packages/app && npx cross-env JAGENTDESK_WEB_PLATFORM=electron npx expo export --platform web --output-dir dist --source-maps --max-workers 2)
    (cd packages/desktop && npm run build:main && node scripts/fetch-go-ios.mjs && npx electron-builder "${builder_flags[@]}")
    ;;
  paseo)
    [ "$SKIP_SERVER" = 1 ] || npm run build:server
    npm run build --workspace=@getpaseo/plugin
    npm run build --workspace=@getpaseo/expo-two-way-audio
    (cd packages/app && npx cross-env PASEO_WEB_PLATFORM=electron npx expo export --platform web --max-workers 2)
    # assets/icon.icon needs Xcode 26's actool; the bench does not care about the icon.
    icon_flag=()
    if [ -f packages/desktop/assets/icon.png ]; then icon_flag=(-c.mac.icon=assets/icon.png); fi
    (cd packages/desktop && npm run build:main && npx electron-builder "${builder_flags[@]}" "${icon_flag[@]}")
    ;;
  *)
    echo "unknown product $PRODUCT" >&2
    exit 1
    ;;
esac

ls -d "$ROOT"/packages/desktop/release/mac*/*.app
