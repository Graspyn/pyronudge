---
title: Verdant blessing (anime)
kind: heal_aura
style: anime
role: buff
move: idle
palette: anime_nature
peak: 9
words: heal, healing, regen, nature, blessing, aura, restore
---
# Verdant blessing (anime)

**Read.** A leaf seal blooms under the fighter, two thin ribbons of green light spiral up round the body, cel swirls of leaves rise with them and petals drift down, with a few sparkles.

**Beats.** At once: the seal draws in and the ribbons start to climb. After: the leaf swirls rise and turn, petals drift, the seal erodes.

**Tune.** One of the three anime effects with a glyph circle (`lib_glyph_circle_c`). The ribbons are `slash` layers with `curl`; the leaves are the cel flipbook `lib_cel_leaf_swirl`.

**Layer budget.** 11 layers: 2 slash, 2 sprite, 1 glyph, 1 sparks, 1 glint, 1 sweep, 1 spark_field, 1 light, 1 grade. Library textures: lib_glyph_circle_c, lib_glyph_circle_a, lib_cel_leaf_swirl, lib_anime_petal, lib_noise_streaks.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the nature colour (palette `anime_nature`), soft bloom on the cores only, no speed lines or ink. The finish adds three spiral ribbons of green light, streaks rising from a ring round the feet and a soft green light on the figure.
