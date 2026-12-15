---
title: Shield block (realistic)
kind: shield_block
style: realistic
role: buff
move: block
palette: team_blue
peak: 11
words: shield block parry barrier ward guard deflect
---
# Shield block (realistic)

**What.** A shield that flares where a blow lands on it.

**Move.** The default humanoid's `block` (contact 0.19 s into the move), the target plays `strike_light`. Impact at 0.35 s of 1.5 s; layers key on the performer's events (`start_at`), so they stay on the move when its timing changes.

**Layer budget.** 13 layers: 2 sprite, 1 shape, 1 flare, 1 distort, 1 spark_field, 1 lightning2, 1 embers, 1 sparks, 1 light, 1 impact_frame, 1 shake, 1 debris. 1,750 GPU particles. Library textures: lib_hex_shield, lib_pt_impact_flash, lib_pt_shield_ripple, lib_shape_flare.

**Why it works.** The hex dome shows for 1.0 s at intensity 1.6, mostly at its rim (fresnel 1.6), so it reads on the dark stage; the hit is a ripple to 2 m, a painted flash, a small flare, a distortion ring at the hit point, white-cored sparks thrown up and back, arcs crawling on the dome and embers hanging in the air. A one-frame flash with 0.06 s of hit-stop marks the block.

**Semi-real look.** On the high isometric camera first: the debris is faceted lit metal chunks. Metal shards (thin bent plates) knocked off the shield at contact.

**Shapes that read.** The flares at the block are large enough to read (1.1).
