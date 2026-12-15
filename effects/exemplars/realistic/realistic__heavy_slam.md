---
title: Heavy ground slam (realistic)
kind: heavy_slam
style: realistic
role: strike
move: strike_heavy
palette: gold
peak: 12
words: heavy slam ground smash hammer crater stomp
---
# Heavy ground slam (realistic)

**What.** A two-handed overhead blow that hits the ground in front of the target.

**Move.** The default humanoid's `strike_heavy` (contact 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.55 s of 2.1 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 3 sprite, 3 smoke, 2 sparks, 1 trail, 1 ground_mark, 1 debris, 1 spark_field, 1 flare, 1 light, 1 hitflash, 1 shake. 700 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_dust_ring, lib_lit_fire_burst, lib_ring_shock, lib_shape_debris, lib_shape_rock, lib_trail_wispy.

**Why it works.** The weight is in the ground: a darkened disc, a crack decal that cools from glow, a fast shock ring (0.32 s) and baked dust that rolls outward. Debris with gravity 15 and a 0.38 s shake carry the force. Dust ramp stays in the dark end (0 to 0.2) so it reads as dust, not fire.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_fire_burst`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (molten) that take the lights, cool and are eaten away at the end; the debris is faceted lit rock chunks with dust where they land. A wide lit dust burst at contact, a short glow of fire in the crater and dust where the chunks land.

**Shapes that read.** Rocks (0.42) and 18 debris chunks are thrown up at contact, lit up the ramp so they read as stone against the dark.
