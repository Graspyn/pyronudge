---
title: Curse debuff (stylized)
kind: debuff
style: stylized
role: area
move: cast
palette: shadow
peak: 10
words: debuff curse hex weaken slow doom shadow
---
# Curse debuff (stylized)

**What.** A curse hanging over the target: a dark toon cloud over the head that drips, a slow spiral and wisps sinking round the body.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.6 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 3 sprite, 2 sparks, 1 smoke, 1 impact_frame, 1 shake, 1 spark_field, 1 light. Library textures: lib_sim_smoke_puff_toon, lib_spiral, lib_shape_droplet_toon, lib_shape_wisp_toon.

**Why it works.** Something hangs over the target: a dark toon cloud above the head with a spiral turning in it, toon drops and wisps falling from it, and streaks of shadow drawn down out of the air into the body, under a dim light.
