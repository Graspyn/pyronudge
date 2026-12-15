// check_bar (spec 92e): the critic's look at an effect against its look's bar. Measures what the rubric reads, scores
// it, and puts the effect side by side with the look's three north stars at the same beats from the look's main
// camera. The effect agent and the MCP server both call this; it renders, so it needs a renderer with clips.

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, type FxGraph } from '@fx/shared';
import { loadExemplars } from '../tools/exemplars';
import { barAnswer, LOOK_TEXT, lookOf, MAIN_VIEW, scoreBar, type BarReport } from './bar';
import { compareSheet, compareWithStars, exemplarBar, measureBar, northStars, readBarOverride, readExemplarBars, type BarMeasure } from './north-star';
import type { PerfReport } from './perf';
import type { Renderer } from './render';
import { closenessAnswer, exemplarCloseness } from './skeleton';
import type { TimingFacts } from './timing';

export type CheckBarDeps = {
  renderer: Renderer;
  tmpDir: string;
  /** Writes the graph's own textures (asset:<id>) into a folder for the engine. */
  writeTextures: (graph: FxGraph, dir: string) => Promise<unknown>;
  /** measure_perf of the graph; absent: the perf criterion is not measured. */
  measurePerf?: ((graph: FxGraph) => Promise<PerfReport>) | undefined;
  /** DATA_DIR/judge/bar.json: the weights and north stars the owner's picks calibrated. */
  barFile?: string | null | undefined;
  exemplarsDir?: string | undefined;
};

export type CheckBarResult = {
  report: BarReport;
  /** The tool answer: the rubric in short, the north stars and the gap to them per criterion. */
  answer: Record<string, unknown>;
  /** The side-by-side sheet (JPEG), null when it was not asked for or failed. */
  sheet: Buffer | null;
  /** What the rubric read (spec 95b: the prove bench keeps it, so the rubric can be recalibrated without rendering). */
  measure: BarMeasure & { starCoverage: number | null };
};

/** The median of the north stars' peak coverage (their cached measures), null when none is cached. */
export function starCoverage(covs: (number | null | undefined)[]): number | null {
  const v = covs.filter((c): c is number => typeof c === 'number' && c > 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/**
 * The latest measured rubric reports by graph (canonical JSON hash), so a contribution of an effect the critic looked at
 * can carry its full bar scores (spec 94c) without rendering again. Small and in memory: lost on restart, which only
 * means the contribution falls back to the scores the graph alone gives.
 */
const RECENT_BARS = 200;
const recentBars = new Map<string, BarReport>();
export const barKey = (graph: unknown) => createHash('sha256').update(canonicalJson(graph)).digest('hex').slice(0, 32);
export function rememberBar(graph: unknown, report: BarReport): void {
  const key = barKey(graph);
  recentBars.delete(key);
  recentBars.set(key, report);
  while (recentBars.size > RECENT_BARS) recentBars.delete(recentBars.keys().next().value!);
}
export const recentBar = (graph: unknown): BarReport | null => recentBars.get(barKey(graph)) ?? null;

export async function checkBar(
  deps: CheckBarDeps,
  graph: FxGraph,
  o: { signal?: AbortSignal | undefined; timing?: TimingFacts | null; perf?: PerfReport | null; compare?: boolean; label?: string; text?: string | undefined } = {},
): Promise<CheckBarResult> {
  const override = readBarOverride(deps.barFile);
  const look = lookOf(graph.style_pack);
  await mkdir(deps.tmpDir, { recursive: true });
  const dir = await mkdtemp(join(deps.tmpDir, 'bar-'));
  try {
    await deps.writeTextures(graph, dir);
    const m = await measureBar(deps.renderer, graph, {
      texDir: dir,
      signal: o.signal,
      timing: o.timing ?? null,
      perf: o.perf ?? null,
      measurePerf: deps.measurePerf ? () => deps.measurePerf!(graph) : undefined,
      text: o.text,
    });
    const stars = northStars(look, { override, ...(deps.exemplarsDir ? { dir: deps.exemplarsDir } : {}) });
    const bars = readExemplarBars(deps.exemplarsDir ? join(deps.exemplarsDir, 'clips') : undefined);
    const starCov = starCoverage(stars.map((s) => bars[s.name]?.screen?.peakCoverage));
    const report = scoreBar({ graph, ...m, starCoverage: starCov, ...(o.text ? { text: o.text } : {}) }, override?.weights);
    rememberBar(graph, report);
    const exemplars = loadExemplars(deps.exemplarsDir);
    const starBars = stars.map((s) => exemplarBar(s.name, { override, bars, ...(deps.exemplarsDir ? { dir: deps.exemplarsDir } : {}) }));
    let sheet: Buffer | null = null;
    if (o.compare !== false) {
      const starGraphs = stars
        .map((s, i) => ({ name: s.name, graph: exemplars.find((e) => e.name === s.name)?.graph, score: starBars[i]?.score ?? null }))
        .filter((s): s is { name: string; graph: FxGraph; score: number | null } => Boolean(s.graph));
      sheet = await compareSheet(deps.renderer, graph, {
        texDir: dir,
        signal: o.signal,
        stars: starGraphs,
        score: report.score,
        label: o.label ?? 'this effect',
        cacheDir: join(deps.tmpDir, 'north-star-frames'),
      })
        .then((r) => r.sheet)
        .catch(() => null);
    }
    // spec 93b: nearly a copy of an exemplar is not the effect the request asked for
    const close = exemplarCloseness(graph, exemplars.map((e) => ({ name: e.name, graph: e.graph })));
    const answer = {
      ...barAnswer(report),
      ...(close?.tooClose ? { tooCloseToExemplar: closenessAnswer(close) } : {}),
      northStars: stars.map((s, i) => ({ name: s.name, why: s.why, score: starBars[i]?.score ?? null, from: s.from })),
      vsNorthStars: compareWithStars(report, starBars),
      ...(sheet
        ? {
            sheet: `Above: this effect (top row) and the ${stars.length} north stars of the ${look} look, each at its own beats (just before the hit, the hit, the body, the turn into the fade, the late fade, the end), from the ${MAIN_VIEW[look]} camera. Compare shape language, colour, how dense it is and how big it reads; close the biggest gap first.`,
          }
        : {}),
      how: `${LOOK_TEXT[look].title}. ${close?.tooClose ? 'First make it its own (tooCloseToExemplar). ' : ''}Fix the parts under fix first (biggest weight first), then check_bar again. At the bar: ${'7.5'} or more with no criterion under 5; a criterion under 4 (a stream or a column without its body, for one) puts it below.`,
    };
    return { report, answer, sheet, measure: { ...m, starCoverage: starCov } };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
