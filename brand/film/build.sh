#!/usr/bin/env bash
# Assemble the film from the recordings in rec/: assets -> score -> frames -> out/*.mp4
#   ./build.sh            the 16:9 film            out/caelza-commercial.mp4
#   ./build.sh vertical   the 9:16 film and its 34 s cut   out/caelza-commercial-9x16.mp4, -9x16-34s.mp4
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[ -d node_modules/gsap ] || npm install --no-audit --no-fund
mkdir -p assets out
cp ../fonts/*.ttf assets/
for a in main cael; do for f in closed open blink; do python3 ../../scripts/looks.py render "$a" "assets/$a-$f.png" --frame "$f" --scale 16 >/dev/null; done; done
[ -f score.wav ] || python3 score.py
if [ "${1:-}" = vertical ]; then export VERT=1; FR=frames-v; OUT=out/caelza-commercial-9x16; else FR=frames; OUT=out/caelza-commercial; fi
rm -rf "$FR"; N=1872; J="${JOBS:-4}"; STEP=$(( (N + J - 1) / J ))
for i in $(seq 0 $((J - 1))); do node render.js "$FR" $((i * STEP)) $(( (i + 1) * STEP < N ? (i + 1) * STEP : N )) & done; wait
ENC=(-c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart -c:a aac -b:a 256k)
ffmpeg -loglevel error -y -framerate 30 -i "$FR/%05d.jpg" -i score.wav -af "loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000" "${ENC[@]}" -shortest "$OUT.mp4"
echo "$OUT.mp4"
if [ -n "${VERT:-}" ]; then
  # The 34 s cut: whole bars lifted from the film (the mark, the conversation, the looks, the lockup).
  SEGS="4.8:12.0 19.2:28.8 40.8:48.0 52.8:62.4"; V=""; A=""; i=0
  for s in $SEGS; do a=${s%:*}; b=${s#*:}
    V+="[0:v]trim=start=$a:end=$b,setpts=PTS-STARTPTS[v$i];"
    A+="[1:a]atrim=start=$a:end=$b,asetpts=PTS-STARTPTS,afade=t=in:d=0.012,afade=t=out:st=$(python3 -c "print($b-$a-0.012)"):d=0.012[a$i];"; i=$((i + 1)); done
  ffmpeg -loglevel error -y -framerate 30 -i "$FR/%05d.jpg" -i score.wav -filter_complex \
    "${V}${A}[v0][a0][v1][a1][v2][a2][v3][a3]concat=n=4:v=1:a=1[v][ac];[v]fade=t=in:d=0.5[vo];[ac]afade=t=in:d=0.4,loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000[ao]" \
    -map "[vo]" -map "[ao]" "${ENC[@]}" "$OUT-34s.mp4"
  echo "$OUT-34s.mp4"
fi
