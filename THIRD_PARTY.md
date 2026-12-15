# Third-party material and licences

Audit for the open-source release (December 2026). PyroNudge's own code is MIT (`LICENSE`); the assets made for it
are CC0 (`LICENSE-ASSETS.md`). Everything below comes from elsewhere or was made with someone else's tool.

**Licence choice.** MIT. No dependency needs Apache-2.0 or a copyleft licence for the code: the npm dependencies are
permissive or, in two cases, weak copyleft used as separate unmodified files (below); Godot is MIT. MIT is the shortest
licence that lets anyone use effects and code in commercial games, which is the point of the tool.

`npm run check:licenses` checks every npm package against the allowed list on every pull request (CI), and
`npm run check:names` checks every tracked file for names of other games, studios and films.

## Downloaded by `npm run setup`, not in the repository

| What | Licence | Note |
| --- | --- | --- |
| Godot Engine 4.7.2 (editor, headless use) | MIT, with the third-party notices listed at godotengine.org/license | Official build from github.com/godotengine/godot-builds, SHA-512 pinned in `scripts/lib/godot-release.mjs`. |
| Godot Web export templates 4.7.2 (`web_nothreads_*`) | MIT (same notices) | The exported player (`engine/build/web/player.wasm`) contains the Godot runtime. Whoever ships that player, or a game effect embed made from it, ships Godot and must include Godot's licence text and notices. |
| npm packages (574 in `package-lock.json`) | see below | Installed by `npm install`. |
| Python packages for the texture tools | see below | Installed into `.venv`. |
| CLIP ViT-B/32 as ONNX (optional, the judge) | MIT (OpenAI CLIP weights; ONNX export from the Hugging Face repository `Xenova/clip-vit-base-patch32`) | Only with `--with-judge` and `python -m fxjudge fetch`, about 150 MB. |

### npm packages

By licence (`npm run check:licenses -- --summary`): MIT 432, Apache-2.0 65, ISC 22, BSD-3-Clause 12, MPL-2.0 12,
LGPL-3.0-or-later 10 (+5 combined), BSD-2-Clause 9, OFL-1.1 2, BlueOak-1.0.0 2, Python-2.0 1, CC-BY-4.0 1,
Unlicense 1, 0BSD 1. The ones that need a word:

| Package | Licence | Why it is fine |
| --- | --- | --- |
| `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono` | SIL Open Font License 1.1 | The fonts of the web app, bundled into its build. OFL allows bundling and redistribution with any software; the font files keep their licence. |
| `sharp` and `@img/sharp-libvips-*`, `@img/sharp-win32-*` | Apache-2.0; the prebuilt libvips binaries are LGPL-3.0-or-later | Installed by npm as separate, unmodified shared libraries; nothing of them is in this repository. |
| `lightningcss` and its platform packages | MPL-2.0 | A build tool of the web app (dev only), used unmodified. |
| `caniuse-lite` | CC-BY-4.0 | Browser data used by the build tools (dev only). |
| `argparse` | Python-2.0 | Dev only (a dependency of a lint tool). |

### Python packages (`pipeline/requirements*.txt`)

| Package | Licence | Note |
| --- | --- | --- |
| numpy, scipy | BSD-3-Clause | |
| pillow | MIT-CMU (HPND) | |
| opencv-python-headless | Apache-2.0 (the wheel bundles FFmpeg under LGPL-2.1) | |
| pytest | MIT | Tests only. |
| onnxruntime | MIT | Optional (`requirements-judge.txt`). |
| tokenizers | Apache-2.0 | Optional (`requirements-judge.txt`). |
| bpy (Blender as a Python module) | GPL-3.0-or-later | Optional (`requirements-3d.txt`), never bundled: installed by the user from PyPI. `pipeline/fxpipe/bake3d.py` runs it to bake flipbooks; the pictures Blender renders are not covered by the GPL. |

## In the repository

### Textures and flipbooks (`engine/tex/`, 401 pictures)

Every picture was made for this project, by code in this repository or the lab it came from, or with an image model.
None is taken from a game, a film, a stock site or a texture pack.

| Source | Count | Licence of the source tool's output |
| --- | --- | --- |
| Procedural: drawn by Python code (the lab's texture generators, `engine/tools/gen_chunky_tex.py`, `engine/tools/gen_stage_ground.py`, `pipeline/fxpipe` recipes) and their warped variants (`*_v1` .. `*_v3`) | 151 | Own code. |
| Shapes and decals: `python -m fxpipe shapes` / `decals` | 35 | Own code. |
| Simulated flipbooks: `python -m fxpipe sim3d` (NumPy), with their six-way lighting and motion-vector sheets (`*_6a`, `*_6b`, `*_n`, `*_mv`) | 80 | Own code. |
| Cel flipbooks: `python -m fxpipe celfb` (NumPy, `lib_cel_*`) | 9 | Own code. |
| Blender bakes: `python -m fxpipe bake3d` (`lib_fb_*`) and the lab's Blender and NumPy fluid scripts (`fb_*`) | 32 | Own scripts; Blender's GPL does not cover rendered output. |
| Painted with Flux Schnell (`pt_*`, `fal_*`, `p_slash_*`), through fal.ai or a local ComfyUI, then converted by `pipeline/lab/to_texture.py` | 74 | Flux.1 [schnell] weights are Apache-2.0 and put no limits on the pictures. |
| Painted with Nano Banana (Gemini 2.5 Flash Image, through fal.ai; 18 `lib_pt_*` library entries) and two AI flipbook sheets (`fb_ai_burst1`, `fb_ai_burst2`) | 20 | Google's generative AI terms do not claim ownership of generated pictures and allow commercial use. The pictures carry Google's invisible SynthID watermark. |

The library index (`effects/library/library.json`) records the tool, recipe, seed or model of each library entry.

### Meshes and characters

- `engine/meshes/lib_mesh_*.glb`: made by `engine/tools/make_lib_meshes.gd`. Own code.
- The default mannequin and its moves are built from engine primitives in code (`engine/characters/LICENSES.md`).

### Test fixtures (`app/fixtures/`, used by tests only, never in the player or a build)

| File | Source | Licence |
| --- | --- | --- |
| `characters/Fox.glb` | Khronos glTF Sample Assets, "Fox" | Model CC0 1.0 (PixelMannen); rigging and animation CC BY 4.0 (tomkranis, Khronos) |
| `characters/RiggedFigure.glb` | Khronos glTF Sample Assets, "Rigged Figure" | CC BY 4.0, © 2017 Cesium |
| `characters/test_*.glb` | `engine/tools/make_test_character.gd` | Own code |
| `clip.*`, `flare.*` | made with ffmpeg (`testsrc2`) and sharp | Own |

The CC BY 4.0 fixtures keep their attribution in `app/fixtures/README.md` and here.

### Starter sounds (`engine/sfx/`, 26 sounds, 2.3 MB)

Every file is synthesised by our own code, `engine/tools/gen_starter_sfx.py` (sine waves and filtered noise with numpy
and scipy, a fixed seed each); no recording, sample pack or sound model went into them. CC0 like the other assets
(`LICENSE-ASSETS.md`). `engine/sfx/library.json` records each file's seed and SHA-256.

| File | What it is | Source |
| --- | --- | --- |
| `charge.wav` | rising magical swell that ends on a sharp snap | own code, seed 3100 |
| `swing.wav` | fast airy weapon swing whoosh | own code, seed 3101 |
| `launch.wav` | projectile launch, thump and airy release | own code, seed 3102 |
| `fly.wav` | projectile flying past, swelling whoosh | own code, seed 3103 |
| `hit.wav` | heavy impact hit | own code, seed 3104 |
| `boom.wav` | deep low boom with a rumble tail | own code, seed 3105 |
| `explosion.wav` | explosion burst with crackling debris | own code, seed 3106 |
| `shock.wav` | ground shockwave whump | own code, seed 3107 |
| `zap.wav` | electric zap with crackles | own code, seed 3108 |
| `beam.wav` | magical energy hum (loops) | own code, seed 3109 |
| `rumble.wav` | low earth rumble bed (loops) | own code, seed 3110 |
| `crystal.wav` | glassy crystal chimes | own code, seed 3111 |
| `shatter.wav` | glass shatter with tinkling shards | own code, seed 3112 |
| `rubble.wav` | rocks clattering down | own code, seed 3113 |
| `shards.wav` | small glass shards scattering | own code, seed 3114 |
| `coins.wav` | metal coins scattering and bouncing | own code, seed 3115 |
| `crack.wav` | dry stone crack | own code, seed 3116 |
| `poof.wav` | soft smoke puff | own code, seed 3117 |
| `dust.wav` | dust puff with a soft thud | own code, seed 3118 |
| `twinkle.wav` | magic sparkle bell run | own code, seed 3119 |
| `embers.wav` | crackling embers bed (loops) | own code, seed 3120 |
| `sizzle.wav` | sizzling sparks | own code, seed 3121 |
| `bubbles.wav` | bubbling liquid | own code, seed 3122 |
| `drips.wav` | liquid drips | own code, seed 3123 |
| `leaves.wav` | rustling leaves | own code, seed 3124 |
| `wind.wav` | gusting wind (loops) | own code, seed 3125 |

### Docs and bench

- Pictures, strips and clips in `docs/` and `effects/exemplars/clips/` are renders of this engine.
- `docs/sound/heavy_slam_fire.wav` is a mix of sound effects generated with ElevenLabs sound generation through the
  studio's sound tool; ElevenLabs grants commercial use of generations made on a paid plan.
- `bench/briefs/*/key.png` are colour keys painted by code for the bench. The bench's reference clip
  (`bench/reference/spin-strike.mp4`, a generated video) is not in the repository.

### Text

- `CODE_OF_CONDUCT.md` is the Contributor Covenant 2.1 (CC BY 4.0, contributor-covenant.org).
- `LICENSE-ASSETS.md` contains the CC0 1.0 legal code (Creative Commons, itself dedicated to the public domain).

## What was removed or changed for the release

- Names of other games, studios, films and brands in code comments, docs, prompts, job labels and two sample effect
  names (now `warrior_king__*` and `storm_wizard__*`; pixel-identical renders).
- Personal machine setup, accounts and shared-folder paths in the lab docs and scripts.
- Nothing had to be removed for licence reasons: no third-party texture, font, model or sound without a licence that
  allows shipping was found.
- Sounds imported with `import_sound` belong to whoever made them; they live in the user's project, not in this
  repository.
- What users make with their own keys (fal, Google Gemini, OpenAI, ElevenLabs, Claude or another provider) falls under
  the terms of their plan with that provider; PyroNudge adds no terms of its own. Gemini and OpenAI are called directly
  through their public APIs with plain HTTPS (no SDK is bundled). Pictures from Google's models carry Google's invisible
  SynthID watermark.
- Pictures made with a Gemini or OpenAI key are never put in the shared library: their models are not in
  `app/api/src/library/shareable-models.json`. Adding one is the maintainer's decision after checking that the
  provider's terms allow handing the pictures to other users.
