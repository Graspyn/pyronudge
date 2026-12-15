---
title: Shield block (stylized)
kind: shield_block
style: stylized
role: buff
move: block
palette: team_blue
peak: 11
words: shield block parry barrier ward guard deflect
---
# Shield block (stylized)

**What.** A shield that flares where a blow lands on it.

**Move.** The default humanoid's `block` (contact 0.19 s into the move), the target plays `strike_light`. Impact at 0.35 s of 1.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 6 sprite, 2 shape, 1 spark_field, 1 impact_frame, 1 sparks, 1 shake, 1 light, 1 distort. Library textures: lib_ring_shock, lib_shape_flare_toon.

**Why it works.** A hex dome and a band hold the hit: a ring and a ground shock under the guard, then at contact a flash, a thin shock ring, a spray of streaks, a toon flare, a camera-facing bend and a short light.
