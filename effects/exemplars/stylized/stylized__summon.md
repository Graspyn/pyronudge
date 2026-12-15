---
title: Summoned creature (stylized)
kind: summon
style: stylized
role: cast
move: cast
palette: arcane
peak: 14
words: summon conjure call circle pillar minion holy
---
# Summoned creature (stylized)

**What.** A summon: a portal tears open in the ground and a horned creature rises out of it, a dark silhouette with a bright rim and glowing eyes.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.95 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 18 layers: 6 sprite, 2 spark_field, 1 glyph, 1 sweep, 1 mesh, 1 smoke, 1 debris, 1 embers, 1 light, 1 distort, 1 impact_frame, 1 shake. Library textures: lib_glyph_circle_b, lib_glyph_circle_c, lib_spiral, lib_noise_streaks, lib_creature_silhouette, lib_sim_smoke_puff_toon.

**Why it works.** A rune circle draws in on the ground, a deep spiral rift opens in it with a hot counter-spinning core, and streaks are pulled into it along spirals. At the break a column of light punches up, energy ribbons wind up out of the rift, a ground shock and a bending wave roll out, hot streaks and arcane crystals fly, and the creature (`lib_creature_silhouette`) rises through it with a squash under a violet light, wrapped in dark arcane toon smoke, with embers drifting up while it holds; then it erodes away.
