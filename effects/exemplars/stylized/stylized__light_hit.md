---
title: Light sword hit (stylized)
kind: light_hit
style: stylized
role: strike
move: strike_light
palette: gold
peak: 11
words: light hit sword slash quick melee strike
---
# Light sword hit (stylized)

**What.** A quick hit: the swing's trail, one impact star and sparks on the target.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.35 s of 0.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 3 sprite, 2 spark_field, 1 trail, 1 impact_frame, 1 sparks, 1 debris, 1 light. Library textures: lib_shape_flare_toon.

**Why it works.** A quick clean hit: a few streaks off the weapon's head, the paint trail, then at contact a flash, a thin shock ring, a spray of hot streaks, a toon flare and a short light on the target.
