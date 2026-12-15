# Performance

How fast the app starts, how the effects play, and whether a long session grows in memory, measured. The numbers
come from a cloud machine without a graphics card (an Intel Xeon at 2.1 to 2.3 GHz, the preview drawn in software), so they
are on the slow side of what you will see. On a laptop with a graphics card the live preview loads and plays much
faster; the CPU numbers are about the same or better.

The raw results are in [perf/](perf/). To measure your own machine:

    GODOT_PATH=/path/to/godot node scripts/perf-exemplars.mjs --out my-exemplars.json
    node scripts/perf-app.mjs start --url http://127.0.0.1:5173
    node scripts/perf-app.mjs soak --minutes 30 --url http://127.0.0.1:5173

## Start time

Production build, the API on the same machine, median of 5 runs ([perf/start.json](perf/start.json)):

| | first visit | reload |
|---|---|---|
| Projects page, listed | 0.14 s | 0.07 s |
| Studio, laid out and editable | 0.50 s | 1.1 s |
| Studio, live preview playing | 12.5 s | 12.2 s |

The preview's time is the game engine starting in the browser (about 40 MB of WebAssembly) and drawing in software.
With a graphics card it takes a few seconds. The studio is usable before the preview is ready: you can read and edit
the effect meanwhile.

The app's first download is 104 KB (compressed) instead of 222 KB before: the studio, the character page, the judge,
settings and the welcome load when you first open them.

## Effects at 60 frames per second

A 60 fps frame is 16.7 ms. Every one of the 90 exemplars (the finished effects you can start from) was played frame by
frame with the perf meter (`engine/tools/measure_perf.gd`), timing the effect's own work per frame
([perf/exemplars.json](perf/exemplars.json)):

| | median | 90 % of exemplars below | worst |
|---|---|---|---|
| average frame | 0.9 ms | | 8.3 ms |
| worst frame | 3.8 ms | 8.1 ms | 27.3 ms |

- **89 of 90** stay inside a 60 fps frame even at their worst frame, and 89 of 90 average under a quarter of a frame
  (4.2 ms), which leaves the rest for the game and the renderer.
- **The one that does not** is the realistic spin strike (worst frame 27 ms, 8 ms on average): two long weapon trails
  on the realistic character, which pose its skeleton dozens of times a frame. It hitches for a few frames at the
  swing on this machine.
- Weapon trails were much slower before this release (up to 97 ms a frame on the stylized dash, now 13 ms). They now
  pose only the character they follow, once per point; the pictures are exactly the same.

The draw calls, overdraw and fill of every exemplar are in the same file and checked against each style's budget, see
the developer notes in `docs/perf-budgets.md`.

## A 30-minute session

One browser tab worked through the sample project for 30 minutes like a user does: open an effect, play it, select
layers, hold and play on, back to the project, the next effect, without reloading
([perf/soak.json](perf/soak.json)).

| | after 3 minutes | after 30 minutes | per minute |
|---|---|---|---|
| Effects opened | 7 | 76 | |
| Page elements (DOM nodes) | 175 | 175 | 0 |
| Event listeners | 214 | 214 | 0 |
| JavaScript memory, after clean-up | 20.8 MB | 26.2 MB | +0.2 MB |
| Whole browser, with the preview | 1,326 MB | 1,377 MB | +2 MB, noisy |

No page errors. The app itself does not grow: the screens leave nothing behind when you switch effects. The small
steady rise is inside the preview's game engine, which keeps a table entry for every graphics object it ever made
(found by comparing two memory snapshots: the growing arrays are its WebGL buffer, texture, shader and program tables).
That is about 70 KB per effect opened, so a full working day of switching effects every 20 seconds adds around
100 MB. Reloading the page starts the tables afresh.
