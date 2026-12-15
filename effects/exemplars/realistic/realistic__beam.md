---
title: Arcane beam (realistic)
kind: beam
style: realistic
role: shot
move: cast
palette: arcane
peak: 11
words: beam laser ray channel stream arcane energy
---
# Arcane beam (realistic)

**What.** A crackling energy beam from the hand to the target, with a sharp hit, sparks and smoke where it lands.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.62 s of 1.8 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 17 layers: 3 spark_field, 2 sprite, 2 light, 2 smoke, 1 beam, 1 lightning2, 1 flare, 1 distort, 1 ground_mark, 1 impact_frame, 1 hitflash, 1 shake. 3,700 GPU particles. Library textures: lib_glow_soft, lib_lit_dust_burst, lib_lit_smoke_puff, lib_pt_impact_flash.

**Why it works.** Inward streaks and a glow gather in the hand; the `beam` layer (thin white core, wide glow, travelling rings, a source glow and a splash) reaches the chest in 0.06 s while two thin `lightning2` arcs crawl along it, so the beam is never a flat tube. The hit: painted flash, a `distort` ring, white-cored streaks along the beam's direction and a slower spray of hot dots, a scorch, lit smoke from 0.3 s and a light that holds while the beam does.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_dust_burst`, `lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet; the ground marks are lit decals (burn) that take the lights, cool and are eaten away at the end. A soft lit dust ring where the beam hits.
