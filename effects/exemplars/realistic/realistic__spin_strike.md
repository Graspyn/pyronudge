---
title: Spin lightning strike (realistic)
kind: spin_strike
style: realistic
role: strike
move: strike_spin
palette: lightning
peak: 20
words: spin spinning whirlwind strike sweep lightning blade
---
# Spin lightning strike (realistic)

**What.** A full spin with the blade that ends in a strike, charged with lightning, staged on the dark set.

**Move.** The default humanoid's `strike_spin` (contact 0.29 s into the move), the target plays `hit_heavy`. Impact at 0.6 s of 3 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 36 layers: 5 spark_field, 5 lightning2, 4 trail, 4 sparks, 3 sprite, 3 light, 3 smoke, 2 flare, 2 distort, 2 impact_frame, 1 ground_mark, 1 embers, 1 grade. Library textures: lib_lit_dust_burst, lib_lit_dust_ring, lib_lit_plasma, lib_ring_shock, lib_shape_arc, lib_shape_ember, lib_shape_flare, lib_shape_spark.

**Why it works.** Built on the spin-strike AAA sample. The swirl band is three trails: a soft blue sheet, 22 jittered strands that carry the saturated blue edge, and a thin white core, so the centre stays hot while the edges take the colour. Tail alpha keeps the band readable all the way round. The dark set (near-black floor, cool rim light, vignette) lets the light do the work. On contact a radial burst frame, a short chroma kick and one flare land together, then the camera pulls back while the band fades.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_plasma`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (molten) that take the lights, cool and are eaten away at the end. Lit dust round the target and a plasma flash where the blade connects.
