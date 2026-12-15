---
title: Poison cloud (realistic)
kind: poison_cloud
style: realistic
role: area
move: cast
palette: toxic
peak: 8
words: poison toxic gas cloud acid plague venom miasma
---
# Poison cloud (realistic)

**What.** A poison cloud that lingers on the target's ground.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.95 s of 2.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 4 sparks, 3 sprite, 3 smoke, 1 embers, 1 light, 1 ground_mark. 300 GPU particles. Library textures: lib_glow_soft, lib_lit_poison_gas, lib_lit_smoke_puff, lib_pt_bubble, lib_shape_droplet, lib_shape_splat, lib_shape_wisp.

**Why it works.** A cloud is mostly transparent: baked gas at 60 % and 65 % in the middle of the toxic ramp (0.3 to 0.7), a dark disc under it and a soft ground glow. Bubbles and drifting motes keep it alive for 2.6 s.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_poison_gas`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (poison pool) that take the lights, cool and are eaten away at the end. Looping lit poison gas on a ring, over a glowing poison pool that bubbles and is eaten away at the end.

**Shapes that read.** Toxic droplets spit up out of the cloud and splats land on the ground.
