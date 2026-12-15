#!/bin/bash
# Full-quality stills of realistic effects (work package 33, feature 8): the preview player's stage rendered in Forward+
# instead of Compatibility, so the realistic pack gets haze lit by the effect lights, floor reflections, light shadows
# and the wider glow. Same pictures and cameras as tools/stage_shots.gd (FX_SHOT_CAM, FX_SHOT_SIZE).
# usage: GODOT=/path/to/godot tools/capture_forward_plus.sh <out dir> <time|impact> <file.fx.json>...
# Needs Vulkan. On a machine without a GPU, Mesa's software driver works for stills (package mesa-vulkan-drivers, or
# VK_ICD_FILENAMES pointing at a lavapipe ICD file); about 10 to 30 s per picture there. Other style packs render as
# they would anywhere else: their look does not depend on the renderer settings this adds.
HERE="$(cd "$(dirname "$0")/.." && pwd)"
GODOT="${GODOT:-godot}"
OUT="$1"
shift
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
ARGS=()
for f in "${@:2}"; do
	case "$f" in /*) ARGS+=("$f") ;; *) ARGS+=("$PWD/$f") ;; esac
done
xvfb-run -a -s "-screen 0 1920x1080x24" "$GODOT" --rendering-method forward_plus --rendering-driver vulkan --path "$HERE" \
	-s tools/stage_shots.gd -- "$OUT" "$1" "${ARGS[@]}" 2>&1 | grep -E "SHOT|Forward|SCRIPT ERROR|Parse Error"
