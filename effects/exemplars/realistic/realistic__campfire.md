---
title: Campfire (realistic)
kind: campfire
style: realistic
role: area
move: 
palette: fire
peak: 9
words: campfire bonfire camp fire fireplace hearth flame loop
---
# Campfire (realistic)

**What.** A campfire in a loop: logs, looping lit flames, embers, smoke and heat over a glowing scorch.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 9 layers: 3 mesh, 2 smoke, 1 ground_mark, 1 light, 1 embers, 1 distort. 500 GPU particles. Library textures: lib_lit_fire_loop, lib_lit_smoke_column.

**Why it works.** A scorch ground mark that keeps its glow, three log meshes, a `smoke` layer of simulated fire puffs, 500 embers, lit smoke, a heat `distort` and a flickering light that carries the whole scene on the dark set.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_fire_loop`, `lib_lit_smoke_column`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (burn) that take the lights, cool and are eaten away at the end. The many small fire puffs became four looping lit fire flipbooks that stand on the logs, and the smoke is the looping lit smoke column.

**Loop.** Everything emits for the whole 2.4 s; play it on loop.
