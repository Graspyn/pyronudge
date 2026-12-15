---
title: Ice area burst (stylized)
kind: area_ice
style: stylized
role: area
move: cast
palette: frost
peak: 11
words: ice frost freeze area burst nova crystals aoe
---
# Ice area burst (stylized)

**What.** A frost patch under the target, a crown of toon ice crystals bursting up with an elastic pop, shards and ice chunks flying and a cold mist rolling out.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 2 sprite, 2 spark_field, 2 debris, 1 ground_mark, 1 crystals, 1 sparks, 1 smoke, 1 impact_frame, 1 shake, 1 light, 1 distort. Library textures: lib_sim_smoke_puff_toon.

**Why it works.** The crystals are the idea: they burst up in a stagger with an elastic pop and shatter late, on a frost pool. Cold streaks are pulled into the hand before the cast; at the hit a ring of icy streaks, a ground shock, a bending shock wave, white toon mist, shards and toon ice chunks fly out, lit by a cold light.
