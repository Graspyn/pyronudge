# AAA quality push, part a (spec 80a)

Three things that raise the floor of what the tools make: a bundled asset library, 24 hero exemplars, and retrieval
that starts an effect from the nearest exemplar. Everything here was made over the app's MCP server
(`scripts/mcp-call.mjs`), the same way an outside agent works.

## Asset library

`effects/library/library.json` lists 54 entries, files in `engine/tex/lib_*.png` (about 18 MB):

- 24 procedural textures (`python -m fxpipe.cli library`, `pipeline/fxpipe/library.py`): noise, cells, streaks,
  shock and rough rings, bolt strips, star and dot sparks, a wide flare, a crescent slash, wispy trail, scorch ring,
  radial cracks, frost ground, hex shield, plus, caustic, wisp, soft glow. Free and reproducible from a seed.
- 12 3D-rendered flipbooks (bake3d, 8 x 8, 2048 px): soft ones for the realistic style (smoke, billow, fire body
  and column, dust, dust ring, hit pop, gas; the new `soft` look parameter feathers the edge and blends the toon bands)
  and toon ones for the stylized style (smoke, fire, dust, gas).
- 18 painted textures (`make_texture` over MCP, fal-ai/nano-banana, $0.0398 each, $0.7164 in all, under the
  5 euro cap; at most 40 allowed): energy and brush slashes, impact burst and flash, smoke wisp, dust cloud, flame
  tongue, ice shard, rock chunk, crater crack, frost patch, magic circle, lightning branch, energy trail, swirling orb,
  leaf, shield ripple, scorch.

`find_assets` lists them after the project's own assets (`source`, `style`), `view_asset` shows them,
`set_layer_texture` puts one on a layer by its plain name (and a flipbook's grid on a sprite). The studio's web player
loads them from `/api/library/<name>.png`.

## Hero exemplars

Each row: the reference (the spin-strike video for the realistic spin, the bench brief's key picture for the other
kinds; area fire and dash have no brief), then 8 frames from `render_clip` around the impact. Realistic ones sit on the
dark stage, stylized ones on the meadow, all on the default humanoid's measured moves (`strike_light`, `strike_heavy`,
`strike_spin`, `shoot`, `cast`, `block`, `idle`). The cards (`effects/exemplars/<style>/<name>.md`) say what each is,
the move, the layer budget and why it works. The lessons with numbers are in `docs/composing-effects.md`.

## Retrieval

`get_effect_catalogue` with `request` names the three nearest exemplars: kind 4 points, style 2, role 1, half a point
per word the card shares; colour words pick the palette. `use_exemplar` (MCP) and `start_from_exemplar` (the in-app
agent) put one into the effect. The agent starts both realistic and stylized effects from the nearest exemplar of their
style; it composes from the catalogue only when no exemplar has the kind, or for a small mobile tick.

## Bench: before and after retrieval

Stand-in agent over MCP on the ten bench briefs (stylized, mobile). Before: `compose_effect` with the archetype and
element a keyword table picks. After: `get_effect_catalogue` with the brief, then `use_exemplar`. Scored with
`score_render` (rule scorer; no trained judge on this server).

| Brief | Before | Rules | After (exemplar, palette) | Round 1 | Round 2 | Round 3 |
|---|---|---|---|---|---|---|
| 01-light-sword-hit | melee_hit / gold | 99.1 | stylized__light_hit (gold) | 93.6 | 60.9 | 100 |
| 02-heavy-ground-slam | heavy_slam / gold | 86.3 | stylized__heavy_slam (gold) | 81.1 | 64.1 | 73.8 |
| 03-fire-projectile | projectile / fire | 99 | stylized__projectile (fire) | 94.6 | 56.2 | 77.7 |
| 04-ice-area-burst | aoe_blast / frost | 91.4 | stylized__area_ice (frost) | 76.8 | 62 | 78.8 |
| 05-lightning-from-above | lightning_strike / lightning | 85.9 | stylized__lightning_strike (lightning) | 76.7 | 59 | 74.7 |
| 06-heal-aura | heal_pulse / nature | 93.7 | stylized__heal_aura (nature) | 88.5 | 82.2 | 99.2 |
| 07-poison-cloud | hero_plague_cloud / toxic | 92.8 | stylized__poison_cloud (toxic) | 65.1 | 61.8 | 76.8 |
| 08-shield-block | shield_dome / team_blue | 83.2 | stylized__shield_block (team_blue) | 84.9 | 60.9 | 86.2 |
| 09-charge-up-release | projectile / arcane | 86.6 | stylized__charge_release (arcane) | 78 | 61.4 | 79 |
| 10-spin-lightning-strike | aoe_blast / lightning | 92.1 | stylized__spin_strike (lightning) | 68.6 | 59.6 | 67.4 |

Retrieval picks the right kind and colour 10 of 10 (the first run read "spark" as lightning and "fires" as fire; fixed).
Rule-score means: catalogue 91.0; exemplars 80.8 in round 1, 62.8 in round 2, 81.4 in round 3 (better than the
catalogue on 3 of 10: light hit 100, heal 99.2, shield 86.2).

The round-2 drop was mostly a bug, not taste. The ink impact frame counted its `frames` in effect time, so under its
own 0.05-speed hit-stop it stayed up for 1.3 s instead of two frames, in live play too; and the forge's scoring
captures, which step a fixed number of frames, sat in the frozen hold for the whole capture. Every round-2 stylized
exemplar was scored on one inked frame ("covers 100% of the screen"). Round 3 fixes both (`frames` counts frames on
screen; scoring captures play without hit-stop), scores exemplar kinds on their nearest archetype's band instead of a
quick melee tick, widens coverage and tail limits for hero kinds and the realistic style pack, and leaves full-screen
impact frames out of the peak (`engine/tools/fx_score.py`, `pipeline/tests/test_fx_score.py`).

The rule scorer is still no arbiter for hero effects: it is fitted to short mobile ticks, and it gave the catalogue's
purple poison cloud 92.8 for a green brief. The clips are, until the trained judge (spec 60) exists. So the agent now
starts stylized effects from the nearest stylized exemplar too.

## Round 2: after review

A review of the clips asked for bigger stylized exemplars with anticipation, a held impact, bold shapes and toon
smoke, and for a clearer flash, trail and aftermath on the realistic light hit, shield block and dash. All rows below:
round 1 on top, round 2 under it, the reference on the left.

- Stylized: impact bursts grow 1.0 to 3.4 m with a toon outline, shock rings 0.6 to 4.6 m, a swelling glow with
  sparkles drawn in from `windup` (anticipation), a two-frame `ink` impact frame in the palette's light tone with
  0.1 s hit-stop, and toon smoke as aftermath. Budget 9 to 14 layers.
- Realistic light hit, shield block, dash: a painted impact flash, a `distort` ring (1.8 to 2.2 m, strength 1.0 to
  1.1, chroma 0.25 to 0.3), white-cored streak sparks (`core` 1, `tail_fade` 0.8 to 1), lit smoke or embers that
  linger, and a one-frame tinted `flash` impact frame with 0.06 to 0.07 s hit-stop. The dash adds a `distort` cone
  along the path and five fading body copies.
- The grey cube on the meadow is part of the default meadow backdrop (a scale prop), not of the effects; it was left
  as it is.

## Round 3: after the second review

Heal aura, shield block and charge release were still small and faint, and the spin strike was gone by 0.8 s.

- Heal aura: a darkened disc under a 3.4 m circle in the full ramp, light rings to 4.4 m, eighteen big outlined plus
  signs and leaves rising for 1.5 s, a light pop at the chest. The soft column was cut: it showed its square edge.
- Shield block: the dome opens to 2 m and holds for 1 s in the deep blue over a dark blue ground ring, a 5 m shock ring,
  a 3.6 m star.
- Charge release: a 1.6 m glow with a hot core, a purple ring closing in on the hand, a 3.2 m arcane circle, a fat bolt,
  a 4.2 m star and a 4.6 m ground ring.
- Spin strike: a 4.4 m rough ground ring, a low lightning ring crawling for 0.7 s and ground sparks: the aftermath
  lasts to about 1.3 s.

## Round 4: fire aftermath and heal

- Projectile and area fire: the big brown lumps that hid the target for about 0.6 s were the toon fire flipbooks
  cooling into the dark end of the fire ramp, not the smoke. The fire bodies now keep the orange end (`ramp_lo` 0.45)
  and are gone by 0.45 to 0.55 s; the smoke is smaller (0.35 to 1.15 m), light warm tan (`color_at` 0.72,
  `smoke_sat` 0.55) and dissolves in 0.6 to 0.7 s.
- Heal aura: a second wave of fourteen outlined pluses in the light end (`ramp_lo` 0.8) rises fast from 0.3 s, so the
  middle frames read on the green floor; still no column.
- Realistic, all 12, on the dark set of engine PR 63: the graphs no longer name a backdrop, so the realistic pack's
  default (near-black glossy floor, low sun and ambient, vignette) applies. Every main bolt gets the hero fields (`hot`
  0.3, `glow` 1.6 to 2, `glow_opacity` 0.45 to 0.55, 1.6 times the thickness, `branch_width` 0.45 on the thick ones);
  floor bolts keep their thickness, at most 6, with a light glow, because thick ones took the whole frame on the
  glossy floor. Chroma impact frames are capped at 1 px (`max_px`), `distort` chroma is at most 0.1, and point lights
  are 0.75 of before, since the floor mirrors each one as a streak.

