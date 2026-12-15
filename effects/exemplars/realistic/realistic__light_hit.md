---
title: Light sword hit (realistic)
kind: light_hit
style: realistic
role: strike
move: strike_light
palette: gold
peak: 12
words: light hit sword slash quick melee strike
---
# Light sword hit (realistic)

**What.** A quick one-handed sword hit on the target's chest.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.35 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 15 layers: 3 spark_field, 2 smoke, 2 sparks, 2 impact_frame, 1 trail, 1 sprite, 1 flare, 1 distort, 1 light, 1 shake. 2,380 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_smoke_puff, lib_pt_impact_flash, lib_shape_ember, lib_shape_flare, lib_trail_wispy.

**Why it works.** A three-copy wispy trail on the blade with hot streak sparks shed along its path; on contact a painted impact flash (0.14 s), a short flare (intensity 3.0), a shock ring of distortion with a colour split, 1,800 white-cored streak sparks that fall and bounce, a lit smoke puff that starts hot, embers that drift, a one-frame flash in the gold and 0.07 s of hit-stop. The aftermath keeps reading for a second after a hit that is over in 0.15 s.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. A small lit dust puff and a spray of hot streaks off the chest.

**Shapes that read.** Bright flares at the contact point, and larger embers.
