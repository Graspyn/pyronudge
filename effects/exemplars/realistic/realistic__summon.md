---
title: Summoning circle (realistic)
kind: summon
style: realistic
role: cast
move: cast
palette: holy
peak: 14
words: summon conjure call circle pillar minion holy
---
# Summoning circle (realistic)

**What.** A summoning: a glowing rune circle grows on the ground, then a column of light bursts up out of it.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.95 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 16 layers: 4 sprite, 2 spark_field, 2 light, 2 smoke, 1 beam, 1 flare, 1 distort, 1 ground_mark, 1 impact_frame, 1 shake. 2,700 GPU particles. Library textures: lib_fb_fire_column, lib_glow_soft, lib_lit_smoke_puff, lib_pt_magic_circle, lib_rune_ring.

**Why it works.** The circle (additive rune ring and painted magic circle) and rising streaks build for 0.7 s; at 0.95 s a vertical `beam` shoots up (core, glow, rings), an additive fire-column flipbook, a 1.8 m flare, a `distort` ring, lit smoke rolling out from a ring, motes rising from the circle, 2,000 streaks thrown up, a rune ground mark and a strong light that shows the caster.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_smoke_puff`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. A ring of lit smoke puffs rolling out as the summon arrives.
