// npm run mcp-parity: the ten bench briefs through the in-app effect agent and through the MCP server, the same
// decisions on both paths (the playbook's order of work), with the stand-in model and the stand-in renderer. It
// compares the saved effects, the scores and how many tool calls and how much answer text each path needs. Without
// Godot and a trained judge the scores are the stand-ins' and say nothing about quality; what the report shows is that
// the two paths do the same work and what each costs in calls. Writes docs/mcp-parity.md and
// bench/out/mcp-parity/report.json.

import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { FxGraph } from '@fx/shared';
import { createAgent } from '@fx/api/src/agent';
import { loadBriefs } from '@fx/api/src/agent/bench';
import { createStandInRenderer } from '@fx/api/src/agent/render';
import { createStandInClient, type ScriptRequest, type ScriptTurn } from '@fx/api/src/agent/standin';
import { DEFAULT_ENGINE_DIR } from '@fx/api/src/compose/engine';
import { jsonOf, makeEnv, repo, textOf } from '../test/helpers';

/** The timing verdict of a critic's answer: check_motion and render_clip carry it under timing, render: true on its check line. */
function verdictOf(text: string): string | null {
  for (const line of text.split('\n')) {
    const body = line.startsWith('check: ') ? line.slice(7) : line;
    if (!body.startsWith('{')) continue;
    try {
      const o = JSON.parse(body) as { timing?: { verdict?: unknown }; verdict?: unknown };
      const v = o.timing && typeof o.timing === 'object' ? o.timing.verdict : o.verdict;
      if (typeof v === 'string') return v === 'Timing checks pass.' ? 'pass' : v.replace(/^(\d+) failing and (\d+) warning timing checks?: /, '$1 fail, $2 warn: ').replace(/\.$/, '');
    } catch {
      // not JSON
    }
  }
  return null;
}

type Step = { name: string; input: Record<string, unknown> };
type PathResult = { calls: number; answerChars: number; images: number; version: number; graph: FxGraph; exemplar: string | null; score: number | null; timing: string | null; errors: string[] };

const EDIT = { graph: { scale: 0.95 } }; // one change the playbook's numbers ask of most effects (rings inside the frame)
const NOTE = 'Parity run: started from the nearest exemplar and scaled it to 0.95 so it stays inside the frame. Made by the stand-in model.';

const env = await makeEnv({ library: { file: join(repo, 'effects/library/library.json'), texDir: join(DEFAULT_ENGINE_DIR, 'tex') } });
const renderer = createStandInRenderer();
const briefs = await loadBriefs();
const rows: { brief: string; description: string; app: PathResult; mcp: PathResult; mcpRender: PathResult; same: boolean }[] = [];

/** An effect with the brief's description and its committed reference pictures, as the bench sets it up. */
async function setup(b: (typeof briefs)[number], projectId: string) {
  const made = await env.tools.createEffect(env.user, { projectId, name: b.name.replace(/^\d+-/, '').replaceAll('-', ' '), description: b.description });
  const refs = [];
  for (const r of b.references) {
    const { asset } = await env.tools.uploadAsset(env.user, { projectId, fileName: r.file, stream: createReadStream(join(b.dir, r.file)) });
    refs.push({ assetId: asset.id, role: r.role ?? b.role, ...(r.note ? { note: r.note } : {}) });
  }
  await env.tools.putEffectReferences(env.user, { effectId: made.effect.id, references: refs });
  return { effectId: made.effect.id, refs: refs.length, words: b.description };
}

/** The in-app path: the agent with a stand-in model that takes the playbook's steps. */
async function inApp(effectId: string, refs: number, words: string): Promise<PathResult> {
  const plan: ScriptTurn[] = [
    { text: 'Plan: anticipation, impact, body, decay. Looking at the references.', tools: Array.from({ length: refs }, (_, i) => ({ name: 'view_reference', input: { number: i + 1 } })) },
    { tools: [{ name: 'get_effect_catalogue', input: {} }] },
    { tools: [{ name: 'start_from_exemplar', input: {} }] },
    { tools: [{ name: 'find_assets', input: { query: words.split(/\W+/).slice(0, 6).join(' '), source: 'library', limit: 5 } }] },
    { tools: [{ name: 'update_layers', input: EDIT }] },
    { tools: [{ name: 'render_frames', input: {} }] },
    { tools: [{ name: 'check_motion', input: {} }] },
    { tools: [{ name: 'finish', input: { note: NOTE } }] },
  ];
  const standIn = createStandInClient((_req: ScriptRequest, turn) => plan[Math.min(turn, plan.length - 1)]!);
  const agent = createAgent(env.deps, env.tools, { client: standIn.client, model: 'claude-opus-5-5', limitUsdPerRun: 1, renderer, engineDir: DEFAULT_ENGINE_DIR });
  const run = await agent.start(env.user, { effectId });
  await agent.settle(run.id);
  const last = standIn.requests.at(-1)!;
  let answerChars = 0;
  let images = 0;
  const errors: string[] = [];
  let exemplar: string | null = null;
  let score: number | null = null;
  let timing: string | null = null;
  for (const m of last.messages) {
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const parts = typeof b.content === 'string' ? [{ type: 'text' as const, text: b.content }] : (b.content ?? []);
      for (const p of parts) {
        if (p.type === 'image') images += 1;
        if (p.type !== 'text') continue;
        answerChars += p.text.length;
        if (b.is_error) errors.push(p.text.slice(0, 120));
        const ex = /"exemplar":"([^"]+)"/.exec(p.text)?.[1];
        if (ex && !exemplar) exemplar = ex;
        const sc = /"score":\{"total":(\d+)/.exec(p.text)?.[1];
        if (sc) score = Number(sc);
        const v = verdictOf(p.text);
        if (v) timing = v;
      }
    }
  }
  const saved = await env.tools.getVersion(env.user, { effectId, number: 'latest' });
  const toolCalls = plan.slice(0, standIn.requests.length).reduce((n, t) => n + (t.tools?.length ?? 0), 0);
  return { calls: toolCalls, answerChars, images, version: saved.number, graph: saved.graph as FxGraph, exemplar, score, timing, errors };
}

/** The MCP path: the same decisions with the MCP tools, as the make_effect prompt lays them out. */
async function overMcp(effectId: string, refs: number, words: string, render: boolean): Promise<PathResult> {
  const client = await env.connect(env.user, { renderer, tmpDir: env.deps.tmpDir });
  const steps: Step[] = [
    { name: 'get_effect_references', input: { effectId } },
    ...Array.from({ length: refs }, (_, i) => ({ name: 'view_reference', input: { effectId, number: i + 1 } })),
    { name: 'get_effect_catalogue', input: { request: words } },
    { name: 'use_exemplar', input: { effectId } },
    { name: 'find_assets', input: { projectId: '', query: words.split(/\W+/).slice(0, 6).join(' '), source: 'library', limit: 5 } },
    ...(render
      ? [
          { name: 'update_effect_layers', input: { effectId, ...EDIT, render: true } },
          { name: 'render_frames', input: { effectId } },
        ]
      : [
          { name: 'update_effect_layers', input: { effectId, ...EDIT } },
          { name: 'render_frames', input: { effectId } },
          { name: 'render_clip', input: { effectId } },
        ]),
    { name: 'finish_effect', input: { effectId, note: NOTE } },
  ];
  const effect = await env.tools.getEffect(env.user, { id: effectId });
  let answerChars = 0;
  let images = 0;
  const errors: string[] = [];
  let exemplar: string | null = null;
  let score: number | null = null;
  let timing: string | null = null;
  for (const s of steps) {
    if (s.name === 'find_assets') s.input.projectId = effect.projectId;
    const r = (await client.callTool({ name: s.name, arguments: s.input })) as CallToolResult;
    const text = textOf(r);
    answerChars += text.length;
    images += r.content.filter((c) => c.type === 'image').length;
    if (r.isError) errors.push(`${s.name}: ${text.slice(0, 120)}`);
    if (s.name === 'use_exemplar' && !r.isError) exemplar = jsonOf(r).exemplar?.name ?? jsonOf(r).exemplar ?? null;
    const sc = /"score":\{"total":(\d+)/.exec(text)?.[1];
    if (sc) score = Number(sc);
    const v = verdictOf(text);
    if (v) timing = v;
  }
  const saved = await env.tools.getVersion(env.user, { effectId, number: 'latest' });
  return { calls: steps.length, answerChars, images, version: saved.number, graph: saved.graph as FxGraph, exemplar: typeof exemplar === 'string' ? exemplar : null, score, timing, errors };
}

/** The graph without what differs by run only (asset ids and sounds are not made here; names are the effect's). */
const comparable = (g: FxGraph) => JSON.stringify(g);

const project = await env.tools.createProject(env.user, { name: 'MCP parity' });
for (const b of briefs) {
  const a = await setup(b, project.id);
  const m = await setup(b, project.id);
  const mr = await setup(b, project.id);
  const app = await inApp(a.effectId, a.refs, a.words);
  const mcp = await overMcp(m.effectId, m.refs, m.words, false);
  const mcpRender = await overMcp(mr.effectId, mr.refs, mr.words, true);
  rows.push({ brief: b.name, description: b.description, app, mcp, mcpRender, same: comparable(app.graph) === comparable(mcp.graph) && comparable(mcp.graph) === comparable(mcpRender.graph) });
  console.error(`${b.name}: app ${app.calls} calls, mcp ${mcp.calls}, mcp+render ${mcpRender.calls}, same effect: ${rows.at(-1)!.same}`);
}
await env.close();

const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
const lines = [
  '# MCP parity report',
  '',
  'Generated by `npm run mcp-parity` (app/mcp/scripts/parity.ts). The ten bench briefs, each made three times with the same',
  'decisions: by the effect agent inside the app (stand-in model playing the playbook\'s order of work), over MCP with the',
  'same steps one to one, and over MCP with `render: true` on the edit (the edit and the critic in one call).',
  '',
  'Steps on every path: look at each reference, read the catalogue, start from the nearest exemplar, look for a library',
  'asset to reuse, one edit (scale 0.95), the contact sheet, the critic on timing, finish with a note. Sound is left out',
  '(no sound engine in this run), and so are variants (no trained judge). The renderer is the stand-in: scores and timing',
  'verdicts are the stand-in\'s, so they show that the same checks run on both paths, not how good an effect is. A real',
  'comparison needs Godot (`GODOT_PATH`), a trained judge and a Claude key on both paths.',
  '',
  '| Brief | Exemplar (app / MCP) | Same effect | Calls app / MCP / MCP+render | Answer text app / MCP / MCP+render (characters) | Rule score app / MCP | Timing verdict app / MCP / MCP+render |',
  '|---|---|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.brief} | ${r.app.exemplar ?? '-'} / ${r.mcp.exemplar ?? '-'} | ${r.same ? 'yes' : '**no**'} | ${r.app.calls} / ${r.mcp.calls} / ${r.mcpRender.calls} | ${r.app.answerChars} / ${r.mcp.answerChars} / ${r.mcpRender.answerChars} | ${r.app.score ?? '-'} / ${r.mcp.score ?? '-'} | ${r.app.timing ?? '-'} / ${r.mcp.timing ?? '-'} / ${r.mcpRender.timing ?? '-'} |`,
  ),
  `| **All** | | ${rows.filter((r) => r.same).length} of ${rows.length} | ${sum((r) => r.app.calls)} / ${sum((r) => r.mcp.calls)} / ${sum((r) => r.mcpRender.calls)} | ${sum((r) => r.app.answerChars)} / ${sum((r) => r.mcp.answerChars)} / ${sum((r) => r.mcpRender.answerChars)} | | |`,
  '',
  'Same effect: the saved graph of the last version is identical on all three paths.',
  '',
  ...(rows.some((r) => r.app.errors.length + r.mcp.errors.length + r.mcpRender.errors.length)
    ? ['Tool errors:', '', ...rows.flatMap((r) => [...r.app.errors.map((e) => `- ${r.brief} (app): ${e}`), ...r.mcp.errors.map((e) => `- ${r.brief} (MCP): ${e}`), ...r.mcpRender.errors.map((e) => `- ${r.brief} (MCP+render): ${e}`)]), '']
    : ['No tool errors on any path.', '']),
  'Why MCP needs one call more per effect: get_effect_references (the in-app agent gets the description and the list of',
  'references in its first message), and finish_effect cannot fold into the last edit because a version over MCP is saved',
  'at every edit. `render: true` takes one call back (the edit and the critic in one answer).',
  '',
];
await writeFile(join(repo, 'docs/mcp-parity.md'), lines.join('\n'));
await mkdir(join(repo, 'bench/out/mcp-parity'), { recursive: true });
await writeFile(join(repo, 'bench/out/mcp-parity/report.json'), JSON.stringify(rows.map(({ app, mcp, mcpRender, ...r }) => ({ ...r, app: { ...app, graph: undefined }, mcp: { ...mcp, graph: undefined }, mcpRender: { ...mcpRender, graph: undefined } })), null, 1));
console.error('Wrote docs/mcp-parity.md and bench/out/mcp-parity/report.json');
