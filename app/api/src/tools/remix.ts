// remix_effect (plan workstream B): "like this, but icier / bigger / faster / more debris / on the dash move". Three
// directions from app/api/src/remix, ranked by the judge when a model is trained (else by the rule ranking), and the
// best (or the one asked for) saved as the effect's next version.

import type { FxGraph } from '@fx/shared';
import { z } from 'zod';
import { badRequest } from '../errors';
import type { JudgeScoreValues } from '../judge';
import { DEFAULT_ELEMENTS_DIR, loadElementKits, type ElementKit } from '../remix/kits';
import { DIRECTIONS, readChanges, remixDirections, ruleRank, type Direction, type RemixResult } from '../remix/remix';
import type { CurrentUser } from './context';
import type { effectTools } from './effects';
import { parseInput } from './input';

type EffectTools = ReturnType<typeof effectTools>;

export const remixInput = z.strictObject({
  changes: z.string().trim().min(2).max(500),
  /** Save this direction instead of the best ranked one. */
  direction: z.enum(DIRECTIONS as [Direction, ...Direction[]]).optional(),
  /** A move of the project's characters to set every direction on. */
  moveId: z.string().min(1).optional(),
});

/** Scores a graph that is not saved: the judge's scoreGraph, or null when no model is trained. */
export type RemixScorer = (user: CurrentUser, input: { effectId: string; graph: FxGraph; task: string }) => Promise<JudgeScoreValues | null>;

/** Matches closer than this count as equal, and quality decides (as the agent's rank_variants). */
const MATCH_TIE = 0.05;

type Ranked = RemixResult & { rank: number; points: number | null; scores: JudgeScoreValues | null };

/** By the judge's match, then its quality; a direction it could not score goes last. */
function judgeRank(rs: (RemixResult & { scores: JudgeScoreValues | null })[]) {
  const m = (v: { scores: JudgeScoreValues | null }) => v.scores?.match?.score ?? -1;
  const q = (v: { scores: JudgeScoreValues | null }) => v.scores?.quality?.score ?? -1;
  return [...rs].sort((a, b) => (Math.abs(m(a) - m(b)) >= MATCH_TIE ? m(b) - m(a) : q(b) - q(a)));
}

export function remixTools(effects: EffectTools, dir: string = DEFAULT_ELEMENTS_DIR) {
  let cache: Map<string, ElementKit> | null = null;
  const kits = () => (cache ??= loadElementKits(dir));

  return {
    /** The element kits, short: what each brings and its three directions. */
    listElementKits(_user: CurrentUser) {
      return [...kits().values()].map((k) => ({
        element: k.element,
        title: k.title,
        parts: Object.fromEntries(Object.entries(k.parts).map(([name, p]) => [name, p.label])),
        directions: { close: k.directions.close, bold: k.directions.bold, other: k.directions.other },
        sound: k.sound,
      }));
    },

    /**
     * Three directions of a change to the effect's latest version, ranked (by the judge when `score` answers, else by
     * the rules), and one saved as the next version: the best, or `direction`.
     */
    async remixEffect(user: CurrentUser, input: { effectId: string } & Record<string, unknown>, opts: { score?: RemixScorer | undefined } = {}) {
      const { effectId, ...rest } = input;
      const v = parseInput(remixInput, rest);
      const effect = await effects.getEffect(user, { id: effectId });
      const latest = await effects.getVersion(user, { effectId: effect.id, number: 'latest' });
      const graph = latest.graph as FxGraph;
      const changes = readChanges(v.changes, kits());
      if (!changes.read.length) {
        throw badRequest(
          `Nothing in "${v.changes}" is a change remix knows. It reads an element (${[...kits().keys()].join(', ')}), ` +
            'bigger or smaller, faster or slower, more or less debris, less or no screen shake, brighter or darker, and "on the <name> move" with moveId.',
        );
      }
      let results = remixDirections(graph, changes, kits());
      const warnings: string[] = [];
      if (v.moveId) {
        const placed = [];
        for (const r of results) {
          const p = await effects.graphOnMove(user, { projectId: effect.projectId, graph: r.graph, moveId: v.moveId });
          placed.push({ ...r, graph: p.graph, changes: [...r.changes, `on ${p.character} ${p.move.replaceAll('_', ' ')}`] });
          warnings.push(...p.warnings);
        }
        results = placed;
      } else if (changes.move) {
        warnings.push(`"${changes.move}" names a move: pass its moveId (list_moves) to set the effect on it.`);
      }

      let ranked: Ranked[];
      let rankedBy: 'judge' | 'rules' = 'rules';
      const scored = opts.score
        ? await Promise.all(results.map(async (r) => ({ ...r, scores: await opts.score!(user, { effectId: effect.id, graph: r.graph, task: v.changes }) })))
        : null;
      if (scored && scored.some((s) => s.scores !== null)) {
        rankedBy = 'judge';
        ranked = judgeRank(scored).map((r, i) => ({ ...r, rank: i + 1, points: null }));
      } else {
        ranked = ruleRank(results, graph).map((r, i) => ({ ...r, rank: i + 1, scores: null }));
      }

      const pick = v.direction ? ranked.find((r) => r.direction === v.direction)! : ranked[0]!;
      const version = await effects.createVersion(user, {
        effectId: effect.id,
        graph: pick.graph,
        note: `Remix "${v.changes}": ${pick.label}`.slice(0, 500),
      });
      return {
        version,
        saved: pick.direction,
        rankedBy,
        read: changes.read,
        unread: changes.unread,
        warnings,
        directions: ranked.map((r) => ({
          rank: r.rank,
          direction: r.direction,
          label: r.label,
          changes: r.changes,
          gained: r.gained,
          layers: r.graph.layers.length,
          ...(r.scores ? { match: r.scores.match, quality: r.scores.quality } : { points: r.points }),
          sound: r.sound,
          graph: r.graph,
        })),
      };
    },
  };
}
