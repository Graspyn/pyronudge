# Finishing passes (spec 93c)

What good games do around an effect so that it feels finished: the hit freezes for a few frames, the camera kicks, the
struck character reacts and is lit by the hit, smoke curls and dissolves instead of fading, and the picture gets the
look's tone curve and bloom. These are now one switch on a graph, tuned per look:

```json
"finish": true                         every pass, with the look's settings
"finish": {"punch": false}             every pass but that one
"finish": {"light": {"rim": 4.0}}      a pass with one setting changed
"finish": {"look": "anime"}            another look's settings (else the look of the style pack)
```

A graph without `finish` plays exactly as before. The passes are written into the graph the player plays
(`Stage.resolve_graph`, `engine/fx/fx_finish.gd`) as ordinary layers, layer settings and stage motions that an author
could have written by hand, so every capture, export and the web player see the same thing. A pass adds only what the
graph does not do itself: a graph with its own hit-stop gets no second one, a layer with its own turbulence keeps it.

The looks follow the bar's families (`app/api/src/agent/perf.ts perfStyleOf`): **anime** (anime packs), **semi-real**
(realistic, dark_fantasy) and **stylized** (everything else, scifi_hologram included). Each look's settings are in
`Finish.LOOKS` and in `effects/schema/layers.json` (`finish`); the app validates `finish` (`app/shared/src/fxgraph.ts`
`finishProblems`), the agent's edit tool sets it, and the playbook tells the agent when to use it.

## The passes

| Pass | anime | semi-real | stylized | How |
|---|---|---|---|---|
| hitstop | 3 frames of freeze at the impact | off | off | `impact_frame` style none, `hitstop` in seconds on screen |
| punch | zoom kick 7 % in 0.04 s, out over 0.35 s | short hard shake (0.05, 0.22 s) | off | shake layer `zoom` (new), `amplitude` |
| react | | light flash on the ground | the target squashes 24 % and springs back | light on `target:ground`; stage motion `squash` (new) |
| light | rim and fill on the target (characters only) | rim and fill on the target (they reach the floor) | fill and rim on the target (characters only) | light layers on `target:chest` with `follow` (new); a buff or cast lights its performer |
| motion | curl flow on smoke, puffs, embers, spark fields; debris bounces | same, stronger | same, softer; toon debris squashes where it lands | smoke and puff `curl` (new), sparks `turbulence`, debris `bounce`, `land_squash` |
| dissolve | smoke and puffs are eaten away at the end | same | smoke only (toon puffs keep their shrink) | smoke `dissolve` (new), puff `dissolve`, sprite erosion on smoke-like sprites |
| grade | off (see below) | filmic tone curve, bloom, saturation 1.1, contrast 1.05 | off (see below) | `fx_look.gd finish_grade` |

The light and react passes add only as many lights as fit the look's light budget next to the effect's own lights
that shine at the impact (1 for stylized, 2 for anime and semi-real, scaled by the effect's class), in the look's
order: the semi-real hit lights the ground first, the anime hit is outlined by its rim first, the toon hit lights the
target's front first. An effect that already uses its budget keeps its own lights and gets none added.

Semi-real fire that burns (spec 96c: a smoke layer with `fire`, or a `flame` material) gets no ground flash, and its
fill and rim light only the characters: from the iso camera the cream flash and floor light washed fire pools,
fissures and fire columns to cream. A graph that sets `react.ground_flash` or `light.floor` in its own `finish` keeps
its value (`Finish.burns`).

## Before and after

Six exemplars, two per look, each from the look's main camera and one more view, at the same times on screen (so a
freeze shows): `FX_SHOT_CLOCK=screen` (new in `tools/stage_shots.gd`) plays the clock as the player does, holds
included, where the other shots seek effect time. Each has a motion clip (before left, after right, 30 fps).

motion. The zoom punch at the hit, the hit's cyan-white light on the
target's body; the leaves curl.

motion

Frame by frame around the impact: the exemplar's own hit-stop (1.5 frames now, see below) and the zoom kick on top.

motion. The ground flash under the target, the grade (warmer, more
saturated, no clipping), the smoke breaking into wisps at its end instead of fading as a block.

motion. The smoke dissolve and curl; the sparks drift. This one already
uses its two lights at the impact, so it gets no finishing light.

motion. The honest one: from the game camera the big toon impact hides the
squash and the fill, and the stills barely differ. The difference is in motion (the target pops, the puffs drift
apart) and in the reaction-only clip below.

motion

The target's reaction is hard to see behind a big toon impact in a still, so here it is alone: the same two hits with
their effect layers taken out, only the stage, its moves and the finishing passes.

motion. Squash at the hit (+0.02 s), stretch past its size (+0.12 s),
settled by +0.45 s; the hit's warm fill on the target's front.

motion. With no layers this graph has no hit-stop of its own, so it gets
the anime freeze: from the hit on, the after row is 3 frames (0.1 s) behind the before row. The zoom kick, and the
hit's light on the target's body.

## What was measured, and what did not help

- **Hit-stop was 20 times too long live.** The impact frame's `hitstop` counted effect time at `hitstop_speed`, so a
  0.05 s hold at the default speed 0.05 kept the clock at 5 % for up to a second on screen instead of the 1 to 3
  frames the bar asks for:
  measured live, 0.7 s on `anime__light_hit`, 1.07 s on `realistic__dash`, 1.67 s on `stylized__heavy_slam`. `hitstop`
  is now seconds on screen (0.1 = 3 frames at 30 fps) and the instance holds its clock by it (`fx_instance.gd`
  `_advance`, `screen_time`). Held frames are unchanged (they seek effect time), so the regression shots stay
  identical, but every exemplar with a hit-stop now plays it at its intended length.
- **The anime and stylized grade did not help.** A saturation lift made the green stage louder, not the effect;
  threshold and bloom changes moved nothing measurable on the toon stages (saturation of the effect within 0.01, the
  background went from G 0.78 to 0.82). Their grade is off (`on: 0`); the pass is there to turn on per graph.
- **The semi-real grade helps.** Mean saturation over three beats of `realistic__heavy_slam` (iso view): none 0.618,
  0.586, 0.456; filmic and saturation 1.1, contrast 1.05: 0.683, 0.655, 0.530, with no extra clipping. ACES gave
  0.607, 0.669, 0.547 but clipped 0.13 % and washed 0.58 % of the frame; AgX sat between. Filmic is kept.
- **The first lights washed the characters pale**, and lit the performer a metre away as much as the target. They are
  now close to the target and short-ranged, the fill sits on the camera's side, and the toon looks sample a more
  saturated colour (ramp 0.4) at lower energy.
- **Anchored lights ignored their anchor.** A light layer's node is placed at its anchor and then its update set the
  position to `offset` again, so every light anchored to a character sat at `offset` from the effect's origin (the
  target's feet): `target:chest` lights lit the shins, a `weapon_tip` or `hand_r` light lit the target instead of the
  performer. The finishing lights set `follow: true` (new), which puts them at the anchor. 35 existing effects
  (realistic, dark fantasy and sci-fi hologram exemplars and some realistic samples) have anchored lights and still
  play as before; turning `follow` on for them changes how they look, so it is left for a separate decision.
- **A waver on fast sparks did not show** at speed and cost CPU time; fast streaks are left alone. Embers get the curl
  flow only while the effect poses at most half its look's CPU piece budget on the CPU.
- **Squash on the target is hard to see behind a big impact** from the game camera; it reads clearly in motion and in
  the reaction-only clips.
- **A light that follows its anchor every frame costs about 0.3 ms** (the stage is posed again for each such layer).
  The finishing lights are placed at the target's chest at their start instead; over their 0.4 s life the target
  moves a few centimetres.

## Perf

All 60 exemplars of the three looks measured with `measure_perf` without and with `"finish": true`: 40 stay ok, 15
stay warn, 2 stay over (the realistic `lightning_strike` and `spin_strike`, for numbers finishing does not touch), and
3 go from ok to warn on CPU time only (`realistic__portal`, `stylized__beam`, `stylized__torch`, by 0.05 to 0.3 ms;
CPU time is the meter's noisy, machine-dependent number and only ever warns). Every exemplar keeps its lights within
its budget. Particles and draw calls do not change; overdraw grows by up to 0.07.

| exemplar | verdict | lights | particles | draw calls | overdraw | CPU ms |
|---|---|---|---|---|---|---|
| `anime__spin_strike` | ok → ok | 0 → 2 / 2 | 23 → 23 | 6 → 6 / 24 | 1.05 → 1.12 / 3.5 | 1.17 → 1.25 / 2.5 |
| `anime__light_hit` | ok → ok | 0 → 2 / 2 | 13 → 13 | 6 → 6 / 18 | 0.57 → 0.62 / 2.6 | 1.26 → 1.45 / 1.9 |
| `realistic__heavy_slam` | warn → warn | 1 → 2 / 2 | 748 → 748 | 39 → 39 / 36 | 1.48 → 1.49 / 3 | 2.8 → 3.15 / 1.8 |
| `realistic__projectile` | warn → warn | 2 → 2 / 2 | 1566 → 1566 | 37 → 37 / 36 | 0.92 → 0.93 / 3 | 0.81 → 1.09 / 1.8 |
| `stylized__heavy_slam` | warn → warn | 0 → 1 / 1 | 27 → 27 | 13 → 13 / 14 | 1.53 → 1.53 / 2.5 | 3.66 → 4.92 / 1.5 |
| `stylized__light_hit` | warn → warn | 0 → 1 / 1 | 25 → 25 | 12 → 12 / 11 | 1.03 → 1.02 / 1.9 | 5.78 → 6.11 / 1.1 |

(value before → after / budget.) The warn rows warn before finishing too (draw calls on the two realistic ones, CPU
time on the stylized ones, where a trail layer costs most of it). The `stylized__heavy_slam` CPU row was measured with
the finishing lights following the target every frame; placed at their start (as now) the light costs 0.02 ms instead
of 0.34 ms per frame. The curl flow roughly doubles a toon puff layer's cost (0.1 to 0.25 ms).

**Web frame time.** `tools/measure_web.cjs` on the web build of this branch, the six exemplars without and with
finishing. This container has no GPU: Chromium draws with SwiftShader (software WebGL) at 2 to 4 frames per second,
so the absolute numbers say nothing about a real device and the noise between runs is larger than any difference.
Median frame time with finishing was the same or lower for all six (for example `anime__light_hit` 433 → 433 ms,
`stylized__light_hit` 333 → 317 ms, two runs), draw calls the same. Measure on a GPU machine to get real numbers.

## Checks

- The 115 regression samples: 345 shots (0.1 s, impact, 0.6 s at 1280 x 720) byte-identical to `main`;
  `check_graph.gd` 115 effects, 0 differ; stored 118, 0 differ. The 60 exemplars without `finish` are identical to
  `main` too, except frames of 7 realistic exemplars that also differ between two runs of `main` itself (their
  particles are not deterministic between runs).
- `tools/test_finish.gd` (new): settings, every pass per look, the light budget on all 60 exemplars, lights at the
  anchor, the punch through a freeze, the squash motion, curl flow is the same picture every time, smoke dissolve,
  the grade on the environment and back, all 60 exemplars play to their end with `finish` on.
- `tools/test_realistic.gd`: the hit-stop test now checks time on screen.
- The other Godot suites, unit tests, typecheck, lint and e2e pass.
