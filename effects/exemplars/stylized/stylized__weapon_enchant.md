---
title: Fire weapon enchant (stylized)
kind: weapon_enchant
style: stylized
role: strike
move: strike_light
palette: fire
peak: 9
words: enchant imbue infuse weapon blade sword fire flaming
---
# Fire weapon enchant (stylized)

**What.** A weapon set on fire: flames lick along the whole blade, it swings, and the fire bursts on the target.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 1 s of 1.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 6 sprite, 1 mesh, 1 sparks, 1 trail, 1 spark_field, 1 smoke, 1 impact_frame, 1 shake, 1 light. Library textures: lib_cel_fire_pop, lib_noise_streaks, lib_cel_fire_loop, lib_cel_fire_burst, lib_sim_smoke_puff_toon.

**Why it works.** The flames are on the blade, not only at its tip: flame tongues born anywhere from the grip to the tip in the weapon's own frame, a fire sheath and a glow on the tip; at contact a cel fire burst, a spray of hot streaks, dark toon smoke and a warm light.
