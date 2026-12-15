# knowledge: what the tool learned from everyone

PyroNudge improves from use by retrieval and calibration, not by training models (spec 94c). Installs that said yes
send what people keep, pick and undo to the upload API (`infra/collect/`). Every night a GitHub Action turns all of it
into a small signed **knowledge pack**, and every install that has the pack check on applies it on its next start. No
code update, no GPU, no model bill.

## What a pack holds and where the app uses it

| Part | Made from | Used by |
|---|---|---|
| Recipe statistics (`stats.json`) | which recipes, layers and parameters show up in kept vs. undone effects | `list_recipes` puts the recipes people keep first and says how often they were kept |
| Lessons | the same bar shortfall fixed the same way by people on at least 2 installs, 3 times or more; also a fix kept 3 times from 2 installs for the same feedback chip on the same layer kind (spec 97a) | the agent's first message and the MCP `get_playbook` |
| Feedback statistics (`stats.json`, `feedback`) | per feedback chip and layer kind: how often the AI's fix was kept, and which changes were kept or undone | hints with every feedback request, in-app and over MCP |
| Bar weights | everyone's picks, refit per look (Bradley-Terry); a look needs picks from 3 installs | the quality bar; an install's own `judge/bar.json` still wins |
| Exemplars | kept effects at the bar that fill a style and kind the exemplars lack, approved by the maintainer (or auto-promoted when measured at 8.5 or more and kept on 2 installs) | exemplar search, beside `effects/exemplars` |
| Library additions | shared textures and flipbooks that pass the safety check again | the global asset library |

## Files here

- `trusted-keys.json`: the public keys whose signature an install accepts. Empty means installs apply no pack.
  Extra keys can come from `KNOWLEDGE_PUBLIC_KEYS`.
- `review/decisions.json`: the maintainer's approve or reject per exemplar candidate. The review page writes it in
  a checkout; commit it so the next nightly run puts approved exemplars into the pack.
- `lessons.json`: lessons written by hand (see below); they go into every pack, and are used as they are until an
  install applied one.
- `stats.json`: the recipe statistics that ship with the code, used until a pack is applied.

## Switch it on (once, about 10 minutes)

1. Deploy the upload API and add the R2 read token as secrets: [infra/collect/README.md](../infra/collect/README.md).
2. Make the signing key, outside the repository:
   `npm run knowledge:keygen -- ~/fx-knowledge-key.pem`
3. Put the file's content into the Actions secret `KNOWLEDGE_SIGNING_KEY`, then delete the file.
4. Add the printed entry to `trusted-keys.json` under `keys` and commit it. Installs from that commit on trust packs
   signed with the key.
5. Set the Actions variable `KNOWLEDGE_NIGHTLY` to `on`. The workflow `.github/workflows/knowledge-nightly.yml` runs
   at 03:17 UTC, or by hand from the Actions tab.

Each run writes a report to the run summary. When the pack changed, it publishes the release `knowledge-v<pack>`
(the pack file and report) and updates `latest.json` in the release `knowledge-latest`, which is where installs look
(`KNOWLEDGE_PACK_URL`). An unsigned run publishes nothing.

## Run it yourself

    npm run knowledge:aggregate -- --from app/fixtures/knowledge --out knowledge-out    # the test fixtures
    npm run knowledge:aggregate -- --from r2 --out knowledge-out                        # R2_* in .env

Add `--godot` (with `GODOT_PATH`) to measure candidates by rendering, which is what allows auto-promotion.
Self-hosters run the same script on their own bucket, sign with their own key, and point their installs at their own
`latest.json` with `KNOWLEDGE_PACK_URL` and `KNOWLEDGE_PUBLIC_KEYS`.

## Optional: a monthly lesson pass with your own AI

The nightly lessons are deterministic. Once a month you can give the latest `report.md` (or the lessons of the
current pack) to your own Claude through MCP and have it write clearer lessons into `lessons.json` here, in the same
shape. Commit the file: the next nightly run puts them into the pack. A lesson with the id of a counted one replaces
its wording and keeps its counts; other ones are added as they are. Nothing of this runs automatically and nothing is
paid for by the project.

## Training readiness

Each run also counts the examples a generator could later learn from (a prompt with a kept effect at the bar, and
feedback with the fix people kept) and writes them as JSONL to `training/` next to the pack. The format is in
[docs/training-export.md](../docs/training-export.md). They are not part of the pack; the nightly workflow keeps them
as a 30-day run artifact only when the variable `KNOWLEDGE_TRAINING_EXPORT` is `on`.

## Later

A small judge model fine-tuned on the picks would be the next step, only if it pays off. The picks are kept in a shape
that allows it (`contribPick` in `app/shared/src/contribute.ts`); it is not built.
