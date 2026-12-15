#!/bin/bash
# Renders a job list headless. usage: run_forge.sh <timeout_s> <capture dir> <jobs file> [env FX_*=...]
# <capture dir> and <jobs file> are either relative to engine/ (as before) or absolute paths (anywhere on disk).
# GODOT = path to a Godot 4.7 binary (default: godot on PATH). Needs xvfb-run on a machine without a display.
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GODOT="${GODOT:-godot}"
case "$2" in /*) OUT="$2" ;; *) OUT="res://$2" ;; esac
LOG="${FX_LOG:-/tmp/forge_$(basename "$2").log}"
FX_JOBS="$3" XDG_DATA_HOME="$(mktemp -d)" timeout "${1:-600}" xvfb-run -a -s "-screen 0 640x640x24" "$GODOT" --rendering-driver opengl3 --path "$HERE" -- "$OUT" > "$LOG" 2>&1
echo "exit $?"
# FX_MIX=1: one mixed WAV per effect with placed sounds next to its frames (tools/mix_one.py; FX_SOUND_ASSETS = folder
# of asset:<id> files, FX_SFX_LIB = the lab's sample library for lib:<name>)
if [ "${FX_MIX:-0}" = "1" ]; then
	"${PYTHON:-python3}" "$HERE/tools/mix_one.py" mix-dir "$HERE/$2" ${FX_SOUND_ASSETS:+--assets "$FX_SOUND_ASSETS"} >> "$LOG" 2>&1
fi
grep -iE "SCRIPT ERROR|Parse Error|FORGE DONE|fxgraph" "$LOG" | head -40
