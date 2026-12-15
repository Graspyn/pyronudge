---
title: Glacier bloom (anime)
kind: area_ice
style: anime
role: area
move: cast
palette: anime_ice
peak: 13
words: area, ice, frost, freeze, glacier, blizzard, ice field
---
# Glacier bloom (anime)

**Read.** A frost patch spreads under the target and a crown of ice spikes bursts up round a tall central one, with a cold cel mist rolling out at the base, shards flying and a few glints on the ice.

**Beats.** Release: the spikes burst up in a stagger, the hit frame and a short hitstop. After: the mist rolls out and thins, the shards fall, the spikes hold, then shatter.

**Tune.** Two `crystals` layers (the crown and the tall centre), a `ground_mark` frost patch, and `lib_cel_smoke_puff` sprites for the mist in the hand and at the base. The glints sit on the ice, where a glint belongs.

**Layer budget.** 14 layers: 3 sprite, 2 crystals, 1 ground_mark, 1 glint, 1 sparks, 1 impact_frame, 1 shake, 1 spark_field, 1 light, 1 distort, 1 grade. Library textures: lib_cel_smoke_puff, lib_anime_shard.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the ice colour (palette `anime_ice`), soft bloom on the cores only, no speed lines or ink. The finish adds a ring of icy streaks, a ground shock, a bending shock wave and a cold light.
