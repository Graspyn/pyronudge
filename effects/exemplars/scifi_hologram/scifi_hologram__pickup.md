---
title: Gem pickup (sci-fi hologram)
kind: pickup
style: scifi_hologram
role: buff
move: idle
palette: holo
peak: 8
words: pickup pick up collect loot gem gain reward hologram holo sci-fi
---
# Gem pickup (sci-fi hologram)

**What.** A glowing gem floats on the ground, then streaks into the character and bursts into sparkles. Drawn in the sci-fi hologram look.

**Move.** The default humanoid's `idle` (no event (loop)), no target. Impact at 0.55 s of 1.6 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 3 sprite, 2 flare, 2 light, 2 spark_field, 1 grade, 1 mesh, 1 projectile, 1 stylize. 1,400 GPU particles. Library textures: lib_glow_soft, lib_holo_grid, lib_pt_energy_trail, lib_ring_shock.

**Why it works.** It is `realistic__pickup` (its timing, stage and layers) put in the sci-fi hologram pack with `use_exemplar` and `stylePack`: holograms on the dark set: cyan light, a projected grid, scan lines that crawl over the bright parts and a flicker. A projected grid (`lib_holo_grid`, additive, half opacity) under the effect sells the projector; scan lines crawl only over the bright parts (`scan_mask` 0.3), so the dark set stays clean. Palette `holo` (the pack's own).

**Pack.** Grade saturation 0.85, contrast 1.05; stylize pass `scanlines` 0.75, `scan_px` 3, `scan_speed` 18, `scan_mask` 0.3, `flicker` 0.35, `tint` [0.9, 1.04, 1.1].
