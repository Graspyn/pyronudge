---
title: Heavy ground slam (stylized)
kind: heavy_slam
style: stylized
role: strike
move: strike_heavy
palette: gold
peak: 13
words: heavy slam ground smash hammer crater stomp
---
# Heavy ground slam (stylized)

**What.** An overhead slam that cracks the ground: a crater, a low ring of dust rolling out and chunky rocks thrown up and bouncing.

**Move.** The default humanoid's `strike_heavy` (contact 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 3 sprite, 2 spark_field, 1 trail, 1 ground_mark, 1 smoke, 1 debris, 1 impact_frame, 1 shake, 1 distort, 1 light. Library textures: lib_sim_smoke_puff_toon.

**Why it works.** The ground giving way: the weapon's trail with a few streaks off the head, then a crack mark whose cracks glow and cool, a ground shock and a bending shock wave, a ring of dust-coloured toon smoke rolling out low, a spray of streaks, toon rocks thrown out with bounce and a squash where they land, and a short light.
