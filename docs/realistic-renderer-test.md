# Renderer test for the realistic look (work package 32, step 1)

Question: can the engine render the look of the reference video (`spin-strike.mp4`: a spinning sword strike with blue
lightning, a burst, thousands of sparks, lightning on the floor) in real time, and where: in the web player as it is,
in a reduced web preview with a full-quality capture, or only as a streamed native render?

Short answer: **recommendation (b)**, a realistic pack whose web preview runs on the Compatibility renderer and whose
captures are rendered natively with Forward+. Every feature on the list works in the web build of Godot 4.7.2
(glow, GPU particles with ground collision, moving lights with shadows, ribbons rebuilt each frame, screen-space
distortion, soft particle fade). The web cannot use Forward+ or Mobile: Godot 4.7.2 has no WebGPU renderer, and a web
export that asks for Forward+ quietly runs Compatibility. What only Forward+ adds is haze that catches the lights, floor
reflections and a wider glow range. In the look test those make a visible but not decisive difference. Frame times on a
real GPU are **not measured**: this machine has no GPU (see "Limits of this test").

## What was built

| Path | What |
|---|---|
| `engine/lab/realistic/` | A separate small Godot project (its own `project.godot`, so the engine project and its web export skip it: its import prints "Detected another project.godot at res://lab/realistic. The folder will be ignored.", and `check_graph.gd` still reports 115 effects, 0 differ; nothing here touches `player.gd`, the stage or the layer code). Kept as the record. |
| `bench.gd` / `bench.tscn` | 20 scenarios on one dark stage at 1280 x 720: glow, 2 000 / 10 000 / 50 000 CPU and GPU particles, GPU particles with ground collision, 8 moving lights with and without shadows, 1 and 16 ribbons rebuilt every frame, screen-space distortion, soft particle fade. Each scenario measures the frame time (1 s warm-up, then up to 3 s), takes a picture at a fixed animation time and checks with a pixel metric that the feature shows: the feature against a control scenario without it. |
| `look.gd` / `look.tscn` | The look test: a grey mannequin in a lunge with a sword, a swirl of light arcs, crackling bolts around it, a burst (flash, horizontal light streak, radial branching bolts, 6 000 sparks that fall and stay on the floor, a moving light with shadows), then lightning crawling on the floor, a long bolt across the figure and 2 500 embers hanging in the air. Fixed 30 frames per second, so every run gives the same pictures. |
| `lab_util.gd`, `*.gdshader` | Strips (ribbons and bolts) rebuilt into an `ImmediateMesh`, branching bolts by midpoint displacement, the mannequin, picture metrics; an additive bright-range strip shader (optional soft fade), the distortion and the soft-fade test shaders. |
| `web_bench.cjs` | Opens the web build of the bench in headless Chromium, records every result line, console messages, download sizes and the first frame time, and takes a canvas screenshot after each scenario. |
| `summarize.py` | Writes one table of all runs. |
| `engine/tools/realistic_test.sh` | Runs everything with one command: `GODOT=/path/to/godot tools/realistic_test.sh [out dir]`. Native bench in all three renderers, the look in all three renderers with side-by-side sheets against the video, both web exports, three browser runs, summary. About 25 minutes on this machine. |

Raw data from the run reported here: `docs/realistic-renderer-test/` (`results_*.json` per run, `summary.md`, the
pictures below, the log of the Forward+ web export).

## How it was measured

- Machine: shared cloud VM, 4 cores, 15 GB, **no GPU**. Godot 4.7.2.stable.official.ed1daf0bf with its official
  web export templates (`web_nothreads_release`), Chromium 153.0.8010.12 (Playwright's headless shell).
- Godot, the templates and Mesa's software Vulkan driver (lavapipe, package `mesa-vulkan-drivers`) were not in this
  session and were installed for the test. Nothing else ran during the measured run.
- "Software WebGL" is Chromium's SwiftShader (`chromium.launch()` without options). "llvmpipe" is Chromium on Mesa's
  software GL (`--use-angle=gl` under `xvfb-run`). Both draw on the CPU. **"Hardware WebGL" could not be measured**:
  there is no GPU. The spec asks for it; it has to be run on a machine with a GPU (the script runs unchanged there
  with `FX_BROWSER_ARGS` left empty in a headed browser).
- Native: Compatibility on GL (llvmpipe), Forward+ and Mobile on Vulkan (lavapipe), under `xvfb-run`, vsync off.
- In the browser a frame can never be shorter than the display refresh (requestAnimationFrame, 16.7 ms here).
  None of the software runs came near that floor except the trivial ones.
- All frame times below are **software-rendering times**. They say which feature costs more than another on the same
  driver; they say nothing about the frame rate a user with a GPU will see.

## 1. Web, Compatibility renderer (what users have today)

Every feature renders in the web build. Frame time at 1280 x 720 in ms, mean / p95, and the check result.

| Scenario | Web, SwiftShader | Web, llvmpipe | Check (feature against control) | Verdict |
|---|---|---|---|---|
| Empty stage | 121 / 137 | 22 / 29 | | |
| Glow on bright colours | 202 / 262 | 44 / 52 | ring around a bright sphere 1.43x brighter than without glow | works, with limits: the halo is small (Forward+ 5.7x with the same settings), and it costs about as much as the whole scene |
| 2 000 CPU particles | 165 / 195 | 24 / 30 | | works |
| 10 000 CPU particles | 335 / 374 | 35 / 44 | | works |
| 50 000 CPU particles | 1 240 / 1 347 | 88 / 118 | | works, too slow in software |
| 2 000 GPU particles | 159 / 188 | 23 / 28 | | works |
| 10 000 GPU particles | 294 / 339 | 35 / 44 | | works |
| 50 000 GPU particles | 1 007 / 1 196 | 89 / 119 | | works, too slow in software |
| 2 000 GPU particles + ground collision | 142 / 162 | 25 / 31 | 30x more lit pixels on the floor patch than without collision | works |
| 10 000 GPU particles + ground collision | 305 / 354 | 36 / 46 | 11x | works |
| 50 000 GPU particles + ground collision | 889 / 966 | 113 / 135 | 2.1 to 2.9x (the patch is full) | works |
| CPU particles + ground collision | | | `CPUParticles3D` has no collision property (checked in the engine) | not available |
| 8 moving lights, no shadows | 281 / 306 | 43 / 48 | | works |
| 8 moving lights with shadows | 935 / 1 002 | 141 / 156 | shadows visible | works, with limits: about 3.3x the cost, and the lit picture gets brighter when shadows are switched on (226 000 px change, against 8 000 to 12 000 in Forward+ and Mobile, where only the shadows change). Not investigated further. |
| 1 ribbon (128 points) rebuilt each frame | 129 / 151 | 25 / 30 | 2 900 px drawn | works, costs almost nothing |
| 16 ribbons rebuilt each frame | 137 / 157 | 31 / 38 | 52 000 px drawn | works |
| Screen-space distortion | 139 / 154 | 24 / 28 | 13 800 px shifted against the same quad with strength 0 | works, costs almost nothing |
| Soft particle fade against scene depth | 125 / 149 | 23 / 27 | 4 200 px faded along the line where the card meets the floor | works, costs almost nothing |

The browser build draws exactly what the native Compatibility build draws: on llvmpipe the web screenshots and the
native pictures are pixel-identical for every held scenario (mean difference 0.00 to 0.01 of 255); only the running
particles differ, because they cannot be held. So the native Compatibility look stills below are what the web
preview shows.

Web pictures (llvmpipe), left to right and top to bottom: glow off, glow on, 10 000 particles, the same with ground
collision, 8 lights, 8 lights with shadows, 16 ribbons, distortion off, distortion on, soft fade off, soft fade on,
empty stage:

Download: the engine (`index.wasm`) is 7.1 MB with brotli (10.2 MB gzip, 39.5 MB raw), the same file the player
uses today. The lab's own `.pck` is 36 KB: the realistic features add shaders and scripts, not engine size.
First frame on loopback: 1 742 ms (SwiftShader), 2 290 ms (llvmpipe). Console: no errors; the only warnings are
Chromium's "GPU stall due to ReadPixels", caused by the test's own picture readback.

## 2. Web, the other renderers

**No.** Godot 4.7.2 cannot run Forward+ or Mobile in the browser, and has no WebGPU renderer:

- The editor's renderer selection note says: "On the web platform, the Compatibility renderer is always used."
  (text inside the Godot 4.7.2 editor binary, shown with the renderer choice).
- The web export template has no WebGPU code: `godot.js` creates only `webgl` / `webgl2` contexts and never touches
  `navigator.gpu`, and the strings of `godot.wasm` contain no WebGPU reference. The browser itself has WebGPU
  (`navigator.gpu` exists in this Chromium); the engine does not use it.
- Test: a copy of the lab with `rendering_method.web="forward_plus"` exports **without any warning**
  (`realistic-renderer-test/web_export_fplus.log`) and produces the same `index.wasm` byte for byte. In the browser
  the engine log says `OpenGL API OpenGL ES 3.0 (WebGL 2.0 ...) - Compatibility`, and the glow check gives the same
  1.43x as the Compatibility build. A trap for later code: in that build `RenderingServer.get_current_rendering_method()`
  answers `forward_plus` and the driver name `vulkan`, which are the project settings, not what runs.

So there is no download size or first-frame time for a Forward+ web build: there is no such build.

## 3. Native, Forward+ and Mobile

All 20 scenarios run in all three renderers on this machine (software Vulkan for Forward+ and Mobile). What could be
judged here: that each feature works and how it looks. What could not: speed on a GPU (software Vulkan is slower than
software GL here, which says nothing about real hardware).

| Scenario | Compatibility (GL, llvmpipe) | Mobile (Vulkan, lavapipe) | Forward+ (Vulkan, lavapipe) |
|---|---|---|---|
| Empty stage | 14 / 17 | 26 / 31 | 37 / 43 |
| Glow (check) | 38 / 44 (1.39x) | 32 / 39 (2.72x) | 134 / 142 (5.71x) |
| 50 000 GPU particles + collision | 104 / 128 | 87 / 117 | 131 / 157 |
| 8 lights with shadows | 123 / 144 | 153 / 173 | 151 / 185 |
| 16 ribbons | 29 / 34 | 44 / 51 | 59 / 66 |
| Distortion | 16 / 19 | 37 / 42 | 56 / 65 |
| Soft fade | 17 / 20 | 32 / 37 | 48 / 55 |

All rows: `realistic-renderer-test/summary.md`. Forward+ pictures, same layout as above:

Differences that matter for the look:

- **Glow range.** With the same settings the halo is 1.4x the dark ring's brightness in Compatibility, 2.7x in Mobile and
  5.7x in Forward+. Compatibility can still give a strong glow, but needs its own, stronger settings.
- **Only Forward+:** volumetric fog (haze lit by the effect's lights), screen-space reflections on the floor, SDF and
  heightfield particle collision (not tested here; the box collider used here works everywhere).
- **Shadows** in Compatibility change the lit picture, not just add shadows (see section 1).

## 4. Look

The look scene, rendered in Forward+ (the best available renderer), next to the reference video. Left the video, right
the render.

Burst (video 2.25 s, render 1.0 s):

Fade, lightning on the floor and sparks hanging (video 3.0 s, render 2.0 s):

Five frames, video on top (1.25, 2.25, 2.6, 3.0, 3.75 s), render below (0.5, 1.0, 1.4, 2.0, 2.8 s):

The same scene in Compatibility (what the web preview shows) and Mobile:
burst, Compatibility,
fade, Compatibility,
burst, Mobile,
fade, Mobile.

How close it is, honestly: **the ingredients are there, the picture is not yet there.** Bright-range glow, the light
streak, branching flickering bolts, bolts crawling on the floor, thousands of sparks that land and stay, hanging embers
and a moving light that throws the figure's shadow all render, in all three renderers. What is missing against the
video:

- **Light on the floor.** The video's floor glows blue under the burst and around the floor lightning; the render's
  floor stays mostly dark. Needs ground marks (an additive decal or a lit floor projection), more lights or baked light
  cards: part 2 work.
- **The swirl.** The video's trail is a wide, dense disc of light with many layered streaks; the render has three thin
  arcs. That is the `trail` layer of step 2 (width over length, scrolled texture, a second wide soft pass).
- **Sparks** in the video are blue, soft, larger ellipses with motion blur; the render's sparks are thin and white-ish.
  Material and size work, not renderer limits.
- **The figure** is a capsule mannequin; the video has a sculpted character and a camera that moves (the first video
  frames are from above). Package 30 brings the character; the camera track is part 2.
- **Forward+ against Compatibility** in this scene: Forward+ adds a little haze around the flash and floor
  reflections; Compatibility's glow is tighter. Side by side, the Compatibility stills are recognisably the same effect.
  The difference to the video is much larger than the difference between the renderers.

## 5. Cost of a server-rendered preview

Only needed if the web cannot carry the look; by sections 1 and 4 it can carry a reduced version. Numbers for
comparison, no building:

- **GPU class:** not measured (no GPU here). The look scene is a small scene by game standards (one figure, a floor,
  a few thousand particles, two shadowed lights), so an entry-level data-centre GPU should be enough at 1280 x 720 and
  30 fps. That is an **assumption**, to be checked with `realistic_test.sh` on such a machine.
- **Price of that GPU:** AWS EC2 `g4dn.xlarge` (1 x NVIDIA T4 16 GB, 4 vCPU, 16 GB), on demand, us-east-1:
  **$0.526 per hour** (doit.com price list, https://www.doit.com/compute/spot/us-east-1/g4dn.xlarge, read
  2026-11-14).
- **Bandwidth, measured:** the reference video itself (1280 x 720, 24 fps, full of sparks) re-encoded with x264
  `-preset veryfast -tune zerolatency` needs **4.1 Mbit/s** at CRF 23 and **2.6 Mbit/s** at CRF 28. At 30 fps,
  scaled by frame count (arithmetic, not measured): about 5.2 Mbit/s, so **about 2.3 GB per streamed hour**.
- **Egress:** AWS data transfer out to the internet $0.09 per GB for the first 10 TB a month (egresscost.com, rates
  verified against AWS in September 2026, https://egresscost.com/aws/data-transfer-pricing): about **$0.21 per
  streamed hour**.
- **Total:** about **$0.74 per hour of preview per user** if each user gets their own instance (arithmetic from the two
  prices above), plus a streaming server (WebRTC), session start-up time and a network round trip of latency on every
  camera move and scrub. Several users per GPU would lower the price; not measured.

## 6. Recommendation: (b) realistic pack with a reduced web preview and a full-quality capture

Why:

- Every feature the video needs (glow, thousands of GPU particles with ground collision, moving shadowed lights,
  ribbons rebuilt every frame, distortion, soft fade) works in the web build as it is, with no extra engine download.
  The look scene in Compatibility is recognisably the effect.
- Forward+ only adds polish (haze, floor reflections, wider glow), and it cannot run in the browser at all in this
  Godot version. Captures (sheets, turntables, exports) are rendered natively anyway, so they can use Forward+.
- (a) would mean giving up the haze and reflections in captures too, for no gain. (c) costs about $0.74 per user-hour,
  adds latency and a streaming stack, and buys only the Forward+ polish.

What it means for building it:

- One effect graph, two render profiles: the web preview in Compatibility, the capture in Forward+. Layer parameters
  stay renderer-neutral (`intensity` above 1, glow on or off, particle counts); the player picks glow settings per
  renderer, because the same settings give a much smaller halo in Compatibility. Forward+-only features (volumetric
  haze, floor reflections) belong to the stage of a capture, never to a layer, so that a graph never depends on them.
- The preview's speed on real GPUs must be measured before step 2's samples are judged: run `realistic_test.sh` on a
  laptop and a phone-class GPU (the spec's "hardware WebGL", not possible here).
- **Unity and Unreal later:** both have HDR colour, bloom, GPU particles with collision, ribbons/trails and dynamic
  lights in every pipeline, so a graph written this way maps onto them (bright-range colour to emissive intensity,
  glow to the post-process bloom, trails to their trail/ribbon renderers). Keeping haze and reflections out of the
  layers avoids features with no direct counterpart in mobile pipelines. The look will still differ per engine, as it
  already differs between Godot's own renderers.

## Limits of this test

- No GPU: every frame time is software rendering. No hardware WebGL measurement, no GPU class for the stream.
- The look scene is hand-built in code to show what the renderer can do; it is not a layer graph and is not tuned
  like a finished effect.
- The lights-with-shadows brightness change in Compatibility, CPU particle collision (not available) and SDF/heightfield
  particle collision (not tested) are open points for part 2.
- Spec checks: every question has a measured number or a picture, except the GPU-dependent ones above, which are
  marked as not measured or as an assumption. The scenes run from one command (`engine/tools/realistic_test.sh`).
