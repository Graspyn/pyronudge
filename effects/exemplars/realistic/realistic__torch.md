---
title: Torch (realistic)
kind: torch
style: realistic
role: area
move: 
palette: fire
peak: 7
words: torch brazier sconce flame fire light ambient loop
---
# Torch (realistic)

**What.** A torch burning in a loop: a handle and head, looping lit flames, embers, heat shimmer, smoke and a flickering light.

**Move.** No characters: an effect of the place, made to loop. Impact at 0 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 8 layers: 2 mesh, 2 smoke, 1 flare, 1 light, 1 embers, 1 distort. Library textures: lib_lit_fire_loop, lib_lit_smoke_puff.

**Why it works.** The fire is a `smoke` layer on the simulated fire flipbook (puffs born for the whole loop, hot then cooling, additive at `intensity` 0.9 so the core stays orange); a steady flare, embers with flicker, a heat `distort` above the flame and a light with `flicker` that makes the floor breathe. The smoke is a thin trail of small lit puffs, not the campfire's column.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_fire_loop`, `lib_lit_smoke_column`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. The fire puffs became four looping lit fire flipbooks standing on the torch head, and the smoke is the looping lit smoke column.

**Loop.** Everything emits for the whole 2.4 s; play it on loop.
