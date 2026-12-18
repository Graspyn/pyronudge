<img src="design/icon/pyronudge.svg" width="96" alt="PyroNudge icon: a flame with a pointer nudging its core">

# PyroNudge

**A free, open-source studio for real-time game effects.** Describe an effect, drop in reference pictures or a clip,
and an AI builds it as an editable effect graph that you can tweak layer by layer, preview on a character in the
browser and export for your game. The AI is your own: connect Claude over MCP (free with a Claude subscription) or
bring your own API key. Nobody pays for anybody else's use.

![The studio: an effect on the preview stage, its layers and timeline, and the AI box](docs/readme/studio.webp)

<!-- The picture is made with scripts/readme-shot.mjs: the realistic arcane beam on the dark stage. -->

- **Code:** MIT. **Bundled effects, textures and flipbooks:** CC0, so whatever you make can ship in any game.
- **Runs on your machine:** Windows, macOS and Linux. One command sets everything up.
- **Nothing leaves your machine:** no accounts, no tracking. Community sharing (an opt-in way for the library and the
  AI's taste to improve for everyone) is built in but not enabled yet (see [Privacy](#privacy)).

## Quick start (5 minutes)

You need **Node.js 22 or newer** and **git**. Python 3.11+ is optional (texture and flipbook tools).

    git clone https://github.com/Graspyn/pyronudge.git
    cd pyronudge
    npm run setup
    npm run dev

Open **http://127.0.0.1:5173**.

If you use SSH with GitHub, clone with `git clone git@github.com:Graspyn/pyronudge.git` instead. Everything else is the
same.

`npm run setup` does everything once: installs the packages, downloads Godot 4.7.2 (the engine that plays and renders
effects, about 75 MB, checksum-checked) when you do not have it, installs its Web export templates, makes a Python
environment for the texture tools, creates the database and builds the live preview player. It ends with a table of
what works. Run it again any time; `npm run doctor` only checks.

Then choose how the AI works (next section). Without either, you can still open, edit, preview and export effects; the
AI box will tell you what is missing.

**Keys.** The repository holds no keys, and none is ever committed (CI scans every pull request). After `npm run setup`
add your own in **Settings > Keys** in the studio: Claude API, image generation (fal), ElevenLabs and the MCP token.
They stay on your computer, encrypted in the data folder with a key kept in your user config folder, and the page
never gets them back (it shows only that a key is set and its last four characters, with Test, Replace and Remove).
Keys can be changed only from the computer the studio runs on. You can put them in `.env` instead; a key in `.env`
wins, and Settings says which one is in use.

## Drive the AI

### Option 1: MCP with your own Claude (recommended, free with a subscription)

PyroNudge is an MCP server. Your Claude (Claude Code, Claude Desktop or any MCP client) uses its tools to make and edit
effects in the studio you have open. The studio shows in its header whether an MCP client is connected and what it is
doing, and the AI box sends your requests to it.

**Claude Code** (from anywhere; use the path of your clone):

    claude mcp add pyronudge -- npm run mcp --silent --prefix /path/to/pyronudge

Then, in Claude Code: *"Open PyroNudge and make a frost nova for the effect I have open."* The repository also ships a
Claude Code skill (`.claude/skills/pyronudge/`) with the playbook the in-app agent works by; it loads by itself when you
run Claude Code inside the repository.

**Claude Desktop:** Settings → Developer → Edit Config, then add:

```json
{
  "mcpServers": {
    "pyronudge": {
      "command": "npm",
      "args": ["run", "mcp", "--silent", "--prefix", "/path/to/pyronudge"]
    }
  }
}
```

On Windows use `"npm.cmd"` and a path like `C:\\Users\\you\\pyronudge`. Restart Claude Desktop.

The MCP server reads the same `.env` as the app (setup wrote `GODOT_PATH` there). While `npm run dev` runs,
`npm run mcp` passes everything through to the studio's server, so the studio and your Claude work on the same data
and the studio shows what the client does. Without a running studio it opens the data itself. You can also connect
over HTTP directly: make a token in Settings > Keys (or set `MCP_HTTP_TOKEN` in `.env`), then
`claude mcp add --transport http pyronudge http://127.0.0.1:3001/mcp --header "Authorization: Bearer <token>"`.
All tools: [docs/mcp.md](docs/mcp.md).

### Option 2: your own API key

Add your key in Settings > Keys, or put it in `.env` (never committed, never printed):

    ANTHROPIC_API_KEY=sk-ant-...

The in-app agent then runs inside the studio. You pay your provider directly; the limits in `.env`
(`AGENT_LIMIT_USD_PER_RUN`, default 1.50 USD, and `GENERATION_LIMIT_USD_PER_DAY`, default 5 USD) cap what one run and
one day may cost. Painted textures and generated pictures use an image key: fal, Google Gemini or OpenAI, whichever
you have (each key goes only to its own provider). New sounds use an ElevenLabs key. All are optional: the bundled library covers most effects without them, and the starter sound library (`engine/sfx`) gives every
effect its sound without a key.

**Who paints a texture.** When the AI asks for a texture from a prompt, the studio picks the first way that works: the
connected AI itself when it can make pictures (the studio checks once, over MCP sampling, and the pill says "Your AI
can make images: yes / no / unknown"), then your image key (fal, Gemini or OpenAI), then a simple free drawing made locally. Claude reads
pictures but does not make them, so with Claude it is the image key or the free drawing; an AI with an image tool of its
own can also paint one and bring it in with `import_image`. Every picture shows up in the studio as it arrives,
marked with where it came from.

## What it does

- **References in, effect out.** A description, pictures, a video with a marked part, keyframes or a generated picture
  go in; the AI picks the nearest of 24 hero exemplars, adapts it to your words and checks it against the references.
- **Every effect is data.** An effect is a JSON graph (`*.fx.json`, [format](docs/fxgraph-0.2.md)) of layers:
  sprites and flipbooks, sparks, debris, lightning, projectiles, trails, shapes, meshes, lights, shakes and sound.
  Everything is editable in the studio's layer list and timeline, with undo and a version history.
- **On a character, in motion.** Effects play on a mannequin (or your own uploaded, rigged character) in sync with the
  move's measured contact and release, from the game camera or any angle.
- **Looks.** Stylized mobile, anime, painterly, pixel, sci-fi hologram, dark fantasy and a semi-real look with lit
  simulated flipbooks; a palette system recolours any effect into 12 elements.
- **A critic built in.** Every AI version is rendered and measured (timing against the impact, readability at phone
  size, cost) before you see it; a judge ranks variants.
- **Asset tools.** Textures, 3D flipbooks (Blender), simulated flipbooks, procedural meshes, shader snippets and sounds,
  all reusable across effects and kept in a project library.
- **Export.** The graph, its textures, a Godot scene and a web player embed. The user guide covers it:
  [docs/user/](docs/user/).

## Privacy

PyroNudge sends nothing anywhere. **Community data collection is not enabled yet:** there is no upload endpoint, so
the sharing switch in Settings sends nothing. When it is enabled in a later release, it will be **opt-in and off by
default**: the studio asks once whether you want to share the effects you keep, your picks between variants and
whether AI changes were kept, and you can see exactly what would be sent. Shared items are anonymous (a
random install id you can see and use to delete your data), contributed effects are CC0, and there is no tracking and
no third-party analytics. Without a configured upload endpoint nothing is sent at all. Your API keys only ever go to
their own provider. The full notice: [docs/privacy.md](docs/privacy.md). Running the upload endpoint and the nightly
knowledge pack yourself: [infra/collect](infra/collect/README.md) and [knowledge](knowledge/README.md).

## Commands

| Command | What |
| --- | --- |
| `npm run setup` | Set up or repair everything (options at the top of `scripts/setup.mjs`) |
| `npm run doctor` | Check the setup, change nothing |
| `npm run dev` | The studio: API on 127.0.0.1:3001, web on http://127.0.0.1:5173 |
| `npm run mcp` | The MCP server on stdio (your MCP client starts it) |
| `npm run export-web` | Rebuild the preview player after changing `engine/` |
| `npm test`, `npm run e2e` | Unit tests; end-to-end tests in Chromium |
| `npm run lint`, `npm run typecheck` | ESLint, TypeScript |
| `npm run check:names`, `npm run check:licenses` | Release checks (also in CI) |

## Repository layout

| Path | What |
| --- | --- |
| `app/` | The web app (React), the API (Fastify), the MCP server, shared types and the end-to-end tests. See [app/README.md](app/README.md). |
| `engine/` | The effect engine, a Godot 4.7 project: layer types, shaders, the composer, the headless capture and the web player. |
| `effects/` | Effects as data: exemplars, samples, element kits, the asset library index and the 115-effect stylized set that regression checks use. |
| `pipeline/` | Python: pictures to engine textures and flipbooks, simulated and Blender flipbooks, the judge's embeddings. |
| `scripts/` | Setup, doctor, export, release checks and benches. |
| `bench/` | Briefs for the agent bench and the quality bar. |
| `docs/` | `docs/user/` is the user guide; the rest are developer notes per topic; `docs/archive/specs/` holds the specs it was built from. |

## Repository size

The repository is about 190 MB, most of it the bundled textures and flipbooks in `engine/tex/` (110 MB), which the
engine needs at run time and which keep every bundled effect reproducible. They stay in plain git, not Git LFS: LFS
bandwidth on a free account is limited and would cost money as soon as many people clone. New files over 5 MB are
refused by CI; anything that big (videos, model weights, large reference packs) belongs in a GitHub release download
or is fetched on demand, like the judge's CLIP model.

## Contributing

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Please read the
[Code of Conduct](CODE_OF_CONDUCT.md). Security problems: [SECURITY.md](SECURITY.md).

## Troubleshooting

**`npm run setup` says Node is too old.** Install Node 22 or newer from nodejs.org (or with nvm, fnm, volta) and run it
again.

**The Godot download or the templates fail.** Behind a proxy that refuses HTTP range requests, run
`npm run setup -- --full-templates` (downloads the whole 1.3 GB archive once). With no internet access, install
Godot 4.7.2 and its export templates yourself, set `GODOT_PATH` in `.env` and run `npm run setup -- --no-download`.

**macOS says Godot cannot be opened.** Setup downloads the official, signed build; if macOS still blocks it, open
`.tools/godot/4.7.2-stable/Godot.app` once from Finder with right-click → Open.

**The preview stays empty or says the player is outdated.** Run `npm run export-web` (or `npm run setup`). It happens
after a change in `engine/` or a Godot update.

**Python tools are off.** Install Python 3.11+ and run `npm run setup` again. On Debian or Ubuntu also
`sudo apt install python3-venv`. 3D flipbooks need `npm run setup -- --with-3d` (Blender as a module, large; it needs Python 3.13 exactly, so with another Python install 3.13, delete `.venv` and run it again).

**MCP: the client cannot connect, or the database is locked.** Start the studio (`npm run dev`) first, then the client:
`npm run mcp` then passes through to it. The database (PGlite) allows one process, so a second stdio server started
on its own, or two studios, cannot open it. In Claude Code, `/mcp` shows the
server's state; `claude mcp list` checks the command.

**The AI box says no AI is set up.** Connect an MCP client (Option 1) or put `ANTHROPIC_API_KEY` in `.env` and restart
`npm run dev`.

**Port 3001 or 5173 is taken.** Set `API_PORT` and `WEB_PORT` in `.env`.

**Start over.** Stop the studio and delete `app/.data` (your projects and the database) and `.venv`; `.tools` holds the
downloaded Godot. Then `npm run setup`.

## Licence

The code is MIT ([LICENSE](LICENSE)). The bundled effects, textures, flipbooks, meshes and media are CC0
([LICENSE-ASSETS.md](LICENSE-ASSETS.md)). Third-party software and its licences, including Godot (MIT), are listed in
[THIRD_PARTY.md](THIRD_PARTY.md).

What you make with your own accounts (pictures from fal or another image model, sounds from ElevenLabs, text and
graphs from Claude or another model) falls under the terms of your plan with that provider: check there whether, and on
which plan, it may be used commercially. PyroNudge adds no terms of its own to it.
