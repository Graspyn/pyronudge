# FX texture generation: image routes + converter

Painted textures for FX Forge come from one of the image routes below, then get converted to the forge encoding
(RGB = ramp value, A = alpha; the palette is applied in the shader, so one greyscale texture works for every element).

## One command: paint_pipeline.py (recommended)
Generate, convert, calibrate, install and compare in one go. The manifest names the procedural texture each painted one
replaces; the pipeline matches its value range (ramp positions) and its content size/centre in the frame, so recipes need no
retuning, then registers it in `<forge>/tex/painted.json` (`{procedural: [variant, ...]}`), which `fx_library.gd` reads.
Several variants per target are cycled per request, so repeated effects don't look identical.
```
python paint_pipeline.py gen/paint_v8/manifest.json --forge $S/forge                 # fal (default); --route comfy = local Flux
python paint_pipeline.py manifest.json --forge $S/forge --only pt_impact3 --skip_gen   # re-convert one without a new image
python paint_pipeline.py --forge $S/forge --disable shock                             # back to procedural for a target
python paint_pipeline.py --forge $S/forge --drop pt_rune_a,pt_star5_b               # unregister rejected variants only
```
Manifest entry: `{"target": "impact0", "name": "pt_impact0", "kind": "glow", "seed": 1, "prompt": "..."}`; kinds `glow`,
`strip`, `smoke`, `opaque`, `decal`, `crescent`; options `"solid": true` (fill see-through cores), `"crop_bottom": 0.1`.
Writes `raw/`, the textures, and `compare.png` (procedural | painted variants). Look at the sheet, then re-roll misses with a new
seed / prompt using `--only`. Image models tend to turn "impact" into a rock or sun: say "made only of light, no rock, no sun".
`FX_PAINTED_TEX=0` renders fully procedural for A/B.
A target with no procedural texture (new motif, e.g. `flame`, `snowflake`, `skull`, `feather` in v9) is cropped to its content and
its first variant is saved as `<target>.png`, so the name resolves with painting off; the composer's `motif()` uses them per
element (fire flames, frost snowflakes, holy feathers, shadow skulls). Batches so far: `gen/paint_v8/` (14 kept of 15) and
`gen/paint_v9/` (27 kept of 37); each folder has `manifest.json`, `raw/` and `compare.png`.

These are the routes the bundled painted textures were made with. Routes A to C used tools that are not part of this
repository (an agentic CLI with image generation, the Gemini API, a local ComfyUI); they are kept as a record of what
worked. Route D (`fal_gen.py`) and the converters below are here and work with any picture.

## Route A (no extra cost with a subscription): an agent CLI with a built-in image tool
A desktop agent CLI with a built-in image generation tool, run headless on your own computer. What worked: tell it not to
run shell commands or write scripts and to call its image tool exactly once, saving `<name>.png` in the current folder,
followed by `<PROMPT> <STYLE>`. About 50 s per image; the output is a ~1376x768 JPEG. Never turn off the CLI's permission
prompts to make this work. Keep the outputs in an untracked folder (for example `.fx_lab/agy_gen/`).

## Route B (billed per image): Gemini API
An image-capable Gemini model with your own `GEMINI_API_KEY`: send `<PROMPT> <STYLE>`, save the picture, convert it below.

## Route C (local, free): ComfyUI on your own GPU (6 GB VRAM is enough)
A local ComfyUI (listening on 127.0.0.1:8188, started with `--lowvram`):
- SDXL (DreamShaper XL Lightning, 6 steps, cfg 2, dpmpp_sde/karras, ~6 s): good for UI icons, weak for FX (draws objects;
  img2img from a procedural texture adds little).
- Flux Schnell GGUF ("C-flux"): needs the ComfyUI-GGUF custom node plus `flux1-schnell-Q4_K_S.gguf`,
  `t5-v1_1-xxl-encoder-Q5_K_M.gguf`, `clip_l.safetensors`, `ae.safetensors`. 4 steps, cfg 1, euler/simple; ~28 s per 1024
  image (first ~50 s), VRAM peak ~4.9 GB, ComfyUI ~13 GB RAM. Same quality class as fal (route D), just slower. Watch for
  fake text strips (crop) and dark-grey instead of black backgrounds (the converters measure the border, so this is
  handled).
- FX prompts want negatives against objects and faces; glowy elements on black, opaque ones on magenta.

## Route D (cloud, ~$0.003 per image): fal.ai Flux Schnell
```
python fal_gen.py "<prompt>" out.png --preset fx_glow
python fal_gen.py --batch fal_test_jobs.json --outdir gen/fal_cloud/
```
- Key: env var `FAL_AI_KEY` (your own fal.ai key); it is never printed.
- Only cheap models: `fal-ai/flux/schnell` is enforced unless `--allow_expensive`.
- Uses `sync_mode` (image returned inline), so only `fal.run` has to be reachable.
- ~1-2 s per image.

## Which route
FX textures: D (fast, cheap) or C-flux (free, slow) or A (free, best painterly look, few per window). UI icons: C (SDXL).
B only if Gemini billing is enabled (the free tier has an image limit of 0).

## Prompting (all routes)
STYLE suffix used so far:
"Stylized hand-painted mobile game VFX texture, like a polished casual mobile strategy game, bold simple shapes with
painterly detail, rendered in GREYSCALE ONLY (white = hottest/brightest, mid greys for the body, dark greys for shadows),
single element centered with generous empty margin, no text, no frame, no checkerboard, no drop shadow."
- Glowy elements (slashes, impacts, flares, trails, magic circles): "on pure black #000000".
- Opaque elements (smoke, cracks, debris): "on flat pure magenta #FF00FF" (keyed out by the converter). Flux paints it hot pink
  and "black" as dark grey; `to_texture.py` and `prep_crescent.py` key against the colour measured on the 8 px border.
- Say the aspect: slashes 2:1 or 4:1 strips (U = tail..head, leading edge on top), others square.

## Convert to a forge texture
```
python to_texture.py in.jpg out.png --bg black   --size 1024x256 --crop --vlo 0.42 --vhi 1.0   # slash / glow
python to_texture.py in.jpg out.png --bg magenta --size 512x512  --vlo 0.0  --vhi 0.36         # toon smoke
python to_texture.py in.jpg out.png --bg magenta --size 1024x1024 --vlo 0.0 --vhi 0.6          # ground crack
```
Ramp positions: 0-0.33 smoke shades, 0.42 deep colour, 0.62 saturated, 0.82 light, 1.0 white-hot.
Put results in `engine/tex/` and
reference them by name in the composer (layers with painted values usually want `ramp_lo 0, ramp_hi 1`).
Keep the raw generations (outside the repository) so they can be re-converted.

## Painted slashes (crescents) as swept billboards (v7)
```
python prep_crescent.py raw/slash_a.jpg engine/tex/p_slash_a.png --size 512     # writes p_slash_a.json (start, span, head_at_end, radius_uv)
```
The composer's blade melee (`_melee_hit`, `FX_PAINTED` != "0") picks a `p_slash_*` texture, reads its sidecar with `_crescent()`
and draws it as a billboard Sprite with `sweep + polar` (the uber shader reveals it by angle around the quad centre, head first),
`mirror` for the opposite swing, plus a faint additive copy so the white edge blooms. Add new crescents to the `ptex` list there.

## Sounds (ElevenLabs)
The lab's sound library was generated with ElevenLabs sound effects (`eleven_text_to_sound_v2`, about 17 credits per
variation), trimmed and loudness-normalised to -14 LUFS, and mapped to effects by archetype, weapon and element. The
studio now generates sounds itself (`docs/sound.md`); the lab library is not part of this repository.
