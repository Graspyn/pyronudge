---
title: Thunder judgement (anime)
kind: lightning_strike
style: anime
role: area
move: cast
palette: anime_lightning
peak: 12
words: lightning strike, thunder, bolt from the sky, smite, judgement
---
# Thunder judgement (anime)

**Read.** A violet seal draws itself under the target, then a white-violet bolt drops into it and bursts into a cel electric burst on the ground, a ring of light skids out and violet smoke puffs roll off.

**Beats.** Before release: the seal draws in. Release: the bolt, the electric burst, the hit frame. After: the smoke rolls out, the seal erodes.

**Tune.** One of the three anime effects with a glyph circle (`lib_glyph_circle_b`). The burst is the cel flipbook `lib_cel_electric_burst`; the smoke is `lib_cel_smoke_puff`.

**Layer budget.** 15 layers: 2 lightning2, 2 sprite, 2 spark_field, 1 glyph, 1 slash, 1 sparks, 1 impact_frame, 1 shake, 1 ground_mark, 1 light, 1 distort, 1 grade. Library textures: lib_glyph_circle_b, lib_cel_electric_burst, lib_anime_spark, lib_cel_smoke_puff.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the lightning colour (palette `anime_lightning`), soft bloom on the cores only, no speed lines or ink. The finish adds streaks pulled into the hand, a burn mark whose cracks glow and fade, a ring of flickering streaks, a flickering light and a bending shock wave.
