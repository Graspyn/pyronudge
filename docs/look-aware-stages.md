# Look-aware stages and the 93a fixes (spec 93a)

The preview stage now has a set for each look that asks for one, and a round of fixes for the effects that looked
worst on the north-star review: the dash in both looks, flare lines across the whole screen, the torch, campfire and
waterfall mist, and the stylized projectile. Everything is opt-in: the game camera, the default `meadow` stage and
the 115 stylized-mobile regression samples stay pixel-identical (345 of 345 shots byte-equal against main).

## 1. Two new grounds

`stage.backdrop` (and `stage.ground`, which takes the same names) has two new values. An effect without them keeps
the stage it had.

| Backdrop | Look | What it is |
|---|---|---|
| `grit` | semi-real (realistic, dark fantasy, and the sci-fi hologram pack) | Worn, irregular dark flagstones with packed earth and grit in the gaps, normal-mapped and lit by the sun, the ambient light and every light of the effect; it receives shadows and the effect's ground marks. A dim cold moonlight and a cold ambient keep the figures readable before the effect lights them, the dark set's cool back light picks out their edges, and the ground falls off in a pool round the stage into a near-black backdrop, so there is no horizon line. |
| `calm` | anime | A soft, mid-toned, low-saturation ground in two painted sage tones with a paler worn disc under the characters, hazing into a soft grey-blue sky, under a soft warm key light: calm enough that elemental colours pop. |

The ground is one shader (`engine/fx/fx_stage_ground.gdshader`) with the look's settings in `engine/fx/fx_look.gd`
(`GRIT_SET`, `CALM_SET`). Its textures are made procedurally by `engine/tools/gen_stage_ground.py` (free, reproducible,
tileable) and live in `engine/tex/stage/`, outside the stock textures, so they never show up as a layer texture.
Positions are read in world metres, so the pattern stays put under a moving camera, and a second, larger noise breaks
up the 4 m tile.

All 42 semi-real and anime exemplars now use the set of their look (`grit` for realistic, dark fantasy and sci-fi
hologram, `calm` for anime); the stylized ones keep the meadow. On `grit` an effect's own lights carry the scene, so
two that flooded the dark ground were turned down (realistic portal: light energy 4 to 2.6, range 4.5 to 3.5 m;
realistic summon: its main light 6 to 4, range 5 to 4 m).

## 2. Dash, flare lines

- **Stylized dash.** The smear sprites are gone: the stock `smear` texture has a hard cut on one edge and read as a
  broken block next to the body (the texture stays, the 115 samples use it). The performer now really dashes (a `drag`
  motion of 2.6 m with an eased start) and a three-copy sheet trail from head to foot leaves afterimages of the body.
- **Realistic dash.** The same real dash and body afterimage trail. The hit no longer burns the dark frame to white:
  one painted flash, a flare with a short streak, a 3-energy light and a soft one-frame flash (strength 0.4) instead
  of a stack of additive flashes.
- **Flare lines.** A flare's `streak` is a horizontal line through the flare; 29 exemplar flares had streaks of
  4 to 10 m, which crossed the whole screen and read as a lens artefact. Every exemplar's streak is now at most 3 m and at most 2.5 times the flare's
  size, and buffs and pickups have none. The bar checks it: a new shape part, "flares bound to the effect"
  (`app/api/src/agent/bar.ts`, `WIDE_STREAK` = 3 m), scores 1 with no wide streak, 0.4 with one, 0 with more, in every
  look. The playbook says the same.

## 3. Torch, campfire, mist, projectile

- **Torch** (both looks): the fire sits on something now, a dark handle and a wider head (two mesh cylinders); the
  stylized one is scaled 1.35 so it stands about shoulder high and has more flame shapes; the realistic flare lost its
  streak.
- **Campfire** (stylized): the smoke is a column of small grey puffs that rise and grow with the wind instead of a
  few big balls that read as snow; the fire cools to orange.
- **Waterfall mist** (both looks, the realistic one rebuilt): the fall is two swept tubes with a round profile, a
  column from every side instead of a card that thinned to a line from the side, landing in a swirling `water` pool.
  The splash flipbooks that floated at the foot are gone; the mist is a ring of small puffs (stylized) or lit puffs and
  low lit ice-mist sheets (realistic) rolling out low, with a thin plume along the fall and spray.
- **Stylized projectile**: a new `projectile` field, `body_size` (default 0, off), gives the shot a solid toon body:
  a cluster of hot outlined puffs that boils as it flies with the head (`body_count`, `body_ramp`, `body_heat`,
  `body_outline`). The stylized projectile exemplar uses 0.55 m with a smaller flame head (0.9 m).

## 4. Checks

- `engine/tools/stage_shots.gd` frames an effect without figures (a torch, a campfire, a waterfall) on the graph's
  `focus` in every view, so the three-quarter view no longer looks past it.
- `engine/tools/test_stage.gd` checks that both grounds build, take their look's lighting and leave the meadow stage as
  it was.
- The bar judges an effect of a place (no performer and no target: a torch, a campfire, a waterfall) as a loop, as
  the timing critic already did: it should hold to its last frame and burn steadily (`loops`, `holds steady`, and for
  the stylized look `bounce and pop`), instead of being marked down for not fading out.
- Exemplar timing, bar measurements and clips are re-measured for every changed exemplar and every anime exemplar
  (the ground changed under them). Mean bar score per look, before and after: anime 8.47 to 8.63, realistic 7.93 to
  8.28, dark fantasy 6.75 to 6.98, stylized 8.60 to 8.65. The north stars stay at the bar.
