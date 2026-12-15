---
title: Dash strike (sci-fi hologram)
kind: dash
style: scifi_hologram
role: strike
move: strike_light
palette: holo
peak: 12
words: dash rush lunge charge dash-strike speed blink hologram holo sci-fi
---
# Dash strike (sci-fi hologram)

**What.** A fast rush forward that ends in a strike. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `strike_light` (contact 0.29 s into the move), the target plays `hit_light`. Impact at 0.45 s of 1.4 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 17 layers: 3 sprite, 2 distort, 2 trail, 1 embers, 1 flare, 1 grade, 1 impact_frame, 1 light, 1 shake, 1 smoke, 1 spark_field, 1 sparks, 1 stylize. 2,000 GPU particles. Library textures: lib_holo_grid, lib_noise_streaks, lib_pt_impact_flash, lib_shape_debris, lib_sim_dust, lib_streak_soft, lib_trail_wispy.

**Why it works.** It is `realistic__dash` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].
