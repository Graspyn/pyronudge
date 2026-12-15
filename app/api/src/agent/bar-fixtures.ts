// The rubric's fixtures (spec 95b): the after graphs of the prove bench (bench/prove/<look>/<id>/) with the eye's
// verdict (after.json) and what the rubric measured on them (after.measure.json, npm run bar-fixtures). The bar test
// holds the rubric to the eye with them, without rendering.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseGraph } from '@fx/shared';
import type { BarInputs } from './bar';

export const PROVE_DIR = resolve(import.meta.dirname, '../../../../bench/prove');

export type EyeVerdict = 'at' | 'near' | 'below';
export type ProveFixture = { id: string; look: string; brief: string; eye: EyeVerdict; note: string; inputs: BarInputs; hash: string | null };

/**
 * Every brief with a graph, an eye verdict and a measure: the 93d results (`after`, the default) or the 95c rerun
 * (`run95`, spec 96a: the rubric passed 16 of its 18 where the eye passed 6).
 */
export function proveFixtures(dir: string = PROVE_DIR, run: 'after' | 'run95' = 'after'): ProveFixture[] {
  const read = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
  const briefs = JSON.parse(readFileSync(join(dir, 'briefs.json'), 'utf8')) as { id: string; look: string; brief: string }[];
  const out: ProveFixture[] = [];
  for (const b of briefs) {
    const at = (f: string) => join(dir, b.id, f);
    if (!existsSync(at(`${run}.fx.json`)) || !existsSync(at(`${run}.json`)) || !existsSync(at(`${run}.measure.json`))) continue;
    const p = parseGraph(read(at(`${run}.fx.json`)));
    if (!p.ok) throw new Error(`${b.id}: ${p.issues.join('; ')}`);
    const verdict = read(at(`${run}.json`));
    const m = read(at(`${run}.measure.json`)) as Omit<BarInputs, 'graph'> & { hash?: string };
    out.push({
      id: b.id,
      look: b.look,
      brief: b.brief,
      eye: verdict.eye as EyeVerdict,
      note: String(verdict.note ?? ''),
      hash: m.hash ?? null,
      inputs: { graph: p.graph, timing: m.timing ?? null, screen: m.screen ?? null, side: m.side ?? null, perf: m.perf ?? null, starCoverage: m.starCoverage ?? null, bodies: m.bodies ?? null },
    });
  }
  return out;
}
