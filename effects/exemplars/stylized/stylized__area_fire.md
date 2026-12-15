---
title: Fire area burst (stylized)
kind: area_fire
style: stylized
role: area
move: cast
palette: fire
peak: 12
words: fire area burst explosion blast nova aoe flames
---
# Fire area burst (stylized)

**What.** A field of fire bursts out of the target's ground: a ring of toon fire tongues pops up round a tall flame, hot puffs roll up out of it and cool into a dark smoke cloud.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 12 layers: 3 sprite, 1 ground_mark, 1 smoke, 1 spark_field, 1 debris, 1 impact_frame, 1 sparks, 1 shake, 1 light, 1 distort. Library textures: lib_cel_fire_pop, lib_cel_fire_burst, lib_cel_fire_loop, lib_sim_smoke_puff_toon, lib_shape_ember_toon.

**Why it works.** One idea, fire coming out of the ground: cel fire bursts pop up on a ring round a tall cel flame, over a burn mark whose cracks glow and char. A ring of hot streaks with white cores is thrown out at the hit, dark toon smoke rolls off the top, ember shapes and toon rocks fall back, and an orange light and a heat shimmer sit over it while it burns.
