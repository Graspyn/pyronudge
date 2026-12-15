---
title: Summoning circle (sci-fi hologram)
kind: summon
style: scifi_hologram
role: cast
move: cast
palette: holo
peak: 17
words: summon conjure call circle pillar minion holy hologram holo sci-fi
---
# Summoning circle (sci-fi hologram)

**What.** A summoning: a glowing rune circle grows on the ground, then a column of light bursts up out of it. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `cast` (release 0.49 s into the move), no target. Impact at 0.95 s of 2.2 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 18 layers: 5 sprite, 2 light, 2 spark_field, 1 beam, 1 distort, 1 flare, 1 grade, 1 ground_mark, 1 impact_frame, 1 shake, 1 smoke, 1 stylize. 2,700 GPU particles. Library textures: lib_fb_fire_column, lib_glow_soft, lib_holo_grid, lib_pt_magic_circle, lib_rune_ring, lib_sim_smoke_puff.

**Why it works.** It is `realistic__summon` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].
