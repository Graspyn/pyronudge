---
title: Lightning from above (stylized)
kind: lightning_strike
style: stylized
role: area
move: cast
palette: lightning
peak: 14
words: lightning strike bolt from above sky thunder storm call
---
# Lightning from above (stylized)

**What.** A bolt from the sky onto the target that bursts into a crackling electric splash on a scorched patch, with sparks.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), the target plays `hit_heavy`. Impact at 0.5 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 4 sprite, 2 spark_field, 2 lightning2, 1 ground_mark, 1 smoke, 1 impact_frame, 1 shake, 1 light. Library textures: lib_cel_electric_burst, lib_sim_smoke_puff_toon.

**Why it works.** Two bolts (the second a little later), streaks pulled into the hand before it, then the cel electric burst where they land, a burn mark whose cracks glow and fade, a spray of flickering streaks, a little dark toon smoke and a bright flickering light.
