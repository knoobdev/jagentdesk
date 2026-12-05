#!/bin/sh
# fcwasm measurement matrix: official 0.19.0 single-thread, JAgentDesk single, JAgentDesk threaded,
# one after another (never in parallel), on the given document. Results: one JSON line per run.
# usage: wasm-matrix.sh <doc.figcraft> <out.jsonl> [views="fit zoomed"] [dpr=1]
set -eu
DOC=$1
OUT=$2
VIEWS=${3:-"fit zoomed"}
DPR=${4:-1}
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
OFFICIAL=${OFFICIAL_WEB:-$HOME/.jad-plat/work/web-official}
# Isolation: no CLAUDE* variables reach the browser.
for v in $(env | grep -E '^CLAUDE' | cut -d= -f1); do unset "$v"; done
for VIEW in $VIEWS; do
  for RUN in "official:$OFFICIAL:0" "single:$REPO/packages/figcraft-web/dist/single:0" "threaded:$REPO/packages/figcraft-web/dist/threaded:auto"; do
    LABEL=${RUN%%:*}
    REST=${RUN#*:}
    DIR=${REST%:*}
    THREADS=${REST##*:}
    BENCH_VIEW=$VIEW BENCH_DPR=$DPR nice -n 10 node "$HERE/wasm-bench.cjs" "$DIR" "$DOC" "$LABEL-dpr$DPR" "$THREADS" 6 \
      | tail -1 | tee -a "$OUT"
  done
done
