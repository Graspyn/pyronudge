---
title: Frost lance (anime)
kind: charge_release
style: anime
role: shot
move: cast
palette: anime_ice
peak: 13
words: charge, charged shot, ice lance, frost, release, spear
---
# Frost lance (anime)

**Read.** A frost seal turns under the caster while glints stream into a cel-shaded orb in the hand; on release the orb flies and ice spikes burst up round the target with a star and flying shards.

**Beats.** Before release: the seal draws in and the orb grows. Release: the orb flies; on its hit the spikes burst, the hit frame and hitstop. After: the spikes hold and the shards fall.

**Tune.** One of the three anime effects with a glyph circle (`lib_glyph_circle_a`): a cast is where a circle belongs. The orb is a `mesh` sphere with cel shading; the hit is a `crystals` layer.

**Layer budget.** 16 layers: 2 glint, 2 spark_field, 1 glyph, 1 mesh, 1 projectile, 1 crystals, 1 sparks, 1 impact_frame, 1 shake, 1 sprite, 1 ground_mark, 1 light, 1 distort, 1 grade. Library textures: lib_glyph_circle_a, lib_anime_shard, lib_ring_shock.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the ice colour (palette `anime_ice`), soft bloom on the cores only, no speed lines or ink. The finish adds streaks spiralling into the hand while it gathers, then at the hit a thin shock ring, a spray of streaks, a frost pool, a camera-facing bend and a cold light.
