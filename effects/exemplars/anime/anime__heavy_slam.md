---
title: Earth-splitter slam (anime)
kind: heavy_slam
style: anime
role: strike
move: strike_heavy
palette: anime_earth
peak: 13
words: heavy slam, ground slam, earth, smash, crack, quake
---
# Earth-splitter slam (anime)

**Read.** An overhead slash of amber light comes down on the target and the ground splits: a white-hot flash where it lands, a cel-shaded crack, two crescents of earth light skidding out along the ground, a cel dust cloud rolling out, shards thrown up and fine grit flung low at the edges.

**Beats.** Before contact: the slash comes down. Contact: the hot flash (full size on the contact frame), the crack, the hit frame, hitstop. After: the dust rolls out low and thins, shards and grit fall.

**Tune.** Two `slash` layers for the swing and two flat ones on the ground; the dust is `lib_cel_smoke_puff` sprites on a ring, close to the ground so they do not hide the fighters. The white-hot core is one additive `glow_hard` at intensity 1.5 for 0.14 s, not a hit star; the grit is a second `lib_anime_shard` sparks layer, small and fast.

**Layer budget.** 16 layers: 4 slash, 3 sprite, 2 sparks, 1 ground_mark, 1 impact_frame, 1 shake, 1 spark_field, 1 distort, 1 light, 1 grade. Library textures: lib_cel_smoke_puff, lib_anime_shard.

**Why it works.** The anime pack (spec 92a, docs/anime-look.md): cel-shaded shapes in two or three hard tone steps, white-hot cores grading into the earth colour (palette `anime_earth`), soft bloom on the cores only, no speed lines or ink. The finish adds glowing cracks to the crack mark, a spray of streaks, a ground shock, a bending shock wave and a short light.
