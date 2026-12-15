---
title: Ice area burst (realistic)
kind: area_ice
style: realistic
role: area
move: cast
palette: frost
peak: 10
words: ice frost freeze area burst nova crystals aoe
---
# Ice area burst (realistic)

**What.** A burst of ice under the target: crystals grow out of the ground and shatter.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 2.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 14 layers: 3 smoke, 2 sprite, 2 sparks, 1 ground_mark, 1 crystals, 1 embers, 1 flare, 1 light, 1 shake, 1 debris. 500 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_ice_mist, lib_lit_smoke_puff, lib_ring_shock, lib_shape_crystal, lib_shape_ice.

**Why it works.** Ice reads by shape: ten crystals grow in 0.1 s and shatter at 75 %, shards tumble out, a frost decal stays. Mist is a soft baked smoke at 30 % in the light end of the frost ramp; a heavier mist hides the crystals.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_ice_mist`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (frost pool) that take the lights, cool and are eaten away at the end; the debris is faceted lit ice chunks with dust where they land. Ice chunks shatter out and puff frost where they land; a lit mist rolls outward low over the floor, taken from the middle of the frost ramp so it stays grey-blue instead of white.

**Shapes that read.** The ice chunks and crystal shards burst out at 0.5 and 0.55, large enough to read as shards.
