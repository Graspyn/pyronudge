---
title: Death poof (stylized)
kind: death_dissolve
style: stylized
role: hit
move: knockdown
palette: shadow
peak: 8
words: death dies dying dissolve vanish despawn poof soul ash
---
# Death poof (stylized)

**What.** A defeated body bursting into dark toon puffs, ash flakes and a soul wisp drifting up.

**Move.** No performer; the target plays `knockdown` (contact at the start, the body lands 0.5 s later). Impact at 0.3 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 9 layers: 2 sprite, 1 smoke, 1 sweep, 1 sparks, 1 spark_field, 1 shake, 1 ground_mark, 1 light. Library textures: lib_sim_smoke_puff_toon, lib_noise_streaks, lib_shape_ash_toon, lib_shape_wisp_toon.

**Why it works.** The body goes up: a rune mark glows under it, dark toon smoke rises off it, three ribbons of spirit light wind up out of it, ash and a wisp lift away, and pale streaks rise like released motes, under a dim violet light. No ring: the body itself is the source.
