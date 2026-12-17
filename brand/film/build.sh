#!/usr/bin/env bash
# Assemble the film from the recordings in rec/: assets -> score -> frames -> out/caelza-commercial.mp4
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[ -d node_modules/gsap ] || npm install --no-audit --no-fund
mkdir -p assets out
cp ../fonts/*.ttf assets/; cp ../art/caelza-app-icon-src.png assets/icon-art.png
for a in main cael; do for f in closed open blink; do python3 ../../scripts/looks.py render "$a" "assets/$a-$f.png" --frame "$f" --scale 16 >/dev/null; done; done
python3 score.py
rm -rf frames; N=1872; J="${JOBS:-4}"; STEP=$(( (N + J - 1) / J ))
for i in $(seq 0 $((J - 1))); do node render.js frames $((i * STEP)) $(( (i + 1) * STEP < N ? (i + 1) * STEP : N )) & done; wait
ffmpeg -loglevel error -y -framerate 30 -i frames/%05d.jpg -i score.wav \
  -af "loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000" -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart -c:a aac -b:a 256k -shortest out/caelza-commercial.mp4
echo "out/caelza-commercial.mp4"
