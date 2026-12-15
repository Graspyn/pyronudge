---
title: Portal (sci-fi hologram)
kind: portal
style: scifi_hologram
role: buff
move: cast
palette: holo
peak: 14
words: portal gate gateway teleport warp rift arcane hologram holo sci-fi
---
# Portal (sci-fi hologram)

**What.** A portal opens with a flare and a shock, holds as a swirling, crackling gate and closes. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.4 s of 2.4 s; layers are timed in seconds from the start.

**Layer budget.** 17 layers: 2 distort, 2 flare, 2 mesh, 2 spark_field, 1 grade, 1 ground_mark, 1 impact_frame, 1 light, 1 lightning2, 1 shake, 1 smoke, 1 sprite, 1 stylize. 2,400 GPU particles. Library textures: lib_holo_grid, lib_noise_smoke, lib_noise_streaks, lib_ring_shock, lib_sim_smoke_puff, lib_spiral.

**Why it works.** It is `realistic__portal` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].
