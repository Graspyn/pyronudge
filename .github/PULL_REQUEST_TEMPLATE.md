## What and why

<!-- One topic per pull request. What changes for the user, and why. -->

## Screenshots or a short clip

<!-- For anything you can see in the studio or the player. -->

## Checks

- [ ] `npm run lint`, `npm run typecheck`, `npm test` pass
- [ ] `npm run e2e` passes (or the change cannot affect the app)
- [ ] `engine/` changed: `check_graph.gd` 115 / 0, `cues_one.gd -- --check` 0 differ, and the stylized set stays pixel-identical (CI runs `scripts/pixel-identity.mjs`)
- [ ] No names of other games, studios, films or brands (`npm run check:names`)
- [ ] New dependency or asset: its licence is in `THIRD_PARTY.md` (or it is made here and CC0)
- [ ] No keys, personal paths or files over 5 MB
