---
title: Lightning from above (realistic)
kind: lightning_strike
style: realistic
role: area
move: cast
palette: lightning
peak: 12
words: lightning strike bolt from above sky thunder storm call
---
# Lightning from above (realistic)

**What.** A bolt from the sky onto the target, with ground arcs and a scorch.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 3 lightning2, 1 sprite, 1 flare, 1 ground_mark, 1 spark_field, 1 embers, 1 sparks, 1 light, 1 hitflash, 1 shake, 1 smoke. Library textures: lib_lit_plasma, lib_shape_arc.

**Why it works.** Two paths from the sky (the second 0.09 s later) plus floor arcs that grow out; the halo carries the glow, the flare stays small (1.6) so the bolt itself is the brightest thing. A flickering light at 30 Hz, the burn mark and the plasma at the point of the strike finish it; the shock ring and the dust stay with the spin strike.

**Semi-real look.** On the high isometric camera first: the plasma plays the lit simulated set (`lib_lit_plasma`) with motion-vector blending, lit from six directions by the key light and the effect's lights; the ground mark is a lit decal (burn) that takes the lights, cools and is eaten away at the end.