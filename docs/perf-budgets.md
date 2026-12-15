# Perf meter and budgets (spec 92d)

Every effect is measured the same way and checked against the budget of its style before the AI may call it done.

## What is measured

`engine/tools/measure_perf.gd` plays a graph on the preview stage at 1280 x 720 in the Compatibility renderer, stepped
at 30 frames per second, and records per frame and per layer:

| number | how |
|---|---|
| particles | pieces alive: CPU-posed (sparks without `gpu`, debris, crystals, embers' CPU fallback) and GPU (sparks with `gpu`, spark fields, embers) |
| draw calls | the frame's draw calls with the effect minus the bare stage |
| overdraw | screens of pixels the effect covers in its worst frame (MultiMesh pieces by their projected size, GPU particles analytically, cards and meshes by their projected bounds) |
| fill | overdraw times each layer's shader cost (1 = the plain sprite shader; smoke, distortion and shader code cost more) |
| post | full-screen passes (grade, stylize): the style pack's own look, kept out of overdraw and fill |
| script ms | each layer's update time, mean per frame (depends on the machine: only ever a warning) |
| lights | light layers drawing at once |

`engine/tools/measure_web.cjs` plays graphs in the exported web player (headless Chromium, 1280 x 720) and reports
frame time (median, p95, worst), the engine's own process and render times and draw calls, against the bare stage. On
the server it runs with software WebGL, so compare effects with each other, not with a phone.

## Budgets

The budget of a medium effect per family; hero effects get 1.6 times, light ones 0.75, ticks 0.5
(`app/api/src/agent/perf.ts`, `PERF_BUDGETS`):

| family | style packs | particles | CPU pieces | draw calls | overdraw | fill | script ms | lights | post |
|---|---|---|---|---|---|---|---|---|---|
| stylized | stylized-mobile, painterly, pixel, scifi_hologram | 2500 | 120 | 14 | 2.5 | 3.5 | 1.5 | 1 | 2 |
| anime | anime | 4000 | 250 | 24 | 3.5 | 6.0 | 2.5 | 2 | 2 |
| semi_real | realistic, dark_fantasy | 6000 | 160 | 36 | 3.0 | 5.0 | 1.8 | 2 | 2 |

Stylized mobile is strict where a phone hurts (CPU pieces, draw calls, overdraw); GPU particles are cheap everywhere.
Semi-real is low per effect because many play at once: dense GPU particles are fine, CPU pieces and fill are not.

A check is `ok` within its budget, `warn` up to 10 % over (and script ms whenever it is over), `over` beyond. The report
names what is over and gives advice per costly layer: move dense sparks to the GPU (`gpu: "on"`), shrink or shorten
large cards, fewer copies of spawned layers, merge layers that do the same job.

Calibration on the 78 exemplars of every style pack (`effects/exemplars`): of the 42 in the stylized family, 34 are
`ok` or `warn`; over are the stylized dash (13 draw calls for a light effect), two painterly ones (18 and 20 draw
calls) and five scifi hologram ones (draw calls, fill, two lights). All 6 anime ones are `ok` or `warn`. Of the 30
semi-real ones 27 are `ok` or `warn` (with the realistic ones rebuilt on the semi-real look, spec 92b); over are the
dark fantasy heavy slam and the realistic lightning strike (44 to 49 draw calls, about 26 of them the hit flash, an
overlay pass on every part of the struck figure) and the hero spin strike (9 screens of overdraw, mostly two long
lightning bolts, which are measured by their bounds). The script time is over on many: the trail layer samples the character many times
a frame, which is why script time only warns.

Spec 92a (docs/anime-look.md) rebuilt the anime exemplars: the first six are now `anime_manga` (still the anime
family), and all 12 new anime ones are `ok` (6 to 18 draw calls, at most 1.8 screens of overdraw and 2.5 of fill). They
leave out `hitflash`: it redraws every part of the target, about 26 draw calls on its own.

## Where it is used

- `measure_perf` (MCP and the effect agent): the report, the advice and the costliest layers; `web: true` adds the web
  player's frame time.
- `finish` and `finish_effect`: a changed graph over its budget is held back once with the report; the next call (or
  `force`) saves, and the note says what is over and why.

## GPU particles

`sparks` has `gpu`: `off` (default, every existing effect), `on`, or `auto` (on from 48 pieces). The GPU path takes the
same pieces from the same random numbers and steps them with the same fixed 1/120 s steps in a particles shader
(`fx_sparks_gpu.gdshader`), so the look matches and other layers never change. Ribbons and pieces that follow an anchor
continuously stay on the CPU. `spark_field` and `embers` always run on the GPU where the renderer supports it; without
it (`FX_GPU_PARTICLES=0`, or a renderer without GPU particles) they fall back to a CPU MultiMesh with at most 400 pieces.

A spark field of 600 pieces with 300 embers at three moments: GPU particles (top) and the CPU fallback
(`FX_GPU_PARTICLES=0`, bottom).

## All of it in one effect

A stylized slam with everything of 92d added to it, from the three-quarter view (top) and the side (bottom): a
`lib_code_glyph_ring` shader layer on the ground, six crystal clusters from a `make_mesh` recipe (lathes, flat
shaded) under the material stack, debris thrown as the pieces of a fractured rock mesh, 600 sparks with `gpu: on`, and
a toon `fire_body` sheet from `make_sim_flipbook` played smooth with its motion sheet (`motion: 1`).
