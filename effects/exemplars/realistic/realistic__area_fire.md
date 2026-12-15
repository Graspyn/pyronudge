---
title: Fire area burst (realistic)
kind: area_fire
style: realistic
role: area
move: cast
palette: fire
peak: 11
words: fire area burst explosion blast nova aoe flames
---
# Fire area burst (realistic)

**What.** A fire burst under the target: one big fireball, a ring of flames, smoke.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 2.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 6 smoke, 2 sprite, 2 sparks, 1 ground_mark, 1 spark_field, 1 flare, 1 light, 1 shake, 1 debris. 2,500 GPU particles. Library textures: lib_lit_dust_burst, lib_lit_explosion, lib_lit_fire_burst, lib_lit_fire_loop, lib_lit_smoke_column, lib_lit_smoke_puff, lib_ring_shock, lib_shape_ash, lib_shape_ember.

**Why it works.** One central baked fireball (2.0 to 2.8 m) and five smaller ones on a ring, capped at ramp 0.85 so the core is orange, not white. Smoke from the dark end starts at 0.45 s, when the fire is past its peak. The shadow-casting light makes the ground and the target glow.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_explosion`, `lib_lit_fire_burst`, `lib_lit_fire_loop`, `lib_lit_smoke_column`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (burn) that take the lights, cool and are eaten away at the end; the debris is faceted lit rock chunks with dust where they land. A ring of looping lit flames that stays after the burst, a lit smoke column rising out of it and hot rock chunks thrown out that cool from orange to stone and puff dust where they land.

**Shapes that read.** Embers and burnt ash are sized to read (0.34 and 0.3) and rise off the fire; the ash is lifted up the ramp so it shows against the dark.
