#!/bin/bash
# Renderer test for the realistic look (work package 32, step 1). Runs every scene of engine/lab/realistic/ and
# writes numbers and pictures to one folder:
#   native_<renderer>/   bench pictures + results.json (Compatibility on GL, Forward+ and Mobile on Vulkan)
#   look/                look stills per renderer, and side-by-side sheets with the reference video if it is there
#   web_<build>_<gl>/    browser runs: results.json + canvas screenshots
#   web_export_*.log     export logs (the Forward+ web export is an attempt: see the doc)
#   summary.md           all frame times in one table (lab/realistic/summarize.py)
# usage: GODOT=/path/to/godot tools/realistic_test.sh [out dir]      (default engine/build/realistic_test)
# Needs: Godot 4.7 with its Web export templates installed, xvfb-run, a Vulkan driver for Forward+ / Mobile
# (on a machine without a GPU: Mesa lavapipe, package mesa-vulkan-drivers), node with playwright, ffmpeg (optional).
# Env: SECS (measuring time per scenario, default 3), REF (reference video), SKIP_WEB=1, SKIP_NATIVE=1, SKIP_LOOK=1.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
LAB="$HERE/lab/realistic"
GODOT="${GODOT:-godot}"
OUT="$(mkdir -p "${1:-$HERE/build/realistic_test}" && cd "${1:-$HERE/build/realistic_test}" && pwd)"
SECS="${SECS:-3}"
REF="${REF:-$HERE/../bench/reference/spin-strike.mp4}"  # the reference clip is not in the repository
XVFB=(xvfb-run -a -s "-screen 0 1280x720x24")
echo "out: $OUT"
"$GODOT" --version | tail -n 1 > "$OUT/godot_version.txt"

"$GODOT" --headless --path "$LAB" --import > "$OUT/import.log" 2>&1 || true

driver_for() { [ "$1" = gl_compatibility ] && echo opengl3 || echo vulkan; }

if [ -z "${SKIP_NATIVE:-}" ]; then
	for m in gl_compatibility forward_plus mobile; do
		echo "native bench: $m"
		mkdir -p "$OUT/native_$m"
		timeout 3600 "${XVFB[@]}" "$GODOT" --rendering-method "$m" --rendering-driver "$(driver_for $m)" --path "$LAB" \
			-- "out=$OUT/native_$m" "secs=$SECS" > "$OUT/native_$m/log.txt" 2>&1
		grep -c '^BENCH ' "$OUT/native_$m/log.txt" | sed "s/^/  scenarios: /"
	done
fi

if [ -z "${SKIP_LOOK:-}" ]; then
	mkdir -p "$OUT/look"
	for m in gl_compatibility mobile forward_plus; do
		echo "look: $m"
		timeout 3600 "${XVFB[@]}" "$GODOT" --rendering-method "$m" --rendering-driver "$(driver_for $m)" --fixed-fps 30 \
			--path "$LAB" res://look.tscn -- "out=$OUT/look" > "$OUT/look/log_$m.txt" 2>&1
	done
	if [ -f "$REF" ] && command -v ffmpeg > /dev/null; then
		# reference frames: burst 2.25 s, fade 3.0 s; the strip pairs the look's 0.5/1.0/1.4/2.0/2.8 s with the video's
		# 1.25/2.25/2.6/3.0/3.75 s (the look scene runs faster than the video)
		VT=(1.25 2.25 2.60 3.00 3.75)
		LT=(0.50 1.00 1.40 2.00 2.80)
		for i in 0 1 2 3 4; do
			ffmpeg -v error -y -ss "${VT[$i]}" -i "$REF" -frames:v 1 -vf scale=1280:720 "$OUT/look/ref_t${VT[$i]}.png"
		done
		for m in gl_compatibility mobile forward_plus; do
			ffmpeg -v error -y -i "$OUT/look/ref_t2.25.png" -i "$OUT/look/look_${m}_t1.00.png" \
				-filter_complex hstack "$OUT/look/compare_burst_$m.png"
			ffmpeg -v error -y -i "$OUT/look/ref_t3.00.png" -i "$OUT/look/look_${m}_t2.00.png" \
				-filter_complex hstack "$OUT/look/compare_fade_$m.png"
		done
		IN=()
		for i in 0 1 2 3 4; do IN+=(-i "$OUT/look/ref_t${VT[$i]}.png"); done
		for i in 0 1 2 3 4; do IN+=(-i "$OUT/look/look_forward_plus_t${LT[$i]}.png"); done
		ffmpeg -v error -y "${IN[@]}" -filter_complex \
			"[0][1][2][3][4]hstack=5[a];[5][6][7][8][9]hstack=5[b];[a][b]vstack,scale=2560:-1" "$OUT/look/strip_forward_plus.png"
	else
		echo "  no reference video or no ffmpeg: no side-by-side sheets"
	fi
fi

if [ -z "${SKIP_WEB:-}" ]; then
	# 1. the lab as it is: the web uses rendering_method.web = gl_compatibility
	rm -rf "$OUT/web_build_compat" && mkdir -p "$OUT/web_build_compat"
	"$GODOT" --headless --path "$LAB" --export-release Web "$OUT/web_build_compat/index.html" > "$OUT/web_export_compat.log" 2>&1
	echo "web export compat: exit $?"
	# 2. a copy that asks for Forward+ on the web
	TMP="$(mktemp -d)"
	cp "$LAB"/*.gd "$LAB"/*.gdshader "$LAB"/*.tscn "$LAB"/project.godot "$LAB"/export_presets.cfg "$TMP/"
	sed -i 's/rendering_method.web="gl_compatibility"/rendering_method.web="forward_plus"/' "$TMP/project.godot"
	rm -rf "$OUT/web_build_fplus" && mkdir -p "$OUT/web_build_fplus"
	"$GODOT" --headless --path "$TMP" --import > /dev/null 2>&1
	"$GODOT" --headless --path "$TMP" --export-release Web "$OUT/web_build_fplus/index.html" > "$OUT/web_export_fplus.log" 2>&1
	echo "web export forward_plus: exit $?"
	rm -rf "$TMP"
	if cmp -s "$OUT/web_build_compat/index.wasm" "$OUT/web_build_fplus/index.wasm"; then
		echo "same engine wasm for both web exports" | tee "$OUT/web_wasm_same.txt"
	fi
	echo "web bench: compat build, SwiftShader"
	node "$LAB/web_bench.cjs" "$OUT/web_build_compat" "$OUT/web_compat_swiftshader" "secs=$SECS" | tail -n 1
	echo "web bench: compat build, llvmpipe"
	FX_BROWSER_ARGS="--headless=new --use-angle=gl --ignore-gpu-blocklist" "${XVFB[@]}" \
		node "$LAB/web_bench.cjs" "$OUT/web_build_compat" "$OUT/web_compat_llvmpipe" "secs=$SECS" | tail -n 1
	echo "web bench: forward_plus build, SwiftShader (which renderer actually runs)"
	node "$LAB/web_bench.cjs" "$OUT/web_build_fplus" "$OUT/web_fplus_swiftshader" "only=base,glow_off,glow&secs=$SECS" | tail -n 1
fi

python3 "$LAB/summarize.py" "$OUT" > "$OUT/summary.md" && echo "summary: $OUT/summary.md"
