---
title: Fire weapon enchant (realistic)
kind: weapon_enchant
style: realistic
role: strike
move: strike_light
palette: fire
peak: 10
words: enchant imbue infuse weapon blade sword fire flaming
---
# Fire weapon enchant (realistic)

**What.** Fire runs along the blade with embers and a flickering light, then the burning swing hits.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 1 s of 1.9 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 3 smoke, 2 sprite, 2 light, 1 flare, 1 mesh, 1 sparks, 1 trail, 1 distort, 1 spark_field, 1 impact_frame, 1 shake. 1,400 GPU particles. Library textures: lib_glow_soft, lib_lit_explosion, lib_lit_fire_loop, lib_lit_smoke_puff, lib_noise_streaks, lib_pt_impact_flash, lib_shape_ember, lib_trail_wispy.

**Why it works.** The additive flame sheath on the blade (a mesh tube grip to tip), ember shapes rising from the tip and a flickering light that follows it carry the enchant; the swing leaves a wispy trail, the hit is a painted flash, a simulated explosion, a `distort` ring, streaks, lit smoke and a gentle flash frame (`strength` 0.18; 0.35 washed the whole frame gold).

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_explosion`, `lib_lit_fire_loop`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. Small looping lit flames following the weapon's tip.
