# Browser player test (work package 2)

Question: can the Godot engine in `engine/` serve as the live preview inside the web app?

Short answer: **yes, with fixes**. A web build of the engine plays effect graphs that come from JavaScript, without
console errors, and frame for frame it looks like the headless render. The build is too big (about 28 MB compressed)
and the frame rate on a real GPU is still unmeasured. Both are listed under "Fixes" below.

## What was built

| File | What |
|---|---|
| `engine/player.tscn`, `engine/player.gd` | Plays one effect graph in a loop, in real time, on the game-view stage of `forge_capture.gd` (camera, sun, meadow ground, plaza, target dummy, two props). It has no capture code. It is the main scene of web builds (`run/main_scene.web` in `project.godot`). On desktop, the first user argument can be a `.fx.json` path. |
| `window.fxPlayer` | `load(jsonString)` and `restart()` as the spec asks. I also added `seek(seconds)`, which holds the effect at one time (a timeline scrub), and `play()`, which lets it run on. The tests use `seek` to get exactly the frame the capture has. The player also writes some read-only values: `ready`, `name`, `loads`, `error`, `frames`, `fps` and `firstFrameMs`. On start it plays the bundled default graph `engine/player_default.fx.json` (knight melee hit, a tick effect). |
| `engine/export_presets.cfg` | Preset "Web": Compatibility renderer, no threads (so no COOP/COEP headers are needed), output `engine/build/web/player.html`. `engine/build/` is git-ignored. |
| `engine/tools/export_web.sh` | `GODOT=... tools/export_web.sh [debug]`. It downloads nothing and stops with a message if `web_nothreads_*.zip` for this Godot version is not installed. It copies `engine/web/index.html` and `effects/samples/*.fx.json` next to the build. |
| `engine/web/index.html` | Test page: the player in a 640 x 640 iframe, a sample picker, a text area to paste a graph, a "Load graph" button and a "Restart" button. |
| `engine/tools/test_web.js` | Headless Chromium test: serves the build, opens the test page, records console errors, time to first frame, frame rates and held screenshots. |
| `engine/tools/compare_web.py` | Checks the screenshots and compares them with the headless capture sheets of the same graphs. |
| `effects/samples/` | Three test graphs: `knight__melee_hit__team_blue` (tick, 6 layers), `warrior_king__heavy_slam__fire` (medium, 18 layers), `hero__meteor_shower__fire` (hero, 55 layers). |

### Textures in the export

`fx/fx_library.gd` loads textures with `Image.load_from_file(ProjectSettings.globalize_path("res://tex/<name>.png"))`.
That needs the PNG files themselves, not imported textures. A normal export ships only the imported `.ctex` copies, so
in the browser the textures would be missing.

`export_web.sh` therefore writes a `tex/<name>.png.import` file with `importer="keep"` for every texture before it
exports. `*.import` files are git-ignored, so nothing is committed. The preset's include filter (`tex/*.png`,
`tex/*.json`) then ships the PNG files unchanged inside the `.pck`. With the files in the `.pck`, `globalize_path` +
`Image.load_from_file` works in the web build: every texture loads, and the log shows no "missing texture" errors.

The preset also has to include `fx/*` (all scripts and shaders) because of how layers load their code:

- Layer scripts are preloaded from `fx_graph.gd`.
- Three shaders are loaded with `load()` at run time (`fx_toon3d`, `fx_outline3d`, `fx_crystal`).

The "scenes" export filter does not follow these, and without `fx/*` the first build failed with "Preload file does not
exist".

## How it was measured

- Machine: shared 4-core VM with no GPU. Another long headless render ran at the same time, and the load average was
  about 2 to 4 during the measurements. Godot 4.7.2.stable.official.ed1daf0bf with its official Web export templates.
  Chromium 153.0.8010.12 (Playwright's headless shell).
- The test page was served by a local static server (`test_web.js`, no compression, loopback).
- The test was run twice on the final build:
  - **SwiftShader**: `chromium.launch()` with no options. This is Chromium's software WebGL.
  - **llvmpipe**: `FX_BROWSER_ARGS="--headless=new --use-angle=gl --ignore-gpu-blocklist"` under `xvfb-run`. This is
    Mesa's software GL, the same driver the headless capture uses.
- Reference frames come from `tools/run_forge.sh` playing the same graph files. Each graph was rendered in its own
  process: see "Not web differences" for why.
- Raw data: `docs/browser-player-test/results_*.json` and `compare_*.json`.

## Acceptance checks

| Check | Result | Evidence |
|---|---|---|
| `export_web.sh` produces a build | **pass** | `player.wasm`, `player.pck`, `player.js` and `player.html` in `engine/build/web/`. The export takes about 12 s once the import is done. |
| Test page opens from a local static server, no console errors | **pass** | 0 console errors and 0 page errors in both runs. The only non-log messages are 4 Chromium warnings ("GPU stall due to ReadPixels"), in the SwiftShader run only. They come from the screenshots. In 2 of 5 test runs, Chromium also reported one aborted request (`net::ERR_ABORTED`, once on `player.wasm` and once on `player.pck`). These are not console errors, the build still started normally, and I did not investigate them further. |
| Canvas draws non-background pixels in the effect area | **pass** | The test took 8 screenshots while the default graph played, in the centre 320 x 320 px of the 640 px canvas, and compared them with the empty stage. Pixels that changed by more than 30 on one channel: up to 31 099 (SwiftShader) and 28 805 (llvmpipe). The other screenshots fell between two loops or between frames (about 0 to 140 px). |
| A second graph loaded with `fxPlayer.load` changes the picture | **pass** | `fxPlayer.loads` went up by one for every load, and `fxPlayer.error` stayed empty. Knight and heavy slam held at the same time differ in 93 277 to 100 657 of 409 600 px. Knight and meteor shower differ in 21 607 to 50 872 px. The Restart button also works (`restart_button_ok`). |
| Report | this file | |

## Numbers

### Download size

| File | Raw | gzip -9 | brotli 11 |
|---|---|---|---|
| `player.wasm` (engine) | 39 514 754 B (37.7 MiB) | 10 153 810 B (9.7 MiB) | 7 095 787 B (6.8 MiB) |
| `player.pck` (project) | 23 229 340 B (22.2 MiB) | 22 000 105 B (21.0 MiB) | 20 401 585 B (19.5 MiB) |
| `player.js` | 279 815 B | 68 917 B | 59 854 B |
| **Total, wasm + pck + js** | **63.0 MB** | **32.2 MB** | **27.6 MB** |

Almost all of the `.pck` is the 201 PNG files in `tex/` (about 23 MB). PNG does not compress further. The player ships
every texture, although one effect uses only a few.

### Time to first frame

This is the time from the test page's navigation start to the end of the first drawn frame that has an effect in it
(`firstFrameMs`, converted to the page's time origin). It was measured on loopback, so download time is almost zero.

| Renderer | Time to first frame |
|---|---|
| SwiftShader | 2 647 ms |
| llvmpipe | 3 043 ms |

An earlier SwiftShader run on the same build setup measured 2 885 ms.

On a real network, download time comes on top. The following is arithmetic, not a measurement: 27.6 MB brotli at
50 Mbit/s is about 4.4 s more. Time to first frame on a real network and with a real GPU is **unmeasured**.

### Frame rate

Each value is frames counted over 6 s while the graph looped in real time (`fxPlayer.frames`), at 640 x 640 px. Godot's
own `Engine.get_frames_per_second()` is in brackets.

| Graph | SwiftShader (browser) | llvmpipe (browser) | llvmpipe (native player, `--print-fps`) |
|---|---|---|---|
| Empty stage | 3.7 (4) | 14.6 (15) | not measured |
| Tick: knight melee hit | 3.4 (3) | 12.7 (14) | 14 to 15 |
| Medium: warrior king heavy slam | 3.1 (4) | 11.5 (14) | not measured |
| Hero: meteor shower | 2.6 (3) | 11.5 (12) | 12 to 13 |

On the same software GL driver, the browser build runs at about 85 to 90 % of the native build's speed. The effects
themselves cost little: the empty stage alone runs at only 14.6 fps. The low numbers come from rendering in software on
a shared CPU, not from the effects or the web build. The frame rate on a real GPU (a laptop or phone browser) is
**unmeasured**: this machine has no GPU.

## Screenshots: browser next to the headless render

Each image shows, from left to right: the browser (SwiftShader, held with `fxPlayer.seek(t)` and scaled to 320 px),
the headless capture tile for the same time, and the difference multiplied by 4. Capture tile k shows the effect at
time (k + 1) / 30 s. For every held time, the best-matching tile was exactly that one.

Knight melee hit, t = 0.20 s:

Warrior king heavy slam, t = 0.80 s (the frame with the largest difference):

Meteor shower (hero), t = 1.20 s:

Empty stage:

The table gives the mean absolute difference in RGB (0..255, whole 320 px tile) between the browser frame and the
capture tile for the same time. For scale, the last column gives the difference between that capture tile and the next
one (1/30 s later).

| Graph | Held times | Browser vs capture (SwiftShader) | Browser vs capture (llvmpipe) | Capture vs next capture frame |
|---|---|---|---|---|
| Empty stage | | 0.26 | 0.25 | |
| Knight | 0.1, 0.2, 0.3, 0.5 | 0.25 to 0.61 | 0.24 to 0.61 | 0.28 to 2.79 |
| Heavy slam | 0.1 to 1.6 (7 frames) | 0.46 to 1.84 | 0.44 to 1.79 | 1.36 to 13.81 |
| Meteor shower | 0.1 to 1.6 (7 frames) | 0.37 to 1.30 | 0.36 to 1.29 | 1.30 to 10.52 |

In every held frame, the browser frame is closer to the capture frame than the capture's own next frame is. The two
browser renderers give nearly the same numbers.

## Visual differences found

1. **Anti-aliased edges.** Outlines of the dummy, the props, the plaza rim and the effect sprites differ by a pixel or
   two, and the soft edge of the dummy's shadow differs too. Flat colours (ground, plaza, body) are identical, to the
   pixel value. This is the whole of the empty-stage difference (mean 0.26, 481 px of 102 400 off by more than 30).
2. **Single spark streaks.** In the heavy slam at 0.8 s, a few small spark streaks sit a little apart or are tinted a
   little differently. This is the largest frame difference, at 1.84. Sparks integrate their motion in 1/120 s steps.
   The capture reaches t in thirty 1/30 s frames, the scrub in one jump, so float rounding can differ. In a real-time
   preview the streaks are equally plausible.
3. **Fine texture detail.** Fine detail in the meteor shower's dark scorch splat and on the slash ribbons of the
   knight hit differs slightly. The likely cause is texture filtering or mip selection between WebGL and desktop GL.
   No texture, colour, palette, timing or layer is missing or different.

I found no difference in layer timing, palette colours, blending, texture choice, camera shake, hit flash or the
impact light.

### Not web differences, but found during the test

- **The capture's painted-texture picks depend on job order.** `fx_library.gd` cycles painted texture variants with
  one counter per texture name, and the counter lives as long as the library. A capture that renders several graphs in
  one process therefore picks different variants for the second and later jobs than a capture of that graph alone. In
  a first comparison, the meteor shower's star burst used a different texture for this reason. The player resets the
  counter at every loop, so a graph looks the same in every loop and the same as a capture of it alone. Either the
  capture should do the same, or graphs should store the variant they use.
- **Effects stopped early kept their hit flash.** The hit flash layer leaves its overlay on the target until its
  `finish()` call runs. When the player stopped an effect early (restart, load or seek in the middle of a flash), that
  call never ran, and the dummy stayed white. Fixed in the player (`_stop_current()` calls `finish()` on the active
  layers). Every other user of `fx_instance.gd` that frees an instance early has the same problem; the game is one.
- **Two graph formats are in use.** The committed `fx_graph.gd` (on this branch) reads the layer key `"kind"`. The
  graphs now written to `effects/stylized-mobile/` use `"type"`, from an uncommitted `fx_graph.gd` in the main checkout.
  The hero sample in `effects/samples/` was converted to `"kind"` so it plays on this branch. The `"type"` change is
  needed: a shape layer's own `kind` parameter overwrites the layer kind in the old format. Once it is committed, the
  player needs nothing new, but the samples here must be rewritten.

## Fixes needed before using it in the web app

No changes to layers or shaders are needed for the web build.

1. **Ship only the textures a graph uses, or ship smaller ones.** The `.pck` is 19.5 MB compressed, almost all of it
   PNG textures. Options:
   - Lossless WebP or tighter PNGs.
   - A texture pack per style pack.
   - Loading textures over HTTP on demand. This would need a change in `fx_library.gd`, which today reads from the
     `.pck` by path.
2. **Measure on real hardware.** Measure frame rate and time to first frame on a mid-range laptop and a phone with a
   GPU, from a server that sends brotli. Nothing here measures that.
3. **Smaller engine build.** The wasm is 6.8 MB brotli. A custom Web template with unused modules turned off (2D
   physics, navigation, text server extras and so on) is the usual way to shrink it. Not tried.
4. **Decide the API.** `seek`/`play` and the read-only status fields are extras beyond the spec. Keep them for the
   editor timeline, or drop them.
5. **Settle the graph format** (`"type"` vs `"kind"`, above) before the web app writes graphs.

## Recommendation

**Use it, with the fixes above.** The web build plays the same graph files with the same engine code. Frame for frame
it looks like the headless render: the remaining differences are sub-pixel edges and a few spark streaks. No layer had
to change. Download size (fix 1) and a GPU frame-rate measurement (fix 2) should be done before it ships to users.
Neither is a reason to look for another renderer.
