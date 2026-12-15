---
title: Death dissolve (realistic)
kind: death_dissolve
style: realistic
role: hit
move: knockdown
palette: shadow
peak: 7
words: death dies dying dissolve disintegrate vanish ash soul
---
# Death dissolve (realistic)

**What.** A fallen body burns away into glowing ash that drifts up, with a rising soul wisp and a scorch.

**Move.** No performer; the target plays `knockdown` (contact at the start, the body lands 0.5 s later). Impact at 0.3 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 10 layers: 2 sprite, 2 smoke, 2 ground_mark, 1 spark_field, 1 sparks, 1 light, 1 distort. 2,400 GPU particles. Library textures: lib_lit_ichor_burst, lib_lit_magic_swirl, lib_pt_impact_flash, lib_shape_ash, lib_wisp.

**Why it works.** 2,400 white-cored GPU motes from a box around the lying body, cooling from bright to dark as they rise with turbulence, grey ash shapes, simulated wisps, an additive wisp rising 2 m, a scorch and a soft light: the body seems to come apart from inside. No flash: a death should not read as a hit.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_ichor_burst`, `lib_lit_magic_swirl`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (blood pool, burn) that take the lights, cool and are eaten away at the end. A burst of dark ichor at the chest and a glossy blood pool spreading under the body.
