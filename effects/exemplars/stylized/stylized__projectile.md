---
title: Fire projectile (stylized)
kind: projectile
style: stylized
role: shot
move: shoot
palette: fire
peak: 13
words: projectile fireball bolt shot missile throw impact
---
# Fire projectile (stylized)

**What.** A fire bolt thrown from the hand that bursts on the target.

**Move.** The default humanoid's `shoot` (release 0.45 s into the move), the target plays `hit_light`. Impact at 0.5 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 6 sprite, 1 projectile, 1 smoke, 1 spark_field, 1 ground_mark, 1 impact_frame, 1 debris, 1 shake, 1 light. Library textures: lib_ring_shock, lib_sim_explosion_toon, lib_sim_smoke_puff_toon.

**Why it works.** A puffy fireball with a trail that bursts into a toon explosion flipbook at the hit: a flash, a thin shock ring, a spray of streaks, dark toon smoke rolling up, a burn mark that chars, toon rocks and a short warm light.
