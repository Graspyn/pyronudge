# App

The web app: projects, a library of reference files, effects and their versions.

**References and AI assets (package 13).** The user only creates and collects references: a description, pictures,
videos, keyframes and pictures they generate to show what they mean. Everything an effect is built from (textures,
flipbooks, sounds, the effect graph) is made by the AI. Every asset has an `origin`, `user` or `ai`, set by the server
from the code path that stored it (never from a request); AI assets carry the `effectId` they were made for. The
Library lists references only; the studio shows the AI's assets under "Made for this effect", read-only with Delete. Package 4 of the plan
(`docs/archive/specs/04-app-shell.md`); the studio screen (package 5) fills the effect page.

## Run

Needs Node 22. From the repository root:

    npm run setup        # from a fresh clone to a working studio, on Windows, macOS and Linux
    npm run dev          # API on 127.0.0.1:3001, web on http://127.0.0.1:5173

`npm run setup` installs the packages and creates `.env` from `.env.example` (it never prints a key). It looks for
Godot 4.7 (`GODOT_PATH`, the PATH, the usual folders including Flatpak and Steam); when there is none it downloads the
official 4.7.2 build for the machine into `.tools/godot/` and checks it against SHA-512 values pinned in
`scripts/lib/godot-release.mjs`. It installs the two Web export templates the player needs by reading only them out of
the 1.3 GB template archive (about 20 MB, SHA-256 pinned; `--full-templates` downloads the whole archive for proxies
without range requests). It makes a Python environment in `.venv` for the texture tools (`--no-python` skips it,
`--with-judge` and `--with-3d` add the optional parts), creates the database (`npm run db:init -w @fx/api`) and builds
the player (`npm run export-web`, the same on every OS). `--no-download` uses only what is installed. It prints a table
and exits 0 when the studio can generate and preview effects, 1 otherwise. `npm run doctor` runs the same checks and
changes nothing; `GET /api/setup` returns them as JSON. `npm run dev` prints up to three warnings, for example when
the player build is older than the engine.

The first start creates an empty database (PGlite, in `app/.data/db`) and the single local user `dev@local`. Uploaded
files go to `app/.data/storage`. Delete `app/.data` to start over.

Videos get their size, duration and a poster frame from `ffprobe` and `ffmpeg` when they are on the PATH. Without
them, video uploads still work and those fields stay empty.

| Command | What |
|---|---|
| `npm run dev` | API and web together, the API restarts on changes |
| `npm test` | Vitest: the effect graph schema (`app/shared`), the API (`app/api`) and the studio logic (`app/web`) |
| `npm run e2e` | Playwright in Chromium: starts its own servers on ports 3101 and 5174 with a fresh `app/.data-e2e` |
| `npm run typecheck` | TypeScript in strict mode, all packages |
| `npm run lint` | ESLint, no warnings allowed |
| `npm run mcp` | The MCP server on stdio, for agents (`docs/mcp.md`) |
| `npm run db:generate` | New migration after a change to `app/api/src/db/schema.ts` |

Playwright needs a Chromium: run `npx playwright install chromium` once.

## Text to effect

`POST /api/projects/:id/effects/compose` with `{ "text": "...", "target": "mobile", "save": true }` turns a
description into an effect graph. Two steps:

1. A planner picks composer inputs from the catalogue in `effects/schema/composer.json` (31 effect types, 12
   colour families, weight, power, weapon, size). With `ANTHROPIC_API_KEY` set a model reads the description; without
   it, keyword matching does (English and German keywords, much weaker).
2. The engine's composer builds the graph: `godot --headless --path engine -s tools/compose_one.gd`. This needs
   Godot 4.7 (`GODOT_PATH`). It takes one to two seconds.

The answer carries `graph`, `notes` and `plan`. `plan.fit` is `close`, `partial` or `poor`, and `plan.note` says in
plain words what of the description is not covered. Today every result is a stylized mobile effect built from the
catalogue; a description outside it gets the nearest type and says so. With `save: false` nothing is stored (the
studio uses that to regenerate the open effect), otherwise a new effect with version 1 is created.

    curl -X POST localhost:3001/api/projects/<id>/effects/compose \
      -H 'content-type: application/json' -d '{"text": "a huge fire explosion", "save": false}'

`GODOT_PATH=/path/to/godot npm test` also runs the test that builds every effect type through the engine.

## Generation: pictures, videos and sounds, with model choice and costs

The Library page has a **Generate** panel for references: pick Picture or Video, a model from the dropdown (each line shows
provider and price, the shortlist first, a search field above twelve models), write a prompt and see what it will
cost before you start. Generated files land in the library with their prompt, model and cost.

Providers, each one only when its key is set:

- **fal.ai** (`FAL_KEY` or `FAL_AI_KEY`): pictures (text to image) and videos (text to video, image to video), about
  170 picture and 290 video models, only those that are active and licensed for commercial use. Names and prices
  come from fal's platform API. That API allows only a few requests every several seconds, so the first start takes a
  few minutes to price every model; until then a model shows "Price loading" and cannot be picked. Prices are kept in
  `DATA_DIR/cache/fal-prices.json` and asked again after a week.
- **ElevenLabs** (`ELEVENLABS_API_KEY`): sound effects (`eleven_text_to_sound_v3`), stored as kind `sound` (MP3);
  made by the AI for an effect (`make_sound`), not from the Library.
  ElevenLabs also offers pictures and videos through its API ("Image & Video", Gemini, GPT Image, Veo), but only on a
  Pro plan or above; without one the dropdown says so and leaves them out. ElevenLabs has no price API, so its prices
  come from `api/src/models/prices-elevenlabs.json` (with source and date) and show as "about"; it publishes none for
  pictures and videos.

`GET /api/models?kind=image|video|sound` answers `{ kind, items, warnings }`. Each item has `id`, `provider`, `name`,
`description`, `price` (`{ amount, unit, currency }` as the provider names the unit), `priceText`, `estimate` (one
1024 x 1024 picture, one 5 second video or sound), `licence`, `tags`, `recommended` and `note`. The shortlist is
`api/src/models/recommended.json`. The list is cached for an hour and refreshed in the background; a provider that
cannot be reached serves its last list, or is left out with a warning.

`POST /api/projects/:id/assets/generate` takes `{ prompt, kind?, model?, use?, seconds?, imageAssetId? }`:

- `kind` is `image` (default) or `video`; `model` a catalogue id (default: the first of the shortlist).
- Pictures: `use` is `reference` (the prompt as written) or `keyframe` (one effect frame on black). Answers 201 with
  the asset, a reference. `use: "texture"` and `kind: "sound"` are refused here: those are made by the AI (below).
- Videos: `seconds` (default 5; models with fixed lengths take the nearest one) and `imageAssetId`, a library picture
  as the start frame. Videos take minutes, so this answers 202 with a job; `GET /api/jobs/:id` reports `queued`,
  `running`, `done` (with the asset) or `failed`. Jobs are stored in `generation_jobs`; the server checks open ones
  every few seconds, so they finish with nobody watching, also after a restart.

Every generated asset stores `model`, `provider`, `costAmount`, `costCurrency` and `costEstimated` (true when the
provider reported no cost and the app's estimate is stored). A model whose cost per generation cannot be worked out
(no price, or a unit like "units" or "1000 tokens") cannot be used, because of the spending guard:
`GENERATION_LIMIT_USD_PER_DAY` (default 5) caps what one user's generations may cost per UTC day, open video jobs
included. Above it the route answers 402. `GET /api/generation/budget` gives today's spending and the limit.

`npm run models:check` prints the live catalogue size per kind and provider and the first lines of each, with the
keys in the environment. It generates nothing.

## Studio screen

`/p/:id/e/:effectId` is the studio (package 5, `app/web/src/studio/`). Its live preview is the Godot web build of
`engine/player.tscn`: run `GODOT=... engine/tools/export_web.sh` once; the dev server serves `engine/build/web/` under
`/player/` and `vite build` copies it to `dist/player/`. Without the build the studio still works and the viewport says
what to run. `npm run e2e` runs the preview checks only when the build exists.

| File | What |
|---|---|
| `player.ts` | The only code that touches the player iframe (`IframePlayer`), `MockPlayer` for tests, the 120 ms graph sender |
| `layout.ts`, `useLayout.ts` | Panel sizes, hidden panels, folded sections, focus mode; stored in `localStorage` under `fx.studio.layout` (versioned) |
| `graph.ts`, `history.ts` | Parameter edits (defaults removed, 6 decimals), timeline snapping, undo with grouping |
| `compose.ts` | Description to effect: `POST /api/projects/:id/effects/compose` with `{ text, target, save: false }`. Shows `plan.fit`, the plan note and the notes; a server without the route gets a labelled sample graph |
| `presence.ts` | Reports what the tab shows (effect, version, unsaved, selected layers, playhead) for the MCP tool `get_open_effect`, and opens or offers a version the AI saved (`docs/mcp.md`, "What the user has open") |
| `mcp/` | The MCP pill, the AI box's MCP mode and the studio request list; `mcpStore.ts` follows `GET /api/mcp/stream` for the whole page (`useMcpStatus`) (`docs/mcp.md`, "MCP in the studio") |

Keys: `1` `2` `3` panels, `F` focus mode, Space play or hold, Home restart, Ctrl+Z / Ctrl+Shift+Z, Ctrl+S save
version. Panel keys do nothing while the cursor is in a text field.

## Hero exemplar gallery

The 78 hero exemplars (`effects/exemplars/`: spec 80a, the new kinds and the style packs) can be browsed as looping clips:
**New effect > Start from a hero exemplar** in the Effects tab, and **Exemplars** in the studio's top bar. Filter by style
(realistic, stylized, style packs) and kind, pick one, pick its look (as made, or any style pack: `docs/style-packs.md`), its colour
(the 12 element palettes and the 5 pack palettes, with the engine's ramp as a swatch) and the character and move it plays on (default: the humanoid
move it was made on; another move retargets it like "Use on another character"). The effects of a place (torch,
campfire, waterfall mist) play with no character and skip that step. In the Effects tab that makes a new
effect; in the studio it becomes the open effect's next version (older versions and the effect's sounds stay; save or
leave unsaved edits first).

The clips ship with the repository in `effects/exemplars/clips/`: a webm (640 x 360, from the graph's own camera) and a
JPEG still per exemplar, and `clips.json` with the hash of the graph each shows. After changing an exemplar run

    GODOT_PATH=/path/to/godot npm run exemplar-clips     # renders the changed ones (about 10 s each); --all for every one

Until then the server renders a changed exemplar's clip on first request (needs `GODOT_PATH` and ffmpeg, one render at
a time) and keeps it in storage; without Godot the gallery shows the exemplar without a clip.

| Route | What |
|---|---|
| `GET /api/exemplars` | `{ items, palettes }`: per exemplar its summary, card, `length`, `impact`, `clip`, `poster` and `clipState` (`ready`, `on_request`, `unavailable`) |
| `GET /api/exemplars/:name/clip`, `/poster` | The looping webm and the still |
| `POST /api/projects/:id/effects/from-exemplar` | `{ exemplar, name?, description?, palette?, moveId? }`: a new effect, its graph as version 1; answers `{ effect, version, exemplar, palette, warnings }` |
| `POST /api/effects/:id/exemplar` | `{ exemplar, palette?, moveId? }`: the exemplar as the next version (MCP `use_exemplar`); answers `{ version, effect, warnings, ... }` |

## Textures, flipbooks and sounds: made by the AI

A picture becomes something the engine can use with the tools in `pipeline/fxpipe` (Python,
`pip install -r pipeline/requirements.txt`). The API runs them as `python -m fxpipe ...` with `PYTHON_PATH`.

Only the AI makes these (spec 13): the MCP tools `make_texture`, `make_flipbook`, `make_sound` and `set_layer_texture`
(`docs/mcp.md`), later the effect agent (package 14). Their REST routes live under `/api/internal/` and answer 403
unless `callerMay(request, 'make_assets')` (`api/src/auth.ts`) says the caller is the AI: today a request with
`Authorization: Bearer <MCP_HTTP_TOKEN>`. Every asset they store has origin `ai`, also the raw pictures they generate
first; each takes an optional `effectId`.

| Route | What |
|---|---|
| `POST /api/internal/projects/:id/assets/:assetId/convert` | `{ as: "texture", kind, vlo?, vhi?, size?, effectId? }`: a new asset of kind `texture` (RGB = ramp value, A = alpha) with `sourceAssetId` set to the picture. Kinds: `glow`, `strip`, `smoke`, `opaque`, `decal`, `crescent` |
| `POST /api/internal/projects/:id/flipbooks` | `source: "paint"` (default): `{ prompt?, kind, mode: "sheet" \| "animate", model?, layout?, seed?, effectId? }` generates first (`fal-ai/nano-banana` draws a grid for `sheet`, `IMAGE_MODEL` one still for `animate`); `{ imageAssetId, kind?, mode?, grid?, effectId? }` uses a stored picture. `source: "render3d"`: `{ kind, seed?, params?, frames?, cell?, name?, effectId? }` renders 3D shapes in Blender (below). Stores an 8 x 8 sheet as kind `flipbook` with an animated WebP at `/api/assets/:id/preview`; answers the asset with `texture: "asset:<id>"`, or 202 with a job when a 3D bake takes longer than 5 seconds |
| `GET /api/internal/flipbook-kinds` | The 3D kinds and every look parameter with its default per kind, range and what it does (`fxpipe bake3d --describe`); `available: false` and the install hint without Blender |
| `POST /api/internal/projects/:id/assets/generate` | As the user's generate plus `effectId`; `use: "texture"` with `textureKind` asks for the kind's form, converts and returns the texture; `kind: "sound"` makes a sound (`seconds` 0.5 to 30). Videos are refused (they are references) |
| `POST /api/internal/projects/:id/textures` | `{ prompt \| sourceAssetId, kind, description, tags, vlo?, vhi?, size?, model?, effectId? }`: a texture (`make_texture`) |
| `POST /api/internal/projects/:id/sounds` | `{ prompt, seconds?, model?, description, tags, effectId? }`: a sound effect |
| `GET /api/internal/projects/:id/assets/find` | `?query=&kind=&tags=a,b&limit=`: the AI assets of the whole project, newest first (`find_assets`), 404 for another user's project |
| `GET /api/internal/assets/:id/view` | The picture of an AI asset for judging it before reuse: a texture on a dark plate, a flipbook as a PNG contact sheet of 8 frames (`view_asset`); makes nothing |
| `POST /api/internal/effects/:id/layer-texture` | `{ layer, assetId, param?, add? }`: puts `asset:<id>` on a layer's texture parameter and saves a new version |

### Reusing assets (spec 24)

Texture, flipbook and sound each carry a `description`, 2 to 8 lower-case `tags` (both required, written by the AI that
makes it) and `madeFrom` (tool, source, prompt, model, kind, seed, params; the server fills it from what the tool
knows). `assets.effect_id` stays "made for"; the table `asset_uses` (asset, effect, first used at) gets a row when a
saved version or `set_layer_texture` points a layer at the asset. An asset counts as used by an effect while that
effect is not deleted and its latest version still names it. Deleting an effect keeps its assets; deleting an AI asset
that another effect uses answers 409 `asset_in_use` with the effects' names. `find_assets` searches the whole project
with Postgres full text (`simple` configuration, word beginnings match; no embeddings) over description, tags and
prompt. The raw pictures a texture was made from are not listed. `GET /api/projects/:id/ai-assets` answers the same
list for the studio (`?query=&kind=&tags=&limit=`), and `GET /api/effects/:id/assets` gains `description`, `tags`,
`madeFrom` and `useCount`. The effect agent has `find_assets` and `view_asset` too; its prompt asks for one search per
need before it makes anything, and a reused asset costs no picture. Migration 0006 fills description, tags and
`made_from` of existing AI assets from their prompt and meta and `asset_uses` from saved versions.

In the studio, under "Made for this effect", the folded section "AI assets in this project" is a read-only list with
thumbnail, description, tags, "used by N effects" and a search field; delete is offered only for assets no effect uses.

### 3D flipbooks (source render3d)

Volumetric bodies that must look solid and stay consistent from frame to frame (explosions, smoke, dust, pillars) are
rendered instead of painted: noise-displaced 3D shapes (a core plus lumps) pop out, cool from white-hot to smoke and
break apart, rendered with Blender's Cycles on the CPU and packed into the same 8 x 8 sheet (`python -m fxpipe bake3d`,
`pipeline/fxpipe/bake3d.py`). No picture is generated: the asset costs 0 and has provider `local`. Kinds: `burst`,
`puff`, `pop`, `cloud`, `dust` and `column` (both anchored at the bottom of their cells), `ring` (seen from above, a
ground sprite: `meta.flipbook.ground` is true). `seed` changes the lump layout; `params` overrides the kind's look
(lumps, core, lump_min, lump_max, spread, grow, heat, breakup, rise, swell, push; ranges are checked). 64 frames at
512 px take 20 to 30 seconds on a 4-core CPU.

Blender is optional: it is the pip module `bpy` (5.2.3, Python 3.13, several hundred MB, no GPU), installed into the
Python of `PYTHON_PATH` with `pip install -r pipeline/requirements-3d.txt`. Without it the route answers 503
`bake3d_unavailable` with that hint, `flipbook-kinds` says `available: false`, and everything else works. Each bake
runs in a child process that is stopped after `BAKE3D_TIMEOUT_S`. A bake that takes longer than 5 seconds becomes a job
on the `generation_jobs` table (kind `flipbook`, provider `local`, cost 0), followed at `GET /api/jobs/:id`; such jobs
do not show in the user's job list. At most `BAKE3D_CONCURRENCY` bakes run at once per server, the rest queue. MCP and
the effect agent wait for the result. The studio shows a rendered flipbook under "Made for this effect" as `3D render`
with its kind and seed.

An effect uses a project texture by naming it `asset:<asset id>` wherever a graph names a texture. The web player gets
the PNG through `fxPlayer.addTexture(name, bytes)` before `load` (`web/src/player-textures.ts`); a headless render
gets a folder of `asset_<id>.png` files in `FX_TEX_DIR` (`writeEffectTextures`).

## The effect agent

With `ANTHROPIC_API_KEY` set, **Generate effect** in the studio (and **Apply** under the viewport with a sentence)
starts the effect agent (spec 14, code in `api/src/agent/`). It is a tool-use loop on the Claude API: the model looks
at the effect's references (pictures, keyframes, frames of the trimmed video), builds a base from the catalogue, paints
textures, flipbooks and sounds, edits layers, renders frames to look at its own result and finishes with a note. The
result is saved as a new version with that note; what it made is listed under "Made for this effect". A cancelled or
failed run keeps what it made and leaves the versions untouched.

A run is a job: `POST /api/effects/:id/generate` answers 202 with it, `GET /api/jobs/:id/events` streams its steps as
server-sent events (`snapshot`, `step`, `cost`, `graph`, `end`), `POST /api/jobs/:id/cancel` stops it. Limits per run:
40 tool calls, 6 pictures, 2 flipbooks, 4 renders and `AGENT_LIMIT_USD_PER_RUN` (model tokens plus the pictures and
sounds of the run). Its token cost counts toward `GENERATION_LIMIT_USD_PER_DAY`. Without a key the route answers 503
and Generate effect builds from the catalogue as before.

`render_frames` renders through the engine with Godot (`GODOT_PATH`) and scores the frames with
`engine/tools/fx_score.py`. With `AGENT_STANDIN=true` a scripted stand-in model and renderer replace both (tests and
the e2e run use it; nothing it makes is a real effect).

## The judge model (spec 60)

A small model that learns from everyone's use which effects are well made and which fit what was asked. It gives two
scores, each 0 to 1 with an uncertainty: **quality** (judged within the effect's own style family, so a good stylized
effect is never compared with a realistic one) and **match** (fits the request: asked style, description, references).
Code: `api/src/judge/` and the Python package `pipeline/fxjudge` (numpy).

**What it learns from.** Thumbs and "Not what I asked for" under a finished agent run, picks on the rating page
`/judge` (admins, `JUDGE_ADMIN_EMAILS`), downloads, keeping or undoing an AI version, and deleting an effect soon after
the AI made it. Each signal stores the style asked for and the style got. The attribution rule: a bad signal on an
effect whose style is not the asked one counts only against match, never against quality, so a good comic effect
rejected after a request for realistic does not teach that comic effects are bad. "Not what I asked for" also counts
only against match. Signals keep a hashed user id only; **Settings** (`/settings`) has the switch to stop them.
On a fresh install, **Import effects** on `/judge` queues renders of the latest version of every effect the admin owns
and of every bundled graph under `effects/` (stylized and realistic), so there are pairs to pick at once. Running it
again adds only what is new, and an import is not a signal. The side panel shows the queue: done, waiting and failed,
the time left from the average render so far, and, when the queue cannot move (no Python with fxjudge, no renderer),
why and the command that fixes it. Pairs show as soon as two renders of one style are made.

**Training.** A background round runs after `JUDGE_RETRAIN_EVERY` new strong signals or once a day when there are new ones, or with
`npm run judge -- train` or **Train now** on `/judge`. Until a version beats chance clearly on the held-out set (a fixed
third of the admin's picks), only the admin's signals train; after that everyone's do, capped at 5 % of a round per
user, and users who keep disagreeing with the admin weigh less. A new version is used only when it is at least as good
on the held-out set, and not more than 2 points worse on any style family with at least 10 held-out pairs. Every version is kept: `npm run judge -- rollback`.

**Where it is used.** `score_render` (MCP, agent, `GET /api/effects/:id/score`); the agent's `save_variant` and
`rank_variants`, with which it can try up to three takes and keep the one that fits the request best, then the best made; the
studio, which now and then asks after a run which of two versions is better (once per effect per browser session,
off in Settings); and the bench report, which shows both scores per brief when `DATA_DIR/judge/current.json` exists.

**Embeddings.** CLIP ViT-B/32 (MIT licence) on the CPU, from the optional `pipeline/requirements-judge.txt` and
`python -m fxjudge fetch --model-dir <DATA_DIR>/judge/clip`. The app does both by itself (packages into its Python,
model files into `JUDGE_MODEL_DIR`) once someone switches sharing on, because the shared library needs CLIP. Without it the judge uses 48 measured picture features
and has no text side. The CLIP path is not verified yet: its model files could not be downloaded where this was built.

**In motion.** After each render the queue also records a short looping clip of it: the effect's length plus 0.3 s at
30 fps on the stage view, VP9 webm about 480 px tall and under about 1 MB (encoded again more strongly when larger; needs
ffmpeg), stored next to the sheet. Older renders get theirs in the background once no render is waiting; the side panel
counts clips done, waiting and failed, and a failed clip never fails its render. On `/judge` the two clips play side by
side from the same start and loop; **R** starts both again, and the five-frame sheets stay below as strips. The model
embeds 16 evenly spaced frames of the clip and 18 numbers over time (brightness curve above the empty stage, when the
peak comes relative to impact, how long it takes to fade). A round fits with and without them and keeps the better one
on the held-out set; the report shows both (`motion.heldOutWith`, `motion.heldOutWithout`).

## The shared asset library

Good textures and flipbooks the AI made for one user can be shared with everyone's generation, so fewer new paid
pictures are made. It is opt-in and conservative.

- **Opt in.** `GET/PATCH /api/me/library` (`{ "contribute": true, "acceptTerms": true }`). Off by default; turning it on
  needs the terms (`terms` in the answer, `LIBRARY_TERMS` in `@fx/shared`) accepted. Turning it off stops new sharing and
  keeps what is shared until it is withdrawn. `PATCH /api/assets/:id/private` (`{ "private": true }`) keeps one AI asset
  out and withdraws it if it is in.
- **What can be shared.** Only AI textures and flipbooks, never uploads, sounds, raw pictures, or anything made from a
  picture the user uploaded. A picture model must be on `app/api/src/library/shareable-models.json` (the licence allows
  commercial reuse; `LIBRARY_MODELS` replaces the list on one server, check a model's terms before adding it). 3D bakes
  and procedural assets need no model.
- **Quality gate.** An asset is good when the judge's quality score for an effect that uses it is at least
  `LIBRARY_QUALITY_THRESHOLD` (0.7), or its effect was exported or kept (the first save after an AI version that does not
  undo it) and neither it nor the effect was deleted for `LIBRARY_HOLD_MINUTES` (60).
- **Dedupe.** The CLIP vector (a flipbook: mean of three frames) of a new asset is compared with every live entry of the
  same kind; at `LIBRARY_DUPLICATE_SIMILARITY` (0.97) the newer one is dropped.
- **Safety check.** Words in the prompt, description and tags (text, logo, face) plus CLIP zero-shot against sentences
  about each; any flag holds the entry as `pending` until an admin approves it. It is a net, not a promise.
- **Privacy.** The owner is stored as a hash (not the judge's), the prompt is kept, the library keeps its own copy of
  the file. `GET /api/me/library/assets` lists what the user shared; `DELETE /api/me/library/assets/:id` (or without the id
  for everything) withdraws: file, prompt, words and vector are deleted and only a tombstone stays. Deleting the asset
  withdraws its entry too. Copies already placed in other projects stay.
- **Admins** (`JUDGE_ADMIN_EMAILS`): `GET /api/admin/library?status=`, `PATCH /api/admin/library/:id`
  (`{ "action": "approve" | "remove" }`).
- **Reuse.** `make_texture` and `make_flipbook` (paint, from a prompt) look in the library before they pay for a picture:
  the words of the asset's description and tags are embedded with CLIP and compared with the shared pictures' vectors
  (same texture or flipbook kind, at `LIBRARY_REUSE_SIMILARITY`, default 0.28; CLIP puts a fitting caption at about
  0.25 to 0.33, tune it on real data). A hit is copied into the project (`madeFrom.tool` `global_library`, no cost, never
  shared again) and the answer carries `reuse` with the similarity and what it saved; `fresh: true` skips it. `find_assets`
  (`source` `global`, and last in `all` when a query is given) lists entries as `global:<uuid>`, `view_asset` shows them and
  `POST /api/internal/projects/:id/shared-assets` (`use_shared_asset`) copies one. Reuse is open to every user, whether or
  not they share. The search compares the vectors in memory, fine for thousands of entries; a vector index is the next
  step beyond that.
- **Savings.** Each reuse writes `library_savings` (user, entry, price of the picture not made). `GET /api/me/library/savings`
  is the user's total, `GET /api/library/stats` the overall one with counts only. Paid generation keeps its per-user daily
  guard (`GENERATION_LIMIT_USD_PER_DAY`, default 5); a reuse costs nothing.
- It needs CLIP embeddings (`JUDGE_EMBEDDER` not `off` or `basic`); `GET /api/me/library` says `available: false` and why
  otherwise. The server runs the sharing job every `LIBRARY_TICK_MS` (30000).

## Environment variables

All optional in development. `.env.example` lists them; put values in `.env` at the repository root (not committed)
or in the environment.

| Variable | Default | What |
|---|---|---|
| `DATABASE_URL` | empty | Postgres connection string. Empty: PGlite in `DATA_DIR/db`. Same schema and migrations for both. |
| `DATA_DIR` | `app/.data` | PGlite, local storage and temporary uploads |
| `HOST`, `PORT` | `127.0.0.1`, `3001` | Where the API listens |
| `API_PORT`, `WEB_PORT` | `3001`, `5173` | Ports `npm run dev` uses |
| `STORAGE_DRIVER` | `local` | `local` or `s3` |
| `STORAGE_URL_SECRET` | random per start | Signs links to local files |
| `S3_BUCKET`, `S3_REGION` | | Bucket and region for `s3` |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | | For S3-compatible stores (R2, MinIO) |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | | Credentials; without them the usual AWS credential chain applies |
| `FFMPEG_PATH`, `FFPROBE_PATH` | `ffmpeg`, `ffprobe` | Video tools |
| `LOG_REQUESTS` | `false` | Log every request |
| `GODOT_PATH` | `godot` | Godot 4.7 program; text to effect runs the engine's composer with it |
| `ENGINE_DIR` | `engine` | The Godot project |
| `ANTHROPIC_API_KEY` | empty | Key for the effect agent and the model that reads effect descriptions. Empty: no agent, keyword matching only |
| `FX_ANTHROPIC_API_KEY` | empty | The same key under another name, for hosts that keep `ANTHROPIC_API_KEY` for their own tooling; it wins when both are set and goes to `FX_ANTHROPIC_BASE_URL` (default the public API), never to the host's `ANTHROPIC_BASE_URL` |
| `AGENT_MODEL` | `claude-opus-5-5` | Model of the effect agent |
| `AGENT_LIMIT_USD_PER_RUN` | `1.50` | What one agent run may cost, in USD |
| `AGENT_STANDIN` | `false` | `true`: the agent runs a scripted stand-in model and renderer (no key, no cost) |
| `AGENT_STANDIN_DELAY_MS` | `0` | Wait before each stand-in answer |
| `FAL_KEY` | empty | fal.ai key for pictures and videos (`FAL_AI_KEY` is read too). Without it and `ELEVENLABS_API_KEY` the generate route answers 503 |
| `ELEVENLABS_API_KEY` | empty | ElevenLabs key for sound effects (and pictures and videos on a Pro plan) |
| `GENERATION_LIMIT_USD_PER_DAY` | `5` | Spending guard: what one user's generations may cost per UTC day, in USD |
| `PYTHON_PATH` | `python3` | Python with `pipeline/requirements.txt` installed, for textures and flipbooks (and `pipeline/requirements-3d.txt` for 3D flipbooks) |
| `PIPELINE_DIR` | `pipeline` | Folder that holds the `fxpipe` package |
| `BAKE3D_CONCURRENCY` | `2` | 3D flipbook bakes at once per server; more queue |
| `BAKE3D_TIMEOUT_S` | `120` | Seconds before a 3D flipbook bake is stopped (the job fails with that message) |
| `COMPOSE_MODEL` | `claude-opus-5-5` | Model that reads descriptions. Set it to an empty value to force keyword matching |
| `APP_URL` | `http://127.0.0.1:5173` | Where the web app runs; MCP results link there |
| `MCP_HTTP_TOKEN` | empty | Turns on MCP over HTTP at `/mcp` (Bearer token). Empty: `/mcp` answers 404 |
| `MCP_LINK` | on | `off`: `npm run dev` writes no MCP link file, so `npm run mcp` opens the data itself instead of passing through to the API (`docs/mcp.md`) |
| `IMPORT_IMAGE_DIRS` | empty | `import_image` over stdio: the folders a `path` may point into, separated like `PATH`. Empty: any picture the server's user can read. Over HTTP paths are always off |
| `IMPORT_IMAGE_URLS` | on | `off` stops `import_image` from fetching URLs (public https only otherwise) |
| `JUDGE_ADMIN_EMAILS` | empty | Who may open the judge's rating page `/judge` (comma list). Empty: the local development user |
| `JUDGE_EMBEDDER` | `auto` | Embeddings for the judge (spec 60): `auto` (CLIP when installed, else measured features), `clip`, `basic` or `off` |
| `JUDGE_MODEL_DIR` | `DATA_DIR/judge/clip` | The CLIP model files (`python -m fxjudge fetch --model-dir ...`) |
| `JUDGE_PYTHON_PATH` | `PYTHON_PATH` | A Python with numpy for `fxjudge`, when `PYTHON_PATH` is not one |
| `JUDGE_TICK_MS` | `10000` | How often the server looks for renders to embed and for a due training round |
| `JUDGE_RETRAIN_EVERY` | `300` | A training round after this many new strong signals (picks, ratings), or nightly when there are new ones |
| `LIBRARY_MODELS` | `shareable-models.json` | Picture model ids (comma list) whose output may be shared in the global library |
| `LIBRARY_HOLD_MINUTES` | `60` | How long an exported or kept asset must stay before it is shared |
| `LIBRARY_QUALITY_THRESHOLD` | `0.7` | The judge's quality score that makes an asset good by itself |
| `LIBRARY_DUPLICATE_SIMILARITY` | `0.97` | CLIP similarity at which a new asset counts as a duplicate |
| `LIBRARY_REUSE_SIMILARITY` | `0.28` | CLIP similarity of a request's words and a shared picture at which it is reused |
| `LIBRARY_TICK_MS` | `30000` | How often the sharing job runs |
| `JUDGE_CONCURRENCY` | 2 on 4 or more cores, else 1 | How many renders the judge's embeddings job makes at once |

## Layout

| Path | What |
|---|---|
| `shared/src/fxgraph.ts` | Zod schema for effect graph files, checked against `effects/schema/layers.json` |
| `shared/src/index.ts` | Types and input schemas both sides use, upload limits |
| `api/src/tools/` | Everything the API does, as functions of `(user, input)`. Routes and the MCP server wrap them |
| `mcp/src/` | The MCP server (`docs/mcp.md`): tool list in `server.ts`, stdio in `stdio.ts` (passes through to the running API with `bridge.ts`), HTTP sessions at `/mcp` in `http.ts` |
| `api/src/mcp/` | MCP in the studio (spec 94a): presence of the clients, the local link file, studio requests run by sampling |
| `api/src/app.ts` | Fastify routes under `/api`, error shape `{ "error": { "code", "message" } }` |
| `api/src/auth.ts` | `currentUser(request)`: the one place real sign-in replaces |
| `api/src/db/` | Drizzle schema and connection (PGlite or Postgres); migrations in `api/drizzle/` |
| `api/src/compose/` | Text to effect: the catalogue, the model planner, the keyword planner, the engine run |
| `api/src/imagegen/` | The prompt styles of picture generation |
| `api/src/models/` | Generation providers (fal.ai, ElevenLabs) behind one interface, the model catalogue with prices, the shortlist, cost estimates |
| `api/src/tools/generation.ts` | Generating, video jobs and the spending guard |
| `api/src/pipeline/` | Runs the Python texture and flipbook tools (`pipeline/fxpipe`) |
| `api/src/storage/` | The `Storage` interface, a local folder and an S3-compatible implementation |
| `api/src/media.ts` | File type from the first bytes, thumbnails (sharp), ffprobe and poster frames |
| `web/src/` | React app: `pages/` for the screens, `components/` for the shell, dialogs and menus, `tokens.css` for the design tokens, `icons.tsx` for all icons, `product.ts` for the product name |
| `e2e/` | Playwright checks |
| `fixtures/` | Small pictures and videos for the tests |

## API

| Route | What |
|---|---|
| `GET/POST /api/projects` | List (`?archived=true` includes archived ones), create `{ name }` |
| `GET/PATCH/DELETE /api/projects/:id` | Read, change `{ name?, archived? }`, archive |
| `GET /api/projects/:id/assets?kind=&origin=` | Library, optionally one kind. `origin` is `user` (references, the default) or `ai` |
| `POST /api/projects/:id/assets` | Upload of a reference, multipart field `file`; `?kind=keyframe` for pictures (`texture` is refused). 201 new, 200 when the same file is already there |
| `GET/DELETE /api/assets/:id` | Read, soft delete |
| `PATCH /api/assets/:id/character` | A character's bone mapping, loops and animation events `{ mapping?: { anchor: bone }, loop?: { animation: bool }, events?: { animation: { event: seconds } } }` (docs/fxgraph-0.2.md, section 7); a mapping must name existing bones and every required anchor |
| `GET /api/projects/:id/characters` | The project's characters (spec 50): the humanoid and "No character" first, then uploaded ones, with move and effect counts |
| `GET /api/characters/:id` | One character with its moves: name, animation, role, length, loop, measured events and phases, effect count |
| `GET /api/moves/:id/analysis?from=&to=&tracks=` | The engine's measurement of a move: events with confidence, phases, shape (arc, reach, fast window, ground contacts). Tracks of every anchor only for a window (`from`/`to` in seconds) or with `tracks=true`. An uploaded character is measured on first use (503 without Godot) |
| `GET /api/characters/:id/turntable` | The turntable picture of an uploaded character: 8 views side by side, PNG (rendered by `engine/tools/turntable.gd` after the upload; 404 until then). The humanoid's ships with the web app |
| `PATCH /api/moves/:id/events` | Event times set by hand `{ events: { contact: 0.52, windup: null } }`: they win over the measurement in the move's events and phases and in effects made for it from then on; null takes one back |
| `POST /api/characters/:id/analyse` | Measures an uploaded character's moves now (done after an upload in the background) |
| `GET /api/models?kind=` | Generation models with prices: `image`, `video` or `sound` |
| `POST /api/projects/:id/assets/generate` | Generate a picture or sound (201, the asset) or a video (202, a job) |
| `GET /api/jobs/:id`, `GET /api/projects/:id/jobs` | One video job or agent run, the project's last 20 video jobs |
| `GET /api/agent` | Whether the effect agent is set up, its model and the limit per run |
| `POST /api/effects/:id/generate` | Starts the effect agent `{ task? }` (202, the run); 503 without a key, 409 while one runs |
| `GET /api/effects/:id/runs` | The effect's agent runs, newest first |
| `GET /api/jobs/:id/events`, `POST /api/jobs/:id/cancel` | A run's steps as server-sent events; cancel it |
| `GET /api/generation/budget` | Today's generation spending and the daily limit |
| `GET /api/assets/:id/file`, `/thumb` | The file (byte ranges supported) and its 320 px WebP thumbnail or poster |
| `GET/POST /api/projects/:id/effects` | List, create `{ name, graph, stylePack?, target?, note?, moveId? }`; with a `moveId` the effect is made for that move (stage, impact, length, phases and trail times from its measurement) |
| `POST /api/projects/:id/effects/import` | An effect graph file (multipart) or JSON body becomes an effect with version 1 |
| `GET/PATCH/DELETE /api/effects/:id` | Read, rename `{ name }`, soft delete |
| `GET/POST /api/effects/:id/versions` | List, add `{ graph, note? }` |
| `GET /api/effects/:id/versions/:number` | One version; `latest` for the newest |
| `PUT/DELETE /api/studio/tabs/:tab` | A studio tab reports what it shows (`StudioState` in `@fx/shared`) or closes; the answer names the newest version of the effect and whether this tab, another tab or the AI saved it |
| `GET /api/studio/open` | What `get_open_effect` answers: the effect open in the studio tab the user changed something in last |
| `GET /api/mcp/status` | Which MCP clients are connected and what they do (`McpStatus` in `@fx/shared`, spec 94a) |
| `GET /api/mcp/stream` | The same, live (server-sent events), plus every studio request change |
| `POST /api/mcp/ping` | Test connection: a ping round trip to every connected client with an open event stream |
| `POST /api/mcp/presence` | Heartbeat of an MCP server on stdio that runs on its own (MCP token or the local link token) |
| `GET/POST /api/effects/:id/requests` | Studio requests for the MCP client: the effect's list, or a new one (`{ text }`) |
| `POST /api/requests/:id/cancel` | Cancel an open studio request |
| `GET/PUT /api/effects/:id/references` | The effect's description and references. PUT `{ description?, references?: [{ assetId, role: style \| motion \| keyframe, time?, note?, startS?, endS? }] }` replaces what is sent; the list order is the order per role. Only references (origin `user`) of the project; `style` and `keyframe` take pictures, `motion` a video (`startS`/`endS`: the part that matters), `time` (0..1) only keyframes |
| `GET /api/effects/:id/assets` | What the AI made for the effect plus what its latest version uses as a texture: `{ assets, usedBy: { assetId: [layer numbers] } }` |
| `POST /api/effects/:id/edits` | Layer edits `{ edits: [{ op: set/add/remove/move, ... }], note? }` on the latest version, saved as a new one |
| `GET /api/effects/:id/move-analysis?from=&to=` | The measured motion of the effect's move as the agent reads it: events, phases, shape facts and slash sprite settings, no arc points; tracks only for a window |
| `GET /api/effects/:id/stage-options` | What the preview stage can show (roles, characters with moves and events, backdrops, anchors) and what the latest version shows now (docs/fxgraph-0.2.md, section 3) |
| `PATCH /api/effects/:id/stage` | `{ role?, performer?, target?, backdrop?, ground?, note? }` on the latest version, saved as a new version; null goes back to Automatic. A user character's slot keeps its animation's events so the file plays the same without the asset |

Rows of another user answer 404, never 403. Deleting is soft everywhere (`deleted_at`, `archived_at`).

Characters (spec 50): every project has the humanoid (today's mannequin, its ten moves) and "No character" (one move,
"No animation", for effects without a body). An uploaded .glb becomes a character with one move per animation; deleting
the file archives it. Every effect belongs to a character and a move: new ones by their stage (the performer's move,
the target's for a hit), a copy keeps the original's. Opening a database brings older ones up to date (default
characters, a character per uploaded .glb, every effect assigned), then does nothing more. Moves are measured by
`engine/tools/analyse_move.gd` (the humanoid's result is `effects/schema/humanoid_moves.json`); a mapping or events
changed in the Library forget the measurement, and it is taken again on the next use.

An effect made for a move (`moveId` on create) starts cut to it (`graphForMove` in `shared/src/motion.ts`): the
role from the move, the move in the performer slot (the target's for a hit move) at time 0 with its measured events,
`impact` at the measured contact (or release), `length` and `phases` from the move. A trail on `weapon_tip` without
its own `start`, `life` or `start_at` runs over the move's fast window, also when it is added later by an edit or the
agent. The agent reads the move with `get_move_analysis` and its prompt says how to place layers on it.

An effect made without a move (`compose_effect`, the bench, "New effect" without one) is set on the humanoid move
its role and words name (`pickMove` in `shared/src/motion.ts`): a strike goes to strike_light, a heavy one (heavy
type or class, power 3, words like slam) to strike_heavy, a spin to strike_spin, a shot to shoot, a cast to cast, a
block to block; the target takes hit_heavy or hit_light by strength. A role from the file or the archetype stays; a
graph with only the fallback role takes the role of the first move its words name. An empty graph is cut to the move
as with `moveId`; a composed one keeps its times and the stage syncs the move's contact to its impact. The answer's
`picked` (`move` in compose_effect) says which move and why; null leaves the stage's own choice.

Screens (spec 50, section 4): the project page opens on **Characters**, a grid of the characters with their turntable
pictures (they turn while the pointer is over the card) and their numbers of moves and effects; "Add character"
uploads a .glb like the Library. The character page (`/p/:id/c/:characterId`) lists the moves, plays the selected one
on the stage seen from the side with the weapon tip's measured arc as a thin line (toggle "Arc") and a dot per event,
and shows the events as markers under it: drag one (or move it with the arrow keys) to correct it, double-click a
corrected one to go back to the measurement. On the right are the effects of the move and "New effect for this
move". The studio's top bar shows the character and the move; its Stage section shows them read-only with a Change
link. The Effects tab has Character and Move columns and a filter by character. The player draws the arc and the dots
with `fxPlayer.setGuide({ lines, markers })` (engine/player.gd); a player build without it shows the move without them.

"Use on another character" (an effect's menu on the character page; `POST /api/effects/:id/retarget` with `moveId`,
MCP `retarget_effect`) copies the latest version onto another character's move of the project as a new effect
(`retargetGraph` in `shared/src/motion.ts`); the original stays. Anchors carry over by name. Stage, length, phases and
`impact` come from the new move as for a new effect, so impact sits on its contact (or release). Plain times (layer
start and end, sounds, camera keys) go through a time warp that is linear between the events both moves have, so what
sat on the old contact sits on the new one; `start_at` times follow the new events by themselves. A `weapon_tip`
trail that ran over the old fast window runs over the new one. Sizes scale with the reach ratio of the two moves
through the graph's `scale`, which scales layer sizes and offsets but not anchors. The answer lists weapon anchors the
character has no bone for; the stage stands in for them (the tip half a metre past the right hand), and the dialog
says so before the new effect opens. engine/tools/test_motion.gd plays `effects/schema/retarget_fixture.json`, a
strike_heavy effect used on test_slow.glb's slower attack_overhead, and checks impact at its contact and the trail
on its weapon tip within 1 cm at three held times.

Uploads: PNG, JPEG and WebP up to 25 MB, MP4, WebM and MOV up to 200 MB, .glb characters up to 40 MB, recognised by
their first bytes. A character is read without being loaded and refused over a limit (100 000 triangles, 120 bones,
20 animations, 8 materials, no Draco or meshopt compression); its bones are mapped to the anchors from VRM data,
Rigify or bone names, and the Library asks for the anchors it could not map. The API
streams each upload to a temporary file while hashing it, so no file is held in memory as a whole.
