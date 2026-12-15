# Documentation

**Using PyroNudge:** start with the [user guide](user/README.md): [getting started](user/getting-started.md),
[connect your Claude](user/connect-your-claude.md) and [export to your game](user/export.md).

**Reference:**

- [fxgraph-0.2.md](fxgraph-0.2.md): the effect graph format (layers, parameters, stage, timing)
- [mcp.md](mcp.md): the MCP server and its tools
- [privacy.md](privacy.md): what is stored and what is (not) sent
- [sound.md](sound.md), [shader-code.md](shader-code.md), [make-mesh.md](make-mesh.md),
  [mesh-materials.md](mesh-materials.md): the generators the AI can use

**Design notes.** The other files here are the engineering notes written while the studio was built: how each look
(stylized, semi-real, anime) was reached, the quality bar, performance budgets and the token cost of a generation.
They explain why the code does what it does. The screenshots and renders they were written with are not part of this
repository; the scripts in `scripts/` that made them write them again.
