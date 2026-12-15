#!/bin/bash
# A clip strip of an effect: 8 held frames (or the times given) side by side, for reviews and pull requests.
# usage: GODOT=/path/to/godot tools/clip_strip.sh <out.jpg> <times, comma-separated> <file.fx.json> [crop w:h:x:y]
# The frames are 1280 x 720 stage shots (FX_SHOT_CAM, default hero; tools/stage_shots.gd), each scaled to 480 px wide
# (after the optional crop) and joined left to right. A reference video strip comes from
# tools/clip_strip.sh --video <out.jpg> <times> <video file> [crop].
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GODOT="${GODOT:-godot}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
if [ "$1" = "--video" ]; then
	shift
	OUT="$1"; TIMES="$2"; SRC="$3"; CROP="${4:-}"
	i=0
	for t in ${TIMES//,/ }; do
		ffmpeg -loglevel error -y -ss "$t" -i "$SRC" -frames:v 1 "$TMP/f_$(printf %02d $i).png"
		i=$((i + 1))
	done
else
	OUT="$1"; TIMES="$2"; SRC="$3"; CROP="${4:-}"
	FX_SHOT_CAM="${FX_SHOT_CAM:-hero}" FX_SHOT_SIZE=1280x720 FX_SHOT_SETTLE=2 timeout 600 xvfb-run -a -s "-screen 0 1280x720x24" \
		"$GODOT" --rendering-driver opengl3 --path "$HERE" -s tools/stage_shots.gd -- "$TMP/shots" "$TIMES" "$SRC" > "$TMP/log" 2>&1
	if grep -q "SCRIPT ERROR" "$TMP/log"; then
		grep "SCRIPT ERROR" "$TMP/log" | head -5 >&2
		exit 1
	fi
	i=0
	for t in ${TIMES//,/ }; do
		cp "$TMP/shots/$(basename "$SRC" .fx.json)_$t.png" "$TMP/f_$(printf %02d $i).png"
		i=$((i + 1))
	done
fi
FILTER="scale=480:-2"
[ -n "$CROP" ] && FILTER="crop=$CROP,$FILTER"
n=$(ls "$TMP"/f_*.png | wc -l)
ffmpeg -loglevel error -y -i "$TMP/f_%02d.png" -vf "$FILTER,tile=${n}x1" -frames:v 1 -q:v 3 "$OUT"
echo "STRIP $OUT ($n frames)"
