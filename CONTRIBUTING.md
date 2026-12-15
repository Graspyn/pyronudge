# Contributing to PyroNudge

Thank you for helping. Bug reports, effects, textures, docs and code are all welcome. By taking part you agree to the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Get it running

    git clone https://github.com/Graspyn/pyronudge.git
    cd pyronudge
    npm run setup        # Node 22+; downloads what it needs, see README
    npm run dev          # http://127.0.0.1:5173

`npm run doctor` tells you what is missing. You need no API key to work on the app: the tests use stand-in models.

## Where things are

| Path | What |
| --- | --- |
| `app/` | The web app (React), the API (Fastify), the MCP server and their tests. Start with `app/README.md`. |
| `engine/` | The effect engine, a Godot 4.7 project: layers, shaders, the composer, the capture and the web player. |
| `effects/` | Effects as data (`*.fx.json`): samples, exemplars and the stylized set the regression checks use. |
| `pipeline/` | Python: textures, flipbooks and the judge's embeddings. |
| `scripts/` | Setup, checks and benches. |
| `docs/` | Developer notes per topic; `docs/user/` is the user guide; `docs/archive/specs/` the specs it was built from. |

## Before you open a pull request

Run what CI runs:

    npm run lint
    npm run typecheck
    npm test                                   # all unit tests, no keys, no network
    npm run check:names && npm run check:licenses
    npm run e2e                                # Playwright, starts its own servers (npx playwright install chromium once)
    (cd pipeline && ../.venv/bin/python -m pytest)

If you changed `engine/`, also:

    cd engine && godot --headless --path . -s tools/check_graph.gd     # 115 effects, 0 differ; stored 118, 0 differ
    cd engine && godot --headless --path . -s tools/cues_one.gd -- --check
    node scripts/pixel-identity.mjs --base <a checkout of main>/engine  # Linux with xvfb-run: 345 shots, 0 differ

CI runs the same; the pixel check runs when `engine/` changes.

## Engine notes

- An effect graph is JSON (`format: fxgraph`): timing, palette, seed, target and a list of layers, each with its kind
  and only the parameters that differ from the defaults. Numbers are stored with 6 decimals. The engine plays a graph
  exactly as the composer that wrote it would have, so a render from the composer and from the saved file match.
- Render a job list headless: `GODOT=<godot> engine/tools/run_forge.sh 600 cap_test jobs.json` (Linux, xvfb-run). A job
  can play a graph file instead of composing: `{"name": "x", "graph": "/abs/path/x.fx.json"}`.
- Known issue: a render depends a little on which effects were rendered before it in the same run (the same list in the
  same order is byte-identical; another order is not). Render one effect per process when it matters.

## Rules of the house

- **The stylized set stays pixel-identical.** The 115 effects in `effects/stylized-mobile/` must render exactly as on
  `main`. A new feature is off unless an effect asks for it.
- **No names of other games, studios, films or brands**, in code, comments, prompts, assets or docs. Describe the look
  or the technique ("chunky mobile-game hit", "painterly anime slash") instead. `npm run check:names` checks this.
- **Keep the formatting of the file you edit.** The repository is not formatted with a formatter; do not run prettier
  with its defaults over existing files.
- **Small pull requests**, one topic each, with screenshots or a short clip for anything you can see.
- **No new dependency without a reason** in the pull request, and only with a licence `npm run check:licenses` accepts.
- **Never commit keys.** `.env` is ignored; use `.env.example` for new settings.
- **Large files** (over 5 MB) do not go into git. Textures and flipbooks stay small PNGs; anything bigger belongs in a
  release download (see README, "Repository size").

## Effects and textures

Effects are JSON (`docs/fxgraph-0.2.md`), so they review like code. A new texture needs its source in
`effects/library/library.json` (tool, recipe, seed or model) and must be made by you, by code, or with an image model
whose terms allow free redistribution; say which in the pull request.

## Licence of contributions

Code you contribute is under the MIT licence of this repository; effects, textures, flipbooks, meshes and media you
contribute are dedicated under CC0 1.0 (`LICENSE-ASSETS.md`). Only contribute what you made or may give under these
terms.
