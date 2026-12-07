#!/bin/zsh
# Usage: run-electron.sh <label> [electron-proof args...]  (one Electron process per call)
set -u
ROOT=/Users/ngocchanh/Project/private/organisations/hdc/jagentdesk-plat-fcspike
E=$ROOT/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
TMP=/Users/ngocchanh/.jad-plat/work/q3-tmp
label=$1; shift
D=$TMP/ud-$label; rm -rf $D; mkdir -p $D
unset_args=($(env | grep -E '^CLAUDE' | cut -d= -f1 | sed 's/^/-u /'))
env $unset_args nice -n 10 $E $ROOT/spike/figcraft/q3/electron-proof.cjs --user-data-dir=$D "$@" > $TMP/electron-$label.log 2>&1
echo "[$label] exit=$?"
grep -E '^Q3' $TMP/electron-$label.log
