# Training export (spec 97a)

PyroNudge improves by retrieval and calibration, not by training (spec 94c). Spec 97a prepares for a later step: a
small generator fine-tuned (for example a LoRA) on what the community kept. Nothing is trained now. The nightly
aggregator only counts the examples a generator could learn from and writes them in a stable format, so the data is
ready the day a training run is worth it.

## Where it comes from

Every example is built from contributions that people sent with their consent (docs/privacy.md), after the
aggregator re-checked them (valid graph, matching hash, no personal data in the text). Two kinds:

| File | One line is | Made from |
| --- | --- | --- |
| `training/generator.jsonl` | a prompt and an effect people kept that is at the bar | `effect` items with a prompt whose graph scores at least 7.5 on the rubric, computed by the aggregator from the graph alone (a client's claimed score is never used) |
| `training/fixes.jsonl` | feedback on an effect and the fix people kept | `feedback` items whose change was kept and changed something |

Identical examples from several installs become one line with `installs` counting them. Lines are sorted by `id`,
so the same data gives the same files.

## Run it

    npm run knowledge:aggregate -- --from app/fixtures/knowledge --out knowledge-out

writes `knowledge-out/training/` next to the pack, and the report (`report.md`) says how many examples of each kind
there are ("Training readiness"). The nightly workflow prints the same counts in its summary and keeps the files as a
run artifact for 30 days only when the repository variable `KNOWLEDGE_TRAINING_EXPORT` is `on`. They are never part
of a knowledge pack or a release.

## Format

`training/manifest.json`:

    { "format": "fx-training-export", "version": 1, "pack": 202612090317, "createdAt": "...", "licence": "CC0-1.0",
      "files": { "generator.jsonl": 12, "fixes.jsonl": 4 } }

`training/generator.jsonl`, one JSON object per line:

| Field | What |
| --- | --- |
| `id` | 32 hex characters, a hash of the prompt and the graph |
| `look` | the rubric's look (`stylized`, `anime`, `semi_real`, ...) |
| `style_pack` | the effect's style pack |
| `prompt` | what the user asked for (scrubbed like every prompt) |
| `graph` | the effect graph (`format: fxgraph`, scrubbed: no names, ids or file references) |
| `bar` | the rubric score from the graph alone, 0 to 10 |
| `installs` | how many installs kept this example |

`training/fixes.jsonl`, one JSON object per line:

| Field | What |
| --- | --- |
| `id` | 32 hex characters, a hash of the example |
| `look` | the rubric's look of the result |
| `target` | `{ "scope": "layer" \| "effect", "layer_index": n \| null, "layer_kind": "sparks" \| null }`; the index counts from 0 in `before` |
| `chips` | the feedback chips, e.g. `["too_small", "too_slow"]` (the list is in `app/shared/src/feedback.ts`) |
| `critique` | the feedback as the AI read it: the same words the studio sends (`feedbackRequestText`) |
| `before` | the graph the feedback was left on |
| `after` | the AI's version the user kept |
| `changes` | the fix as atomic changes on the layer's kind, e.g. `["sparks.size up"]` (every change for the whole effect) |
| `installs` | how many installs kept this example |

## For a later training run

- A generator example is `prompt -> graph`; a fix example is `(before, critique) -> after` (or `-> changes`, the
  smaller target). Both are plain JSON, so any trainer that reads JSONL can use them.
- Weight lines by `installs`, and keep a held-out set by `id` (for example every third hash) so the split never moves.
- Everything here is CC0 1.0 (the contributors dedicated it); the effect graphs are data, not code.
