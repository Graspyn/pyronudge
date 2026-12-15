# Style packs: anime, anime manga, painterly, pixel art, sci-fi hologram, dark fantasy

Six looks beyond realistic and stylized-mobile. A pack is data (`effects/style-packs/packs.json`): a **grade**, a
**palette**, a **shading ramp** and an **outline rule**, plus the rest of a `stylize` screen pass, on top of one of the
two base looks. Each pack has 6 exemplars in the gallery (anime 12), and any of the 48 base exemplars can be put in any
pack. The anime pack is the cel-shaded look of spec 92a (docs/anime-look.md); the first anime look lives on as
`anime_manga`, a variant the words "manga", "comic panel", "speed lines", "inked" pick.

| Pack | Base | Palette | Shading ramp | Outline rule | Screen pass | Motifs in its exemplars |
| --- | --- | --- | --- | --- | --- | --- |
| anime | stylized meadow | one per element: `anime_fire`, `anime_water`, `anime_ice`, `anime_lightning`, `anime_wind`, `anime_earth`, `anime_nature` | `cel` on mesh, blob3d and smoke: 3 tone steps, rim, white-hot core, thin outline | none | none (core bloom from the look) | crescent slashes, star glints, glyph circles, petals, leaves, shards |
| anime_manga | stylized meadow | `sunburst` (hot pink to gold) | toon outline 0.3, smoke 2 steps | ink `edges` 0.85 | posterize 6 levels | speed lines, ink burst, the swing smear and ink impact frame |
| painterly | stylized meadow | `dusk` (violet, rose, peach) | toon outline 0.08, smoke 4 steps, no smoke outline | none | Kuwahara `paint` 4, grain 0.12 boiling 3 times a second | brush dabs |
| pixel | stylized meadow | `retro` (few, flat, warm) | toon outline 0.25, smoke 2 steps | none | 4 px blocks, 5 levels, Bayer dither 0.6 | none: the pass does it |
| sci-fi hologram | realistic dark set | `holo` (teal to cyan) | as realistic | none | scan lines every 3 px on the bright parts, moving 18 px/s, flicker 0.35, cyan tint | projected grid |
| dark fantasy | realistic dark set | `soulfire` (grave green) | as realistic | thin ink `edges` 0.45 | film grain 0.16 boiling 12 times a second | rune ring |

The grades: anime saturation 1.12 and contrast 1.05, anime_manga 1.25 and 1.12; painterly a warm lift, saturation
0.9; pixel saturation 1.15; hologram a cyan lift and gain, saturation 0.85; dark fantasy crushed (gamma 0.9 to 0.95,
contrast 1.22) and drained (saturation 0.72).

## How a pack is applied

`applyStylePack` (`app/api/src/remix/style-packs.ts`) is pure and idempotent:

- sets `style_pack` to the pack's id, `target`, and the palette (the pack's, or one asked for);
- sets the backdrop: the meadow for the stylized-based packs; for the realistic-based ones it leaves the backdrop out,
  so the dark set applies;
- the shading ramp goes on the layers that are already toon (`outline`; for smoke `toon_steps` and `toon_outline`);
- painterly and pixel turn an `ink` impact frame into a one-frame `flash`: under paint or dither the two tones became a
  flat coloured screen;
- drops earlier `grade` and `stylize` layers and adds one of each over the whole effect, last in the draw order, easing
  off over the last 15 % of the effect (at full strength to the last frame, the motion critic saw the whole picture pop
  back: `pops_off`). A second pack replaces the first.

The engine renders `scifi_hologram` and `dark_fantasy` with the realistic look (glow pass, dark set, lit figure:
`REALISTIC_BASED` in `engine/fx/fx_look.gd`); every other pack is built like stylized-mobile. Nothing changes for an
effect without a pack (`check_graph.gd` 115 effects, 0 differ).

## Where it shows up

- **Retrieval**: the pack's words (`anime`, `cel`, `painterly`, `watercolour`, `pixel art`, `8-bit`, `retro`, `hologram`,
  `sci-fi`, `dark fantasy`, `gothic`, `grim`, ...) pick the style. A kind the pack has no exemplar of starts from the
  base style's exemplar (a point for the base style) and is put in the pack: `nearest[].stylePack`.
- **Remix**: "make it pixel art", "anime and bigger" put every direction in the pack (`readChanges` reads the pack;
  an element asked for keeps its colours).
- **MCP**: `get_effect_catalogue` lists `stylePacks`; `use_exemplar` takes `stylePack`; `apply_style_pack` puts an
  effect's latest version in a pack (REST: `POST /api/effects/:id/style-pack`).
- **Gallery**: a "Style packs" filter, and a **Look** choice next to the colour: any exemplar can be made in any pack.
- **Judge**: `styleFamily` counts anime, painterly and pixel as stylized, hologram and dark fantasy as realistic.

## Lessons with numbers

- **A toon `outline` of 0 is not "no outline".** The rim is `1 - smoothstep(cut + 0.03, cut + outline, alpha)`, so at
  0.03 or below the whole shape is rim and turns dark (black crosses on a heal). The schema keeps it at 0.04 or more.
- **Ink frames under paint or dither** turned into a flat peach or orange screen; a one-frame palette flash reads.
- **Paper grain** at 0.22 made the meadow look like noise; 0.12 boiling 3 times a second reads as paper.
- **Scan lines need a dark set.** They are masked by brightness (`scan_mask`), so they show on effect light and stay
  off the floor; on the meadow they would cover everything.
- **The critic and loops.** The motion critic (`app/api/src/agent/timing.ts`) now counts an effect of a place (no
  performer, no target: torch, campfire, waterfall mist) as a loop, so holding to the last frame is not `pops_off`.
- **Palette per kind.** The pack palette is the default, but a heal stays `nature`, ice `frost` and fire `fire` in
  painterly and pixel; the card says which.
