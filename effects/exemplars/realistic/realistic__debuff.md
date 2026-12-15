---
title: Curse debuff (realistic)
kind: debuff
style: realistic
role: area
move: cast
palette: shadow
peak: 10
words: debuff curse hex weaken doom shadow drain
---
# Curse debuff (realistic)

**What.** A curse on the target: a lit magic swirl rises round the body, dark wisps spiral round the head, floor arcs crawl.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_light`. Impact at 0.6 s of 2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 11 layers: 2 smoke, 1 sprite, 1 flare, 1 spark_field, 1 sparks, 1 lightning2, 1 distort, 1 light, 1 impact_frame, 1 shake. Library textures: lib_glow_soft, lib_lit_magic_swirl, lib_shape_wisp.

**Why it works.** On the dark set the lit magic swirl is the silhouette; a vortex of white-cored streaks, wisp shapes orbiting the head with short ribbons, floor lightning and a `distort` ring at the moment it lands. The light stays for 1.3 s, so the target is lit by its own curse. The rune circle is the summon's alone.

**Semi-real look.** On the high isometric camera first: smoke, dust and fire play the lit simulated set (`lib_lit_magic_swirl`) with motion-vector blending, lit from six directions by the key light and the effect's lights, fire glowing from the sheet. A slow lit magic swirl rising round the target.
