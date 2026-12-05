#!/bin/bash
# The v0.12.12 path: `figcraft-cli convert`, then one `figcraft-cli render` per page.
# usage: bench-cli.sh <figcraft-cli> <in.json> <outDir> <pages> [scale=0.5]
set -euo pipefail
CLI=$1; IN=$2; OUT=$3; PAGES=$4; SCALE=${5:-0.5}
rss() { awk '/maximum resident set size/{print int($1/1048576)}' "$1"; }
s=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
/usr/bin/time -l "$CLI" convert "$IN" "$OUT/cli.figcraft" >/dev/null 2>"$OUT/t-convert.txt"
e=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
echo "convert_s=$(echo "$e - $s" | bc) convert_maxrss_MB=$(rss "$OUT/t-convert.txt")"
s=$e; peak=0
for i in $(seq 1 "$PAGES"); do
  /usr/bin/time -l "$CLI" render "$OUT/cli.figcraft" --page "Page $i" --scale "$SCALE" --out "$OUT/cli-p$i.png" >/dev/null 2>"$OUT/t-render.txt"
  r=$(rss "$OUT/t-render.txt"); [ "$r" -gt "$peak" ] && peak=$r
done
e=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
echo "render_all_s=$(echo "$e - $s" | bc) render_peak_maxrss_MB=$peak"
