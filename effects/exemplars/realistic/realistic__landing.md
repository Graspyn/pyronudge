---
title: Heavy landing (realistic)
kind: landing
style: realistic
role: hit
move: knockdown
palette: gold
peak: 9
words: landing land jump fall footstep step impact dust ground
---
# Heavy landing (realistic)

**What.** Footstep dust, then a heavy landing: a dust ring rolls out, the floor cracks and debris bounces.

**Move.** No performer; the target plays `knockdown` (contact at the start, the body lands 0.5 s later). Impact at 0.3 s of 1.9 s; layers are timed in seconds from the start.

**Layer budget.** 13 layers: 4 smoke, 2 debris, 2 spark_field, 1 sprite, 1 ground_mark, 1 distort, 1 impact_frame, 1 shake. 420 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_dust_ring.

**Why it works.** Simulated dust at the feet on the steps; on the landing a dust-ring flipbook, lit dust puffs from a ring, a crack ground mark, debris with short dusty ribbons, a spray of grit, a `distort` ring and a soft flash frame. A burst frame was tried and read as a white blob on the dark set.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (molten) that take the lights, cool and are eaten away at the end; the debris is faceted lit rock chunks with dust where they land. A second ring of rock chunks with dust where they land, and hot streaks that bounce on the floor.
