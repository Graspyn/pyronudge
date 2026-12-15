---
title: Portal (realistic)
kind: portal
style: realistic
role: buff
move: cast
palette: arcane
peak: 11
words: portal gate gateway teleport warp rift arcane
---
# Portal (realistic)

**What.** A portal opens with a flare and a shock, holds as a swirling, crackling gate and closes.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.4 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 15 layers: 2 spark_field, 2 mesh, 2 flare, 2 distort, 2 smoke, 1 lightning2, 1 light, 1 ground_mark, 1 impact_frame, 1 shake. 2,400 GPU particles. Library textures: lib_lit_magic_swirl, lib_lit_smoke_puff, lib_noise_smoke, lib_noise_streaks, lib_ring_shock, lib_spiral.

**Why it works.** Two mesh discs (a dark spiral, a bright streaked rim band) grow with a pop, lightning crawls round the rim, glowing motes are pulled in by an `attract` and `vortex` field, a heat `distort` shimmers through the gate, lit smoke rolls out at the opening, cracks spread on the floor, and the light holds for the whole gate.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_magic_swirl`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (molten) that take the lights, cool and are eaten away at the end. A lit magic swirl turning in the portal.
