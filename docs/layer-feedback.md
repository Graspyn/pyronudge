# Layer feedback with chips (spec 97a)

Feedback that is cheap to give and cheap to learn from: the user clicks a layer (or the whole effect), picks chips and
may add a sentence; the AI gets it as a request aimed at that layer; with consent the outcome becomes training data.

## The chips

`app/shared/src/feedback.ts` holds them as data: an id, the label the studio shows and what it asks of the AI.
Wrong shader/material, too small, too big, too slow, too fast, wrong colour, reads badly from the main camera, too
busy, too plain, looks cheap, great. Add one there and the studio, the request text, the bundle schema and the
aggregator pick it up. "Great" and the chips that ask for a fix exclude each other.

## In the studio

- The drafts live in the edited document (`Doc.notes` in `StudioPage.tsx`), keyed by the studio's layer id, so
  `Ctrl+Z` / `Ctrl+Y` undo and redo them; typing a sentence is one step. They never make the effect unsaved.
- "Send feedback" (MCP) or "Fix with AI" (in-app agent) sends every note as one request: the text from
  `feedbackRequestText` (layers numbered from 1, as people count) and the notes themselves (`feedback: { notes }`,
  indexes from 0, as the tools count). Sending clears the drafts as one more undo step.
- Praise only ("great", no sentence) asks no AI: `POST /api/effects/:id/feedback` records it.

## For the AI

- In-app agent: the first message gets a `<feedback>` block naming the layer indexes and chips, plus hints.
- MCP: `get_studio_requests` returns `feedback: { notes, hints }` with each request; a sampling client runs the
  same agent with the same block.
- Hints (`feedbackHints`, `app/api/src/knowledge/feedback.ts`) come from the knowledge pack's `stats.json`
  (`feedback`, per `chip|layer kind`): the fixes people kept most for the same chip on the same kind of layer, and the
  ones they undid.

## Collection (with consent only, spec 94c)

A `feedback` item (`contribFeedback` in `app/shared/src/contribute.ts`): target (`layer` or `effect`), layer kind and
index, chips, the sentence (scrubbed like a prompt), the graph before and its hash, the AI's version made for it and
its hash, whether the user kept it, and who made it (`app` or `mcp`). It is settled on the user's next save after the
AI's version: back to the graph before is undone, anything else is kept. Nothing is recorded without the user's yes.

## Aggregator and training readiness

The nightly aggregator counts per `chip|layer kind` how often the fix was kept and which atomic changes were kept or
undone (`stats.feedback`), turns fixes kept three times on two installs into lessons, and writes the generator-ready
examples to `training/` (docs/training-export.md). Nothing is trained.
