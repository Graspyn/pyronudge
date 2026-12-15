#!/bin/bash
# Exports the browser player (export preset "Web": Compatibility renderer, no threads) to engine/build/web/ with the test
# page and the sample graphs next to it. The work is done by scripts/export-web.mjs (the same on Windows and macOS:
# node scripts/export-web.mjs); this wrapper stays for the docs and tools that call it.
# usage: GODOT=/path/to/godot tools/export_web.sh [debug]
# Downloads nothing: the Web export templates for exactly this Godot version must be installed (npm run setup does it).
# Serve the folder with any static server, e.g.  python3 -m http.server -d build/web 8060  ->  http://localhost:8060/
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/../scripts/export-web.mjs" "$@"
