# MCP server

An outside agent (Claude Code, Claude Desktop, any MCP client) connects to the app over the Model Context Protocol and
makes, changes and reads effects with the same functions the web app uses. The agent understands the user's wish, so
this path needs no model key inside the app.

The server lives in `app/mcp/`. Every tool calls one function from `app/api/src/tools/`; nothing is implemented only
in the MCP layer. It acts for the same user as the API (today the local development user `dev@local`).

## Start it

From the repository root, after `npm install`:

    npm run mcp

That starts the server on stdio against the local database and storage, with the same configuration as the API
(`.env`, `DATA_DIR`, `DATABASE_URL`, `GODOT_PATH`, `FAL_KEY`, ...). You normally do not run it by hand: the agent
starts it. Keep `npm run dev` running: it writes a link file (`DATA_DIR/mcp-link.json`, the API's address and a
local token, readable by your user only), and `npm run mcp` then passes stdio straight through to the API's `/mcp`
(a bridge in `app/mcp/src/bridge.ts`). Only the API opens the database, so PGlite is fine, and the studio sees the
client at once (see "MCP in the studio"). Without a running API, `npm run mcp` opens the data itself as before and
reports to the API by heartbeat once it is up. `MCP_LINK=off` (on the API) turns the link off; `FX_MCP_DIRECT=1`
(on the MCP server) ignores it.

Effects are composed by the engine, so `GODOT_PATH` must point at Godot 4.7. Results link to the web app at `APP_URL`
(default `http://127.0.0.1:5173`); start it with `npm run dev` to open them.

### Claude Code

From the repository root (replace the path):

    claude mcp add pyronudge -- npm run mcp --silent --prefix /path/to/pyronudge

or put this in `.mcp.json` at the root of the project you work in:

```json
{
  "mcpServers": {
    "pyronudge": {
      "command": "npm",
      "args": ["run", "mcp", "--silent", "--prefix", "/path/to/pyronudge"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

Check it with `claude mcp list`, or `/mcp` inside a session.

### Claude Desktop

Settings → Developer → Edit Config opens `claude_desktop_config.json`. Add:

```json
{
  "mcpServers": {
    "pyronudge": {
      "command": "npm",
      "args": ["run", "mcp", "--silent", "--prefix", "/path/to/pyronudge"],
      "env": { "GODOT_PATH": "/path/to/godot" }
    }
  }
}
```

Restart Claude Desktop. On Windows use `npm.cmd` as the command and a path like `C:\\path\\to\\pyronudge`.
If Claude Desktop does not find `npm`, give its full path (`which npm`).

### Over HTTP

The API also serves MCP over Streamable HTTP at `/mcp`, with sessions (`Mcp-Session-Id`): a client that opens the
event stream (`GET /mcp`) can be pinged from the studio and can run requests hands-free (sampling). A request without
a session is still answered statelessly. It is off for other machines until `MCP_HTTP_TOKEN` is set; then every
request needs `Authorization: Bearer <token>`, and without the variable `/mcp` answers 404 (apart from the local
link above, which only answers on the loopback address with its own token). Until accounts exist (package 15) every
caller with the token acts as the development user.

    MCP_HTTP_TOKEN=some-long-random-string npm run dev
    claude mcp add --transport http pyronudge http://127.0.0.1:3001/mcp --header "Authorization: Bearer some-long-random-string"

## Tools

Results are compact JSON on the first line; tools that change something add a link to the web app on the next line.
Layers are numbered from 0.

| Tool | What |
|---|---|
| `get_open_effect` | What the user has open in the studio right now: project, effect, the saved version their work is based on, `unsaved`, `viewingVersion` (an older version open read-only), the selected layers (`index` from 0, `type`, `name`), `playhead` in seconds and `playing`, a link, and `otherTabs`. `open: false` when no studio tab reported in the last three minutes (then the last effect seen, to confirm with the user). Call it first when the user says "this effect" or names none. See "What the user has open" below |
| `get_playbook` | The playbook the effect agent inside the app works by, with this server's tool names (see "Works like the in-app agent" below); `parts` for single sections |
| `view_reference` | One reference of an effect in full, by its number from 1 in `get_effect_references`' order: a picture at full size, a keyframe with its time, or up to 12 frames of a video's marked part with their times (the agent's `view_reference`) |
| `rank_variants` | Two to four saved versions as variants, rendered and ranked by the judge (match first, then quality); the best becomes the latest version, with its frames. Build them from one base with `update_effect_layers` `fromVersion`. `available: false` without a trained judge |
| `finish_effect` | The end of the work: the timing checks on the latest version (a failing check holds it back unless `force`), then the version saved again with the note to the user (the agent's `finish`). A version only seen from the game camera and the three-quarter view (both from above the same side) is held back once with a grid from `three_quarter`, `side` and `top`; the next call saves. An effect over the perf budget of its style (`measure_perf`) is held back once with the advice; the next call (or `force`) saves |
| `plan_parts` | The planning step for a brief with several things in it: the brief split into parts, each mapped to the layers and engine features that build it, how well (`direct`, `approximate` with what the stand-in lacks, `none`), the views that check it and the parts nothing names (`app/api/src/agent/parts.ts`). Free, reads words only |
| `list_projects` | Projects with id, name, number of effects and assets |
| `create_project` | A new empty project |
| `list_effects` | Effects in a project: id, name, latest version |
| `get_effect` | One effect with the graph of its latest version |
| `list_effect_versions` | Version numbers, notes and times, newest first |
| `get_effect_catalogue` | What the composer can build: effect types, colour families, number ranges; and the 24 hero exemplars (`exemplars`). With `request` (the user's words) and optionally `style`, `nearest` names the three closest exemplars with `why`, `score`, the `palette` the words ask for and the exemplar's card (spec 80a) |
| `use_exemplar` | Starts an effect from a hero exemplar, saved as its next version: its layers, timing, stage (the humanoid move it is made on) and camera, with the effect's name and sounds. Without `exemplar` the nearest to `request` (default the effect's description and name); the palette follows the colour the words name or `palette`; with `moveId` (from `list_moves`) it is set up on that move as `retarget_effect` would, and the effect moves to it. The answer says which exemplar and why, and carries its card (and `warnings` for anchors the character has no bone for). In another element than the exemplar's, its element kit (`effects/elements/`) swaps and adds layers, so an icy slam gets ice shards and a frost mark; `kit: false` only recolours ; `stylePack` puts it in a style pack (the words can ask for one too) |
| `apply_style_pack` | Puts the effect's latest version in a style pack (`anime`, `painterly`, `pixel`, `scifi_hologram`, `dark_fantasy`; listed by `get_effect_catalogue` as `stylePacks`), saved as the next version: the pack's grade, palette (or `palette`), shading ramp, backdrop and `stylize` pass with its outline rule. A second call switches packs. How the packs are made: `docs/style-packs.md` |
| `remix_effect` | Changes the latest version as asked in words ("icier", "bigger and faster", "more debris, less screen shake", "on the dash move" with `moveId`) and makes three directions: close, bold, and the element's other sub-style (blizzard for frost, smouldering for fire). An element brings its kit: particle shapes, simulated flipbooks, a ground mark, swaps of dust and rocks, light and sound cues. Ranked by the judge where a model is trained, else by the rules; the best (or `direction`) is saved as the next version. The answer lists all three with what each did and the sound cues for `make_sound` / `auto_sound`. Also `POST /api/effects/:id/remix` |
| `compose_effect` | An effect from catalogue choices (type, colour family, weight, power, weapon, size, seed, name): with `projectId` a new effect, saved as version 1; with `effectId` the next version of that effect, which keeps its stage and sounds. `move` says which humanoid move it is set on and why (null: the stage's own choice for its role); with `effectId` the answer also says what the stage shows (`stage`: role, why, what it shows) |
| `get_layer_schema` | Every parameter per layer type: value type and default (all types, or one) |
| `save_effect_version` | A whole edited graph as the next version. Problems come back per layer and parameter |
| `update_effect_layers` | Small edits on the latest version, saved as a new version: `set` a parameter (null: back to the default), `add`, `remove`, `move` a layer. `graph` sets fields of the whole effect: `length`, `impact`, `palette` (a catalogue element), `scale`, `name`, and `shift` (seconds, moves impact, length and every plain layer start; layers on an event keep following it). The answer lists the `changed` layers and the `graph` fields. `fromVersion` edits an earlier version instead (with no edits it brings that version back). `render: true` adds the new version's strip and its timing checks that are not ok (what `render_clip` shows) to the answer; `use_exemplar` and `remix_effect` take it too |
| `get_stage_options` | The preview stage of an effect: roles with what each shows, the characters (`default:fighter`, `default:target`, `none`, the project's own as `asset:<id>`) with their moves and event times, backdrops, the anchors layers can sit on, and what the effect shows now and why |
| `set_stage` | Sets `role`, `performer` / `target` (`character`, `animation`, `start`, `speed`, `position`, `facing`) and `backdrop` on the latest version, saved as a new version; null goes back to Automatic, a move the character does not have is refused with the list of its moves |
| `list_characters` | The characters of a project: the humanoid (`default:humanoid`) and "none" (`default:none`) first, then uploaded ones (`asset:<id>`), with move and effect counts |
| `list_moves` | The moves of one character: role, length, loop, measured events and phases, effect count |
| `get_move_analysis` | What the engine measured on a move (`moveId`), or on the move an effect is made for (`effectId`): events with confidence, phases, shape facts (fast window, swing anchor, reach, the arc's plane and direction) and slash sprite settings (`spin_deg`, `polar`, `polar_span`, `polar_flip`); `from`/`to` add the anchors' tracks of that window |
| `retarget_effect` | "Use on another character": a new effect from an effect's latest version on another character's move (`moveId`) of the same project. Anchors carry over by name, `impact` goes to the new move's contact (or release), layer times move with its events, a `weapon_tip` trail runs over its fast window, sizes scale with the reach ratio (`scale`); `warnings` names anchors the character has no bone for. The original stays |
| `rename_effect` | New name |
| `delete_effect` | Removes the effect (soft delete) |
| `list_assets` | The library of a project: references (`origin: "user"`, default) or what was made (`origin: "ai"`), optionally one kind |
| `get_asset` | One picture or video: its 320 px thumbnail as an image, plus details |
| `generate_image` | One reference picture from a prompt (`use`: reference or keyframe) into the library. Needs an image key (`FAL_KEY`, `GEMINI_API_KEY` or `OPENAI_API_KEY`) |
| `get_texture_brief` | The form a picture must have for a texture kind (`glow`, `strip`, `smoke`, `opaque`, `decal`, `crescent`) or a paint flipbook kind (`burst`, `puff`, `flame`, `magic`, `splash`; `mode`, `layout`): canvas, flat background colour and why, greyscale rule, the element, what to avoid, the grid, what it converts to, a `prompt_template` and an example; with `subject` the filled `prompt`. For your own image model. Free |
| `import_image` | A PNG, JPEG or WebP into the project as an AI picture (for `effectId`), from `base64`, a public `https` `url`, or a `path` (stdio only). `prompt` and `model` are kept with it; no cost. With `textureKind` or `flipbookKind` (+ `mode`, `grid`) it is converted in the same call (then `description` and `tags`) |
| `edit_texture` | A new texture from a project texture (asset id) or a library texture (`lib_` name); the original stays. `edits`, free and in order: `thicker`, `thinner` (`px`), `soften` (`px`), `harden`, `contrast` (`amount`), `levels` (`vlo`, `vhi`), `warp` (`amount`, `scale`, `seed`), `erode` (`amount`, `scale`, `seed`), `crop` (`margin`), `tileable`, `polar` (`inner`), `flip` (`axis`), `rotate` (`deg`), `scale` (`factor`). `prompt` (paid, one picture, needs an image key) first asks an image edit model to repaint it (`model`: `fal-ai/nano-banana/edit` default with a fal key, `fal-ai/nano-banana-pro/edit`, `fal-ai/flux-pro/kontext`; or a Gemini or OpenAI picture model such as `gemini-api/gemini-nano-banana-2.1`, the default without a fal key); the result is converted in the texture's kind. Needs `description` and `tags` |
| `get_effect_references` | What the user wants: the effect's description and attached pictures, videos (with trim) and keyframes (in order, with time), each with its note; picture thumbnails as images |
| `list_effect_assets` | The textures, flipbooks and sounds made for an effect (or used by its latest version), with the layers that use each, how many effects use it (`usedByEffects`), description and tags |
| `find_assets` | The AI assets of a whole project, newest first, then the bundled library: `query` (words and word beginnings in description, tags and prompt), `kind` (`texture`, `flipbook`, `sound`), `tags` (all of them), `source` (`all`, `project`, `library`, `global`), `style` (`realistic`, `stylized`; library entries), `limit`. Each result has `texture` (`asset:<id>`, or the plain `lib_` name of a library entry, with `library: true` and `styles`), size or length, `grid` and `frames` (flipbooks), `description`, `tags`, `madeFrom`, `useCount` and a thumbnail link. With a `query`, entries other users shared come last (`global: true`, `id` `global:<uuid>`, `texture: null`, `similarity` to your words; `source: "global"` lists only those). Use it before making anything |
| `use_shared_asset` | Copies a shared entry (`globalId`: `global:<uuid>` from `find_assets`) into the project for an effect as an AI asset of its own (free, no picture is generated) and returns it with `reuse` (what it saved); then `set_layer_texture`. The copy is never shared again |
| `view_asset` | An AI asset, a library entry (`lib_` name) or a shared entry (`global:<uuid>`) as a picture to judge before reusing it: a texture on a dark plate, a flipbook as a contact sheet of 8 numbered frames. Makes nothing and costs nothing; sounds have no picture |
| `make_texture` | A texture for an effect: from a prompt (generated in the kind's form, then converted) or from a stored picture (`sourceAssetId`). From a prompt it first looks in the shared library: a close match is copied instead of a new paid picture and the answer carries `reuse` (`reused`, `globalAssetId`, `similarity`, `savedUsd`, `message`); `fresh: true` skips this. Needs `description` and `tags` |
| `make_flipbook` | An 8 x 8 flipbook for an effect. `source: "render3d"`: animated 3D shapes rendered in Blender, for volumetric bodies that must look solid and consistent (explosions, smoke, dust, pillars); `kind`, `seed`, `params`; no cost, 10 to 60 seconds. `source: "paint"` (default): for hand-drawn bursts, splashes and magic shapes, from a prompt (`sheet` or `animate`) or a stored picture. Needs `description` and `tags`. Returns the asset and a line with `texture`, `grid`, `frames` (render3d also `anchor` and `ground`) |
| `describe_flipbook_kinds` | The render3d kinds and every look parameter with its default per kind, range and what it does; `available: false` with the install hint when the server has no Blender |
| `make_sim_flipbook` | A flipbook simulated on the server (spec 92d, free): `kind` fire_body, explosion, smoke_puff, dust, wisp or splash, `style` realistic or toon, `seed`, `params` (the simulation's own), `grid`, `frames`, `cell`. Stored with its motion-vector and normal sheets (`asset:<id>_mv`, `asset:<id>_n` for the engine). Needs `description` and `tags` |
| `describe_sim_kinds` | The kinds, styles and every simulation parameter of `make_sim_flipbook` with its range |
| `make_shader` | A shader code snippet for an effect (spec 92d, `docs/shader-code.md`): `vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p)`, checked, compiled in the engine and drawn at three moments of its life. Answers the preview, or `made: false` with the compile errors. Use it as `asset:<id>` in a shader layer's `code` or a material's `code.shader`. Needs `description` and `tags` |
| `make_mesh` | A procedural mesh from a recipe (spec 92d, `docs/make-mesh.md`): parts (primitives, lathe, sweep, extrude) with booleans, deform steps, fracture, shading, size. Stored as .glb with a preview from four sides; use it as `asset:<id>` in a mesh layer's or a debris layer's `glb`. Needs `description` and `tags` |
| `measure_perf` | What a version costs to play (spec 92d, `docs/perf-budgets.md`): particles, draw calls, overdraw, fill, script time, lights, checked against the budget of its style and class, with advice per costly layer. `web: true` adds the web player's frame time |
| `make_sound` | A sound effect for an effect from a description; with `cue` the prompt is built from the cue type (`docs/sound.md`). Needs `description` and `tags`, and `ELEVENLABS_API_KEY` |
| `import_sound` | A WAV or MP3 the caller made with its own sound model into the project as an AI sound (for `effectId`), from `base64`, a public `https` `url`, or a `path` (stdio only); trimmed and normalised like a made sound, no cost. Needs `description` and `tags`; with `cue` it is tagged with that cue type, so `auto_sound` uses it |
| `get_sound_cues` | The engine's sound cues of an effect and the sounds it places now (`automatic` while it places none) |
| `set_sounds` | Writes the `sounds` list (at most 12: `asset:<id>` sounds of the project or `lib:<cue type>` starter sounds) as a new version |
| `auto_sound` | Cues, then one sound per cue type: a project sound of that type, else the free starter library's (`lib:<type>`); with `generate: true` a new one from the sound model first (at most 6, inside `budgetUsd`). Placed and saved; every pick says its `source` (`project`, `library`, `made`) |
| `set_layer_texture` | Puts a texture or flipbook on a layer (`asset:<id>`, or a library entry by its `lib_` name, which also sets a flipbook's `grid` and `frames` on a sprite) and saves a new version |
| `score_render` | The judge model's scores of a saved version (default the latest): `quality` within its own style and `match` to the request, each 0 to 1 with an `uncertainty`, the style it got (and the one the judge sees), and the rule scorer's result. `available: false` with a reason when the server has no trained judge (spec 60); then `rules` still carries the rule scorer's total, grade, notes and metrics when the server can render |
| `render_frames` | A contact sheet of a saved version (default the latest) as an image: the effect on a dark plate, on a bright stone plate and (`stage`, default true) on the stage of the preview player with the performer and the target. The plates have no characters, so anchored layers are judged in the stage row. `views` puts one stage row per camera instead. Needs `GODOT_PATH` |
| `render_clip` | A saved version in motion, and the critic: `frames` (2 to 24, default 12) evenly spaced moments from `from` to `to` (default the whole effect plus 0.3 s) on the stage of the preview player, four large frames a row, from a three-quarter camera (`camera`: `three_quarter`, `wide` or `effect`), with auto exposure on a dark set. With `timing` (default) also the effect's timing, measured on every frame against the same stage without the effect, and checks of it against the impact, the move and the nearest exemplar ([the motion critic](motion-critic.md)). `views` (`game`, `three_quarter`, `side`, `front`, `top`) shows the same moments (default 6, at most 8) from each camera as one grid, one labelled row per view, in the same call; the timing is still measured from three-quarter. Needs `GODOT_PATH` |
| `list_recipes` | The recipes: small groups of layers that are right in most effects (name, what it is, when to use it, its layers) |
| `apply_recipe` | Adds a recipe's layers to the latest version, saved as a new version: on an `anchor`, from an `event` (`impact`, `contact`, `release`, `windup`, `target:contact`, ...) with a `delay`, scaled by `size`, moved by `offset` or placed `at` a point |

**Shared library.** Good AI textures and flipbooks that users opted in to share (`app/README.md`, "The shared asset
library") can stand in for a new paid picture. `make_texture` and `make_flipbook` (paint, from a prompt) search it first
with the words of `description` and `tags` against the CLIP vectors of the shared pictures, same texture or flipbook kind
only, at a similarity of `LIBRARY_REUSE_SIMILARITY` (default 0.28) or more. A hit is copied into the project as an AI
asset of the user's own with no cost, `madeFrom.tool` is `global_library`, and the answer says it was reused and what it
saved (the price of the picture that was not made, an estimate). The effect agent behaves the same: a reuse does not use
one of its run's pictures. Nothing is searched when the server has no CLIP; the paid path then runs as before. Totals:
`GET /api/me/library/savings` (this user) and `GET /api/library/stats` (counts only, everyone).

References and AI assets (package 13): the user only collects references (`list_assets` with the default
`origin: "user"`). An agent connected over MCP is "the AI": it reads the references with `get_effect_references` and
makes everything the effect is built from with the `make_*` tools; what it makes has origin `ai` and shows in the
studio under "Made for this effect", not in the Library. The same token that opens `/mcp` lets a caller use the
REST routes under `/api/internal/` (`app/README.md`).

Reusing assets (package 24): every asset the AI makes carries a `description` (one sentence on what it shows or
sounds like: what it is, shape, motion, whether its colour is neutral, never the effect's name, for example "thick
crescent slash, hard edge, fades at the tail") and 2 to 8 lower-case `tags` (`slash`, `arc`, `crescent`, `hard-edge`),
both required on `make_texture`, `make_flipbook` and `make_sound`, and `madeFrom` (tool, source, prompt, model, kind,
seed, params), which the server fills in. Before it makes one, an agent calls `find_assets` once per need, looks at a
candidate with `view_asset` and puts a fitting one on a layer with `set_layer_texture`; it makes a new one only when
nothing fits or the reference asks for a specific look. `effectId` stays "made for"; a row in `asset_uses` records
each effect whose saved graph points at the asset. Deleting an effect keeps the assets other effects use, and deleting
an AI asset that another effect uses is refused (409 `asset_in_use`) with the names of those effects. Assets are never
edited in place, so sharing one is safe.

3D flipbooks need the optional Blender module on the server: `npm run setup -- --with-3d` (which runs
`pip install -r pipeline/requirements-3d.txt` into the Python of `PYTHON_PATH`) (`app/README.md`, "3D flipbooks"). Without it `make_flipbook` with `render3d` answers the install
hint and everything else works.

Read-only tools carry `readOnlyHint`, `delete_effect` carries `destructiveHint`.

Resources: `fx://catalogue` (same as `get_effect_catalogue` without a request), `fx://layer-schema` (same as
`get_layer_schema`) and `fx://playbook` (same as `get_playbook`).

Prompts: `make_effect` (`wish`, optionally `projectId` or `effectId`) and `change_effect` (`effectId`, `change`) give the
task and the whole playbook.

## Works like the in-app agent

An agent over MCP works by the same playbook as the effect agent inside the app, and has a twin for each of its tools.

- **One source.** `app/api/src/agent/prompt.ts` writes the playbook once, in sections; with target `agent` it is the
  agent's system prompt (unchanged, byte for byte), with target `mcp` the same text with the MCP tool names and where
  MCP differs (every edit is a saved version; the agent saves its working graph at `finish`). It reaches an MCP client
  as the server instructions (the intro and the order of work, condensed), `get_playbook` and `fx://playbook` (whole),
  the `make_effect` and `change_effect` prompts (whole) and the Claude Code skill.
- **Twins.** `MCP_TWINS` in the same file names the MCP tool for every agent tool: `start_from_exemplar` is
  `use_exemplar`, `compose_base` `compose_effect`, `update_layers` `update_effect_layers`, `check_motion` `render_clip`,
  `finish` `finish_effect`, `save_variant` a version made with `update_effect_layers` `fromVersion`, the rest the same
  name. `app/mcp/test/parity.test.ts` runs the agent with the stand-in model and fails when it offers a tool without a
  twin, and checks that the instructions, resource, tool, prompts and skill all carry the same playbook.
- **Fewer calls.** `render: true` on `update_effect_layers`, `use_exemplar` and `remix_effect` puts the critic's strip and
  the timing checks that are not ok in the same answer, so a change and its check are one call.
- **Claude Code skill.** `.claude/skills/pyronudge/SKILL.md` is the playbook as a skill, written by `npm run skill`
  (the test fails when it is out of date). Claude Code picks it up inside this repository; copy the folder to
  `~/.claude/skills/` to have it in other projects.
- **Parity report.** `npm run mcp-parity` runs the ten bench briefs through the in-app agent and over MCP with the same
  decisions (stand-in model and renderer) and writes [mcp-parity.md](mcp-parity.md): the same effect on every brief,
  8 tool calls in the app, 9 over MCP one to one, 8 with `render: true`.

Recipes (spec 70) are JSON files in `effects/recipes/`, checked on load (at most 8, each a set of valid layers):
`impact_flash` (white core, colour pop, impact star and sparks at the hit), `weapon_trail` (a ribbon on `weapon_tip`
through the contact), `shock_ring` (dark anchor disc and a fast shock ring), `charge_up` (sparks drawn in to an orb that
grows and pops), `rising_motes` (calm upward motes, for auras), `ground_cloud` (a low billowing cloud) and
`lightning_ring` (bolts crawling around a ground ring with a swirl, for spins). How to build an effect with these tools,
with the numbers that worked: `docs/composing-effects.md`.

`update_effect_layers` also has a REST route: `POST /api/effects/:id/edits` with `{ "edits": [...], "graph"?, "note"? }`.
`get_stage_options` and `set_stage` have REST routes too: `GET /api/effects/:id/stage-options` and
`PATCH /api/effects/:id/stage` with the same fields as the tool. `get_move_analysis` with an `effectId` is
`GET /api/effects/:id/move-analysis?from=&to=`; the others are the character routes in app/README.md.

Hero exemplars and the asset library (spec 80a): `effects/exemplars/<style>/<style>__<kind>.fx.json` are 48 finished
effects, realistic and stylized, one per common kind (light hit, heavy slam, spin strike, projectile, ice and fire
area burst, lightning from above, heal aura, poison cloud, shield block, charge-up and release, dash; then beam, buff,
debuff, summon, portal, weapon enchant, death and dissolve, landing, pickup, and the effects of a place: torch, campfire
and waterfall mist, which play with no character), each made on the humanoid's measured move with the MCP tools and a card (`.md`: what it is, the move, the layer budget, why it works).
A request finds the nearest by kind (4 points), style (2), role (1) and half a point per shared word; colour words pick
the palette. `effects/library/library.json` lists the bundled textures and flipbooks (`engine/tex/lib_*.png`): procedural
ones (`fxpipe library`), 3D-rendered flipbooks (bake3d, soft and toon) and painted ones; a layer uses one by its plain
name, and the web player fetches it from `/api/library/<name>.png`. How they were made: `docs/aaa-80a.md`.

## What the user has open

A new chat starts without context, but the user usually means the effect in front of them. The studio reports what
each browser tab shows, and `get_open_effect` reads it:

- **Reporting.** Every studio tab sends its state to `PUT /api/studio/tabs/:tab` when it changes (checked once a
  second; the playhead counts only while the effect is paused) and every 5 seconds as a heartbeat, and
  `DELETE /api/studio/tabs/:tab` when the page goes. Only the latest state per user and tab is kept (table
  `studio_tabs`, rows not seen for a day are removed). `GET /api/studio/open` answers the same as the tool.
- **Which tab.** Of the tabs seen in the last three minutes (a background tab's timers run about once a minute), the
  one the user changed something in last. The others are listed in `otherTabs`. With none, `open` is false and the
  answer names the last effect seen, so the agent asks before changing it.
- **What the numbers mean.** `version` is the saved version the user's work is based on. With `unsaved: true` the
  selected layer numbers are those of the user's unsaved layers, and the tools only read and change saved versions;
  the answer's `message` says so in a sentence.
- **New versions show up by themselves.** The studio sends its tab id with every request (`X-Studio-Tab`), and a
  version remembers the tab that saved it (`effect_versions.studio_tab`; null for the AI: MCP, the AI token, the
  effect agent). Each heartbeat answer names the newest version. When a version the tab did not save appears, the
  studio opens it at once if there is nothing unsaved and no older version is open, with the note "Version n from
  the AI is open" (the selected layers stay selected by number). Otherwise it shows a bar, "New version n from the
  AI", with Show it and Not now; Show it opens the version and keeps the unsaved changes one Ctrl+Z away. A version
  saved in another studio tab is announced as "from another tab". Nothing changes during an effect agent run in that
  tab, which opens its result itself.

Example: the user selects the second layer and asks "make this bigger". The agent calls `get_open_effect` (effect id,
`selectedLayers: [{"index": 1, "type": "sprite"}]`), then `update_effect_layers` on layer 1; a few seconds later the
studio shows version 2.

## MCP in the studio

The studio shows whether an MCP client is connected and what it does, and the AI box can send what the user types to
that client instead of the in-app agent (spec 94a).

- **Presence.** The API keeps the connected clients in memory (`app/api/src/mcp/presence.ts`): HTTP sessions and
  bridged `npm run mcp` processes by their `initialize` (client name and version), stdio servers on their own by a
  heartbeat every 15 seconds (`POST /api/mcp/presence`). Each tool call notes the tool, the time and the effect it
  names. A session that ends (`DELETE /mcp`) leaves at once; a client whose event stream closed and did not come back
  is gone after 90 seconds without a request, one that never opened a stream after an hour, a heartbeat after 45
  seconds. `GET /api/mcp/status` answers `state` (`not_set_up`, `connected`, `working`: a tool call in the last 20
  seconds, `idle`: none for 5 minutes), the most recently active client (`primary`), all of them, `quietMs`, the
  best `sampling` on offer and the setup facts; `GET /api/mcp/stream` (server-sent events) sends it again when it
  changes, and every studio request change.
- **The pill** in the studio's top bar says it in words: "MCP: not set up", "MCP: connected (Claude Code)", "MCP:
  working on this effect… render clip", "MCP: idle 7 min". A click opens the clients, **Test connection** (a ping
  round trip, `POST /api/mcp/ping`, to every client with an open event stream) and the setup steps for Claude Code,
  Claude Desktop and other clients, with this machine's paths filled in.
- **The AI box** has two modes, In-app AI and MCP. It is MCP while a client is connected unless the user picked one
  (remembered per project in the browser). In MCP mode **Send** stores a studio request (`POST
  /api/effects/:id/requests`, table `studio_requests`) and shows it under the viewport: queued, picked up, working
  (the client's tool calls in words), done (its version, which opens by itself, with Undo: the version it started from
  saved again as a new one) or failed (why). Cancel works while it is open. Versions made over MCP carry `via: "mcp"`
  and an MCP badge in the version menu.
- **The client's side.** `get_open_effect` lists the effect's queued requests; `get_studio_requests` takes them (each
  goes to one client; `wait` up to 120 seconds waits for one); `update_studio_request` marks one working, done (with
  the version) or failed; `finish_effect` closes the open requests of its effect. The prompt `studio_requests` makes a
  client loop: wait for a request, do it like `change_effect`, close it, wait again. Run it (in Claude Code
  `/mcp__pyronudge__studio_requests`) to work hands-off; otherwise say "go" in the client. A request picked up but
  never started goes back to the queue after 10 minutes; one with no tool call for 20 minutes fails; one with a new
  MCP version and 2 quiet minutes is closed as done.
- **Sampling.** A client that offers MCP sampling with tools runs a request at once: the in-app effect agent runs on
  the client's model through `sampling/createMessage` (`app/api/src/mcp/sampling.ts`, `app/api/src/mcp/requests.ts`),
  so it costs the app nothing. Its steps stream in like an agent run, and Cancel stops it.

## Who paints: your AI, your key, or a free drawing (spec 95b)

At `initialize` the studio reads the client's name, version and capabilities. A client that offers sampling is asked
once for a tiny test picture (64 x 64, a white dot): a picture back means it can make images, text means it cannot; the
answer is kept per client name and version in `DATA_DIR/mcp-images.json`, and "Check again" in the pill asks again.
Claude is known by name: it reads pictures but does not make them, so it is never asked. A client without sampling
shows "unknown": it may still have an image tool of its own (see below).

`make_texture` and `make_flipbook` (paint, from a prompt) then pick who makes the picture, `imageSource: "auto"`:

1. the connected AI, over sampling, when it can make images (no key, no cost to the app);
2. the image key: fal, Google Gemini or OpenAI (Settings > Keys, or `FAL_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`); the
   default is the first shortlisted picture model whose key is set;
3. a free drawing made here (`python -m fxpipe procedural`): one simple element in the kind's form, a still that a
   flipbook animates in code. The answer then says how to get a painted one.

`imageSource` `mcp`, `fal` or `local` asks only that one (`fal` means "the image key", whichever provider it is); a
named `model` means the image key. The answer carries
`imageSource` (and `client`), and so does the asset's `madeFrom`.

**In the studio.** Every picture shows up live over the studio's event stream: `get_texture_brief` with `effectId`
shows "<client> is making a <kind> texture" with the brief, the pill says "MCP: painting…", the texture appears under
"Made for this effect" without a reload, with a badge (MCP and the client's name, fal, Gemini, OpenAI, or local), and a failure shows
inline.

## Bring your own image model

The app's own picture generation needs an image key: fal, Google Gemini or OpenAI (Settings > Keys, or `FAL_KEY`,
`GEMINI_API_KEY`, `OPENAI_API_KEY`). Any image model the agent can use itself works
too, at no cost to the app: a model behind another MCP server or command line tool, a local diffusion model, or a
picture the agent draws in code. Three steps:

1. `get_texture_brief` with the kind (and `subject`, the thing to paint) answers the exact form: for a glow, a
   1024 x 1024 canvas, flat pure black `#000000` (brightness becomes alpha), greyscale with white as the hottest
   part, one element centred with an empty margin, nothing touching the borders; for `smoke`, `opaque` and `decal` a
   flat magenta `#FF00FF` background instead; for `strip` a 16:9 canvas with a 4:1 band; for a flipbook sheet a grid
   of exactly the asked columns and rows. `prompt` is ready to hand to the model; `checks` says what to look at
   before importing.
2. Make the picture with your model.
3. `import_image` brings it in. With `textureKind` (or `flipbookKind`) it is converted in the same call, and the
   answer names the texture to use (`use: "asset:<id>"`) with a thumbnail; look at it with `view_asset`, then put it
   on a layer with `set_layer_texture`. Without a kind it stays a picture for `make_texture` (`sourceAssetId`) or
   `make_flipbook` (`imageAssetId`).

Sources of `import_image`:

| Source | Where | Limits |
|---|---|---|
| `base64` (a `data:` URI is fine) | stdio and HTTP | 25 MB |
| `url` | stdio and HTTP | `https` only, public addresses only (loopback, private, link-local and reserved addresses are refused, also when a name resolves to one, checked at connect time), 3 redirects, 25 MB, 20 s. `IMPORT_IMAGE_URLS=off` switches URLs off |
| `path` | stdio only (the server runs on your computer as you) | an absolute path or `~/...`; `IMPORT_IMAGE_DIRS` (folders separated like `PATH`) limits it to those folders |

Only PNG, JPEG and WebP are taken, judged by the file's first bytes, not its name. The picture is stored like a
picture the app generated (origin `ai`, under "Made for this effect"), with `provider: "external"`, your `model` and
`prompt`, and cost 0, so it does not count against the daily generation limit. The same file imported twice answers
the stored picture (`created: false`).

### Editing and variants

`edit_texture` changes a texture without painting it again. The free edits cover most "like this, but" wishes:
`thinner` or `thicker` by pixels, `soften` or `harden` the edge, `contrast` and `levels` on the colour ramp, `warp`
for wobble, `erode` to break it up from its faint parts inwards, `crop` to fill the canvas, `tileable` for scrolling
noise and trails, `polar` to wrap a strip into a ring, `flip`, `rotate` and `scale`. Only changes that need new paint
("more wisps", "add cracks") need `prompt`, which costs one picture with an image edit model; the picture it repaints
is the texture's own source picture when there is one.

`variants` (2 to 4) on `make_texture` (prompt), `make_flipbook` and `edit_texture` makes that many with the seeds
`seed`, `seed + 1`, ... and answers their ids with one numbered sheet as an image, so the agent looks once and picks.
Each paid variant costs one picture; `render3d` flipbooks and local edits (`warp` and `erode` take the seeds) are free.
When a variant fails after the first (for example at the daily limit), the answer has the ones made and `stopped`.

### Example: Gemini through agy

`agy` is the Gemini command line tool; on a Google AI plan its image generation costs nothing extra. In Claude Code
with both the pyronudge server and a shell:

1. `get_texture_brief {"kind": "decal", "subject": "a frost crack spreading from the centre"}` gives `prompt`, a
   magenta background and a square canvas.
2. In the shell, ask agy for exactly one picture with that prompt, without letting it run commands:

       agy -p "Do NOT run any shell commands and do not write scripts. Only call your built-in image generation tool exactly once and tell me the path of the saved image. <prompt from the brief>" --mode accept-edits --output-format json --print-timeout 300s

   The answer's `response` field names the saved file (a JPEG of about 1376 x 768; the converter crops and resizes).
3. `import_image {"projectId": "...", "effectId": "...", "path": "/home/you/.gemini/.../frost_crack.jpg",
   "model": "gemini image via agy", "prompt": "<prompt>", "textureKind": "decal",
   "description": "spreading frost crack, ragged edges, seen from above", "tags": ["crack", "frost", "decal"]}`.
4. `view_asset` on the texture, then `set_layer_texture`.

If the server runs elsewhere (over HTTP), send the picture as `base64` instead of `path`. Never put an API key in a
prompt or a tool argument; agy uses its own sign-in.

## Not there yet

- Rendering a video of an effect, and exporting (packages 6 and 8). `render_frames` gives still frames.
- Choosing the image model in `generate_image` (package 10a).
- Accounts: everything runs as the development user (package 15).

## Check it

    npm test                                         # includes app/mcp: every tool, stdio and HTTP
    GODOT_PATH=/path/to/godot npm run e2e -w @fx/mcp # end to end with the real engine: compose "frost prison", resize a layer
    node scripts/mcp-call.mjs --list                 # the tools as an agent sees them
    node scripts/mcp-call.mjs list_projects '{}'     # one call; --batch calls.jsonl for several on one server

`scripts/mcp-call.mjs` starts the server on stdio, prints the text of each result and writes images to
`bench/out/mcp-call`. The tuning runs of spec 70 use it: `scripts/mcp-tuning-setup.mjs` makes one effect per bench
brief with its references, the rounds go over MCP, and `scripts/mcp-tuning-report.mjs` writes
`bench/out/mcp-tuning/report.html`.
