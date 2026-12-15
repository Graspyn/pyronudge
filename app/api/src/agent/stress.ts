// The stress set (docs/any-shape-any-motion.md, step 3): twelve hard briefs, each built by the AI path (plan_parts, the
// playbook's shape recipes, the layer schema) into bench/stress/<name>/effect.fx.json. This renders every one in the
// engine the way the agent sees its work: a grid from four views (game, three_quarter, side, top) and the timing
// critic (render_clip), and writes docs/stress/<name>.jpg, docs/stress/results.json and docs/stress/README.md with
// the plan, the critic's verdict and the honest pass / weak / fail note kept in each brief.json.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { parseGraph, type FxGraph } from '@fx/shared';
import { loadExemplars, rankExemplars, DEFAULT_EXEMPLARS_DIR } from '../tools/exemplars';
import { planParts } from './parts';
import { CLIP_TAIL_S, stripTimes, type Renderer, type ViewName } from './render';
import { lookAtMotion, readExemplarTimings, type TimingReport } from './timing';

export const STRESS_VIEWS: ViewName[] = ['game', 'three_quarter', 'side', 'top'];

export type StressBrief = {
  /** The brief as a user would write it. */
  brief: string;
  /** The honest verdict after looking at the grid and the critic: pass, weak or fail. */
  verdict?: 'pass' | 'weak' | 'fail';
  /** Why, in a sentence or two. */
  note?: string;
  /** What is weak: the next backlog. */
  weak?: string[];
};

export type StressResult = {
  name: string;
  brief: string;
  plan: { part: string; fit: string; recipe?: string }[];
  cannot: string[];
  unknown: string[];
  layers: number;
  critic: { verdict: string; exemplar: string | null; checks: { check: string; verdict: string; say: string }[] };
  verdict: StressBrief['verdict'] | null;
  note: string;
  weak: string[];
  grid: string;
};

export function readStressSet(dir: string): { name: string; brief: StressBrief; graph: FxGraph }[] {
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, 'effect.fx.json')))
    .sort()
    .map((name) => {
      const brief = JSON.parse(readFileSync(join(dir, name, 'brief.json'), 'utf8')) as StressBrief;
      const parsed = parseGraph(JSON.parse(readFileSync(join(dir, name, 'effect.fx.json'), 'utf8')));
      if (!parsed.ok) throw new Error(`${name}: ${parsed.issues.join('; ')}`);
      return { name, brief, graph: parsed.graph };
    });
}

/** The exemplar the critic compares a graph's timing with: the nearest one with measured facts. */
function exemplarFor(graph: FxGraph, text: string) {
  const timings = readExemplarTimings(join(DEFAULT_EXEMPLARS_DIR, 'clips'));
  for (const m of rankExemplars(loadExemplars(), { text: `${text} ${graph.name ?? ''}`, stylePack: graph.style_pack, role: graph.role })) {
    const t = timings[m.exemplar.name];
    if (t) return { name: m.exemplar.name, facts: t.facts };
  }
  return null;
}

/** What plan_parts makes of a brief, in short: the parts it named (once each), what it cannot do, what it did not know. */
export function stressPlan(text: string): Pick<StressResult, 'plan' | 'cannot' | 'unknown'> {
  const plan = planParts(text);
  return {
    plan: plan.parts.flatMap((p) => p.matches.map((m) => ({ part: m.part, fit: m.fit, ...(m.recipe ? { recipe: m.recipe } : {}) }))).filter((m, i, a) => a.findIndex((x) => x.part === m.part) === i),
    cannot: plan.cannot.map((c) => c.part),
    unknown: plan.unknown,
  };
}

export async function runStress(o: { dir: string; outDir: string; renderer: Renderer; only?: string; log?: (s: string) => void }): Promise<StressResult[]> {
  const log = o.log ?? (() => {});
  await mkdir(o.outDir, { recursive: true });
  const results: StressResult[] = [];
  for (const { name, brief, graph } of readStressSet(o.dir)) {
    if (o.only && !name.includes(o.only)) continue;
    log(`${name}: ${brief.brief}`);
    const texDir = await mkdtemp(join(tmpdir(), 'fx-stress-'));
    let report: TimingReport;
    try {
      const length = typeof graph.length === 'number' ? graph.length : 1;
      const look = await lookAtMotion(o.renderer, graph, {
        texDir,
        context: { exemplar: exemplarFor(graph, brief.brief) },
        strip: { times: stripTimes(6, 0, length + CLIP_TAIL_S), views: STRESS_VIEWS },
      });
      report = look.report;
      await sharp(look.strip!).jpeg({ quality: 78 }).toFile(join(o.outDir, `${name}.jpg`));
    } finally {
      await rm(texDir, { recursive: true, force: true });
    }
    results.push({
      name,
      brief: brief.brief,
      ...stressPlan(brief.brief),
      layers: graph.layers.length,
      critic: { verdict: report.verdict, exemplar: report.exemplar, checks: report.checks.filter((c) => c.verdict !== 'ok' && c.verdict !== 'info') },
      verdict: brief.verdict ?? null,
      note: brief.note ?? '',
      weak: brief.weak ?? [],
      grid: `${name}.jpg`,
    });
    log(`  critic: ${report.verdict}`);
  }
  return results;
}

/** docs/stress/README.md from the results (and the web player's frame times, when measured). */
export function stressReadme(results: StressResult[], web?: { effect: string; processMs: number; fps: number; note: string } | null): string {
  const count = (v: string) => results.filter((r) => r.verdict === v).length;
  const rows = results.map((r) => {
    const parts = r.plan.map((p) => `${p.part} (${p.fit}${p.recipe ? `, ${p.recipe}` : ''})`).join('; ');
    return `| [${r.name}](${r.grid}) | ${r.brief} | ${parts || 'nothing named'}${r.cannot.length ? `; cannot: ${r.cannot.join(', ')}` : ''} | ${r.critic.verdict} | **${r.verdict ?? 'unjudged'}**: ${r.note} |`;
  });
  const backlog = results.flatMap((r) => r.weak.map((w) => `- ${r.name}: ${w}`));
  const details = results.map((r) => {
    const checks = r.critic.checks.length ? r.critic.checks.map((c) => `  - ${c.verdict} ${c.check}: ${c.say}`).join('\n') : '  - every timing check ok';
    return `### ${r.name}\n\n${r.brief}\n\n![${r.name} from four views](${r.grid})\n\nRows: game, three_quarter, side, top. Critic (timing against ${r.critic.exemplar ?? 'no exemplar'}): ${r.critic.verdict}\n\n${checks}\n\nVerdict: **${r.verdict ?? 'unjudged'}**. ${r.note}`;
  });
  return `# Stress set: any shape, any motion

Twelve hard briefs (docs/any-shape-any-motion.md, step 3), each built by the AI path: plan_parts split the brief into
parts and pointed each at blocks and a shape recipe, the effect was composed from those recipes and the layer schema,
then rendered from four views with the timing critic. The graphs are in \`bench/stress/<name>/effect.fx.json\`, the
verdicts in each \`brief.json\`. Run again with \`npm run stress\` (needs Godot; \`-- --only <name>\` for one).

Verdicts: ${count('pass')} pass, ${count('weak')} weak, ${count('fail')} fail.
${web ? `\nWeb player: the heaviest effect, ${web.effect}, takes ${web.processMs.toFixed(1)} ms of engine script time per frame (\`window.fxPlayer.processMs\`) and plays at ${web.fps.toFixed(1)} fps; ${web.note}\n` : ''}
| effect | brief | plan_parts | critic | verdict |
|---|---|---|---|---|
${rows.join('\n')}

## Backlog (the weak parts)

${backlog.length ? backlog.join('\n') : '- nothing weak'}

## Each effect

${details.join('\n\n')}
`;
}
