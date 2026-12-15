---
title: Fire projectile (realistic)
kind: projectile
style: realistic
role: shot
move: shoot
palette: fire
peak: 11
words: projectile fireball bolt shot missile throw impact
---
# Fire projectile (realistic)

**What.** A fire bolt thrown from the hand that bursts on the target.

**Move.** The default humanoid's `shoot` (release 0.45 s into the move), the target plays `hit_light`. Impact at 0.45 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 3 smoke, 3 sparks, 2 flare, 2 light, 1 projectile, 1 spark_field, 1 ground_mark, 1 hitflash, 1 shake, 1 debris. 1,500 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_explosion, lib_lit_fire_burst, lib_pt_energy_trail, lib_pt_flame_tongue, lib_shape_ash, lib_shape_debris, lib_shape_ember, lib_spark_dot.

**Why it works.** The bolt is small and hot with a flame puff trail, so the eye follows it; the burst is a baked soft fireball that cools to smoke, sparks and embers outlive it, and a scorch stays. The projectile layer's own start sets when the caster lets go (launch time), so it starts at impact minus flight time.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_explosion`, `lib_lit_fire_burst`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (burn) that take the lights, cool and are eaten away at the end; the debris is faceted lit rock chunks with dust where they land. A glowing fire burst at the hit, a burn mark, hot rock chunks with dust on landing and a key light that lights the smoke from the hit.

**Shapes that read.** Debris chunks are thrown back off the impact; embers and ash are sized to read.
