# Token cost of making an effect

What one effect costs in model tokens, where it goes, and what was cut without taking knowledge away from the agent.
Two paths are measured: the in-app effect agent (the app's own Claude API key) and an outside agent over MCP (the
user's own Claude client, for example Claude Code with the pyronudge skill).

## Where the tokens go

Every request of an in-app run carries the same prefix: the tool list, then the system prompt (the playbook), cached
together (`cache_control` on the system block, plus automatic caching of the growing conversation). The first request
of a run writes that prefix to the cache (1.25 x the input price); each later request reads it (0.05 x on Claude Opus
5.5). On top come the tool answers (text and pictures) and the model's own output, thinking included.

Measured from the request the agent really sends (stand-in model, `app/api/test/token-cost.test.ts`); tokens are
estimated at about 3.6 characters a token, since no key was at hand for `count_tokens`:

| part of the prefix | before | after |
|---|---|---|
| system prompt (playbook) | 102,307 chars, ~28.4k tokens | 73,847 chars, ~20.5k tokens |
| of it: shape recipes | 32,765 chars (every recipe's layers as JSON) | 8,094 chars (one line per recipe) |
| tool list | 50,061 chars, ~13.9k tokens | 50,518 chars, ~14.0k tokens |
| **prefix of every request** | **~42.3k tokens** | **~34.5k tokens (-18%)** |

On Claude Opus 5.5 ($4 input, $20 output, $5 cache write, $0.20 cache read per million tokens), a run of 20 requests
pays for the prefix about $0.21 write + $0.16 reads = $0.37 before, $0.17 + $0.13 = $0.30 after.

A second, larger saving is per call: `get_layer_schema` without a layer type answered the whole schema, 52,377
characters (~14.5k tokens) that then stayed in the conversation for the rest of the run (~$0.07 to write, ~$0.04 more
to read over 15 later turns). It now answers the list of the 34 layer types; the parameters come per type, or for
several types at once (`"sprite,sparks"`). The whole schema stays readable as the MCP resource `fx://layer-schema`.

Over MCP the playbook is what the client loads once per session (the pyronudge skill, the make_effect and change_effect
prompts, get_playbook): 100,151 characters before, 75,957 after (-24%). The skill file went from 101,032 to 76,470
characters. The MCP tool list is unchanged in size (122k characters; Claude Code defers MCP tools behind tool search,
so it is read on demand).

The rest of a run, the model's output and thinking and the tool answers, depends on the effect and was not measured
here: there is no API key in the build container. The token ledger below measures it on real runs.

## What changed

- **Recipes on demand.** The shape recipes (tentacles, vines, chains, fire serpent, swarm, goo, ice shell, vortex,
  liquid stream, fire column, fiery landing, lava fissure) were in the system prompt with all their layers. The
  playbook now lists each in one line (what it shows and how it is built); `plan_parts` returns the layers and stage
  motions of the recipes it names under `recipes`, and `plan_parts` with `recipes: [names]` gives any recipe by name.
  The agent and the MCP tool are the same function (`planParts` in `app/api/src/agent/parts.ts`). The playbook tells
  the agent to take a recipe's layers from there and never write one from memory. Nothing was removed from what the
  agent can see; it sees a recipe's layers when a brief needs that recipe.
- **Layer schema per type.** `get_layer_schema` (agent and MCP) answers the types without a layer type, and the
  parameters of one or several types with one (`layerSchemaAnswer` in `app/api/src/tools/layer-schema.ts`).
- **AGENT_EFFORT.** The agent's thinking effort per turn was fixed at high. It is now a setting (`AGENT_EFFORT`: low,
  medium, high, xhigh, max; default high), so a lower effort can be tried on the bench before it is made the default.
  Output and thinking are billed at five times the input price, so this is the largest lever left, and the one most
  likely to cost quality: it stays at high until the bench says otherwise.
- **Token ledger.** Every in-app run appends one line to `DATA_DIR/usage/agent-runs.jsonl`: model, effort, requests,
  input, cache writes, cache reads and output tokens, the first and the largest prompt, the token cost, and per tool
  how many calls and how many characters and pictures its answers put into the conversation. Counts only, nothing of
  the request or the model's words.
- **A ceiling test.** `app/api/test/token-cost.test.ts` fails when the system prompt grows past 80,000 characters or
  the tool list past 54,000, when the recipes' layers come back into the prompt, or when something per run (an id)
  lands in the cached prefix.

## Quality and variety

Nothing the agent knows was dropped: the recipes and the layer schema are the same data, fetched when needed. What
changed is when it arrives, and that has to be checked on the 18 prove prompts (`docs/prove-96c`, six per look) and
the bench: same bar scores and eye verdicts per look, no fewer exemplars and recipes used across the 18, and the
ledger's tokens per effect before and after.

## Rollout

1. **Merge the free wins** (this change): recipes on demand, the layer schema per type, the ledger, the ceiling test.
   Effort stays high, so the model works exactly as before apart from where two pieces of knowledge come from.
2. **Prove it** on the 18 prompts over MCP (as in 96c) and with `npm run bench`: compare bar score, eye verdict and
   which recipes and exemplars were used with the 96c result; read tokens per run from the ledger.
3. **Try medium effort** on the bench (`AGENT_EFFORT=medium npm run bench`) and on the 18 prompts. Keep it only if
   the bar scores and verdicts hold per look; it is the only change here that trades quality for cost.
4. **Then, by the ledger:** a one-hour cache for the prefix (worth it when people make several effects within an
   hour), trimming text the tool descriptions and the playbook's tool section both carry, and fewer pictures per
   check where the numbers (measure_space, the timing report) already answer the question.
