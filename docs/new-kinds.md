# New effect kinds: 24 more exemplars and the stylize pass

The gallery grows from 24 to 48 hero exemplars: twelve new kinds, each in the realistic and the stylized style, made
only over the app's MCP server (`scripts/mcp-call.mjs`) and judged as clips, like the first 24 (`docs/aaa-80a.md`).
The 115 stylized-mobile effects stay pixel-identical (`check_graph.gd` 115 effects, 0 differ; stored 118, 0 differ).

| Kind | Role | Move | What carries it |
| --- | --- | --- | --- |
| beam | shot | `cast` | a `beam` (realistic) or two outlined `mesh` beam tubes (stylized) aimed at `target:chest` |
| buff | buff | `idle` | a gather, a pop, then a mantle around the body that lets the figure read through |
| debuff | area | `cast` | a rune ring that drops over the target and a spiral over its head |
| summon | cast | `cast` | a rune circle that builds, then a column of light out of it |
| portal | buff | `cast` | a dark disc behind a turning spiral: a hole, not a decal |
| weapon enchant | strike | `strike_light` | a `mesh` beam from `weapon_grip` to `weapon_tip` as the flame sheath |
| death and dissolve | hit | knockdown (target) | the body falls, then embers and ash rise off it |
| landing | hit | knockdown (target) | footstep dust, then a dust ring, cracks and debris |
| pickup | buff | `idle` | a bobbing coin or gem that flies into `chest` and pops |
| torch, campfire, waterfall mist | area | none | the effects of a place, made to loop, with no character |

Each tile is the gallery still (the clip's peak). The cards (`effects/exemplars/<style>/<name>.md`) say what each is,
the move, the layer budget and why it works; torch, campfire and waterfall mist add a **Loop** section.

## In the app

- **Retrieval** (`app/api/src/tools/exemplars.ts`): the twelve kinds join `EXEMPLAR_KINDS`, with their words (English
  and some German: `wasserfall`, `gischt`) and roles. Kind words are read in order and the first match wins, so the new,
  narrower kinds come first: "a campfire" is a campfire, not an area burst of fire; "a power-up buff" is a buff, not a
  heal.
- **Gallery** (`app/web/src/exemplars/ExemplarGallery.tsx`): a kind filter next to the style filter. An exemplar with
  no move (an effect of a place) skips the character and move step and is made as it is.
- **Remix** (`app/api/src/remix/remix.ts`): `stylize` counts as a screen layer like `grade`, so remixed layers are
  drawn before it and it is never the layer a remix drops.
- **Tests**: 48 exemplars in the API, MCP and e2e gallery tests. The realistic rule "at least two particle shapes, at
  most one field of round dots" now skips the effects of a place (one quiet motif suits a loop); beam, pickup, portal,
  summon and landing got a second shape (hot dots, motes or grit) to meet it, and the stylized beam was cut to 14 layers.

## The `stylize` layer

A full-screen pass over the finished picture, effect layers and stage included (`engine/fx/layers/fx_stylize.gd`,
`engine/fx/fx_stylize.gdshader`). It draws on a canvas layer over the 3D view, so it reads what the camera shows after
every transparent layer; `impact_frame` only reads the opaque scene. It is the base of the style packs (pixel art,
painterly, anime ink, hologram). Off unless a graph has the layer, so no existing effect changes.

| Field | What it does |
| --- | --- |
| `amount`, `fade_in`, `fade_out` | the blend of the whole pass; fades in over `fade_in` s and out over the last `fade_out` share of `life` |
| `pixel` | blocks of that many screen pixels, each one colour (pixel art) |
| `paint` | a Kuwahara filter of that radius in pixels: flat strokes that keep their edges (painterly) |
| `levels`, `dither` | colour steps per channel (posterize), with a 4 x 4 Bayer dither mixed into the step |
| `edges`, `edge_threshold` | dark ink lines where brightness changes; the ink is near black, or the palette colour at `ink_at` with `ink_from_palette` |
| `grain`, `boil` | paper grain, changing `boil` times a second (0: still) |
| `scanlines`, `scan_px`, `scan_speed`, `scan_mask` | darker lines every `scan_px` pixels where the picture is brighter than `scan_mask`, moving at `scan_speed` px/s |
| `flicker` | dims the bright parts at random moments (holograms) |
| `tint` | multiplies the result |

`t` is the effect's own time, so a held frame is the same picture. The scan lines are masked by brightness, so they
show on a dark stage and stay off a bright meadow.

## New library textures

Seven procedural textures (`pipeline/fxpipe/library.py`, `effects/library/library.json`, `engine/tex/lib_*.png`) for
the new kinds and the packs: `lib_speed_lines` (anime focus lines), `lib_scanlines`, `lib_holo_grid`, `lib_spiral`
(portals, curses), `lib_rune_ring` (glyphs round an inner triangle), `lib_brush_dab` (painterly strokes) and
`lib_ink_burst`. All free and reproducible from a seed.

## Lessons with numbers

- **Eroded toon tubes break up.** A toon `mesh` cylinder or beam tube with strong `erosion` broke into blotches
  (green holes on the meadow); keep erosion low and let scrolling streaks give the motion, or use a toon column
  flipbook for a mantle.
- **Fire that lasts.** A fire flipbook on a sprite plays once and reads as a ball. A torch or campfire is a `smoke`
  layer of hot puffs instead: stylized toon puffs `heat` 2.0, `heat_decay` 1.2, `heat_to` 0.6; realistic
  `lib_sim_fire_body` puffs, additive, `intensity` 0.9; plus flame sparks.
- **Smoke at the dark end of a dark ramp** (shadow, toxic) turned into black or olive slabs; raise `color_at` above 0.3.
- **Sprite `move_to` is a change from `offset`**, not a place: a rune ring dropping 2.6 m is `move_to: [0, -2.57, 0]`.
- **Knockdown on the target slot.** Death and landing use the knockdown move (contact 0 s, land 0.5 s) on the target;
  at the origin the falling body left the frame, at `[-1.3, 0, 0]` it stays in.
- **A realistic flash frame** for a landing: `strength` 0.18. A `burst` frame there read as a white blob on the dark set.
- **No GPU embers on a moving path.** They kept drifting after the effect ended; the enchant sheath is a `mesh` beam
  from grip to tip instead.
