// What feedback taught (spec 97a), as pure functions: per chip and layer kind, which fixes the AI made for feedback
// and whether people kept them; lessons from the fixes kept often; and the hints retrieval gives the AI when the same
// chip is left on the same kind of layer again. Deterministic: the same items give the same numbers and sentences.

import {
  chipSpec,
  keepRate,
  type FeedbackChip,
  type FeedbackNote,
  type FeedbackStats,
  type KnowledgeLesson,
  type KnowledgeStats,
} from '@fx/shared';
import { graphChanges, phrase } from './learn';

/** The stats key of a chip on a layer kind (`effect` for the whole effect). */
export const feedbackKey = (chip: string, kind: string | null) => `${chip}|${kind ?? 'effect'}`;

/** Fixes kept per stats entry (the most kept first). */
const FIXES_PER_KEY = 12;

/**
 * The fix the AI made for a note, as atomic changes (`sparks.size up`, `+layer smoke`): for a layer, the changes to
 * layers of its kind, or every change when it fixed it elsewhere; for the whole effect, every change.
 */
export function feedbackFix(before: unknown, after: unknown, layerKind: string | null): string[] {
  const all = graphChanges(before, after);
  if (!layerKind) return all;
  const own = all.filter((c) => c.startsWith(`${layerKind}.`) || c === `+layer ${layerKind}` || c === `-layer ${layerKind}`);
  return own.length ? own : all;
}

/** One settled feedback item for the statistics (praise has no change and is not counted here). */
export type FeedbackOutcome = { chips: string[]; layerKind: string | null; before: unknown; after: unknown; kept: boolean; install: string };

/**
 * Counts per chip and layer kind how often the change was kept, and per fix how often it was kept, plus lessons: a
 * fix kept `minFixes` times from `minInstalls` installs for the same chip and kind, and kept more often than undone.
 */
export function buildFeedback(items: FeedbackOutcome[], o: { minFixes?: number; minInstalls?: number; perKey?: number } = {}): { stats: FeedbackStats; lessons: KnowledgeLesson[] } {
  const minFixes = o.minFixes ?? 3;
  const minInstalls = o.minInstalls ?? 2;
  type Tally = { kept: number; undone: number; installs: Set<string> };
  const tally = (): Tally => ({ kept: 0, undone: 0, installs: new Set() });
  const acc = new Map<string, Tally & { fixes: Map<string, Tally> }>();
  for (const it of items) {
    const fix = feedbackFix(it.before, it.after, it.layerKind);
    for (const chip of new Set(it.chips)) {
      if (chip === 'great') continue;
      const key = feedbackKey(chip, it.layerKind);
      const a = acc.get(key) ?? { ...tally(), fixes: new Map<string, Tally>() };
      a[it.kept ? 'kept' : 'undone'] += 1;
      a.installs.add(it.install);
      for (const c of fix) {
        const f = a.fixes.get(c) ?? tally();
        f[it.kept ? 'kept' : 'undone'] += 1;
        f.installs.add(it.install);
        a.fixes.set(c, f);
      }
      acc.set(key, a);
    }
  }
  const stats: FeedbackStats = {};
  const lessons: KnowledgeLesson[] = [];
  for (const [key, a] of [...acc.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    const fixes = [...a.fixes.entries()].sort(([ca, fa], [cb, fb]) => fb.kept - fa.kept || fa.undone - fb.undone || ca.localeCompare(cb)).slice(0, FIXES_PER_KEY);
    stats[key] = {
      kept: a.kept,
      undone: a.undone,
      rate: keepRate(a.kept, a.undone),
      fixes: Object.fromEntries(fixes.map(([c, f]) => [c, { kept: f.kept, undone: f.undone, rate: keepRate(f.kept, f.undone) }])),
    };
    const [chip, kind] = key.split('|') as [FeedbackChip, string];
    const best = fixes.filter(([, f]) => f.kept >= minFixes && f.installs.size >= minInstalls && f.kept > f.undone).slice(0, o.perKey ?? 2);
    for (const [change, f] of best) {
      const label = chipSpec(chip).label.toLowerCase();
      lessons.push({
        id: `feedback|${key}|${change}`,
        look: 'any',
        part: `Feedback: ${label}`,
        change,
        text: `When people say "${label}" about ${kind === 'effect' ? 'the whole effect' : `a ${kind} layer`}, ${phrase(change)} was kept in ${f.kept} of ${f.kept + f.undone} fixes from ${f.installs.size} installs.`,
        fixes: f.kept,
        installs: f.installs.size,
      });
    }
  }
  return { stats, lessons };
}

/**
 * What retrieval gives the AI for feedback (the in-app agent's first message, the MCP request): per note and chip,
 * the fixes people kept most for the same chip on the same layer kind, and the ones they undid. Empty without data.
 */
export function feedbackHints(stats: Pick<KnowledgeStats, 'feedback'>, notes: readonly FeedbackNote[], max = 8): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of notes) {
    const kind = n.target.scope === 'layer' ? n.target.type : null;
    for (const chip of n.chips) {
      if (chip === 'great') continue;
      const key = feedbackKey(chip, kind);
      if (seen.has(key)) continue;
      seen.add(key);
      const s = stats.feedback?.[key];
      if (!s) continue;
      const entries = Object.entries(s.fixes);
      const kept = entries.filter(([, f]) => f.kept >= 2 && f.rate >= 0.6).sort(([a, x], [b, y]) => y.kept - x.kept || a.localeCompare(b)).slice(0, 3);
      const undone = entries.filter(([, f]) => f.undone >= 2 && f.rate <= 0.4).sort(([a, x], [b, y]) => y.undone - x.undone || a.localeCompare(b)).slice(0, 2);
      if (!kept.length && !undone.length) continue;
      const where = kind ? `${kind} layers` : 'whole effects';
      const parts = [
        ...(kept.length ? [`people kept ${kept.map(([c, f]) => `${phrase(c)} (${f.kept} of ${f.kept + f.undone})`).join(', ')}`] : []),
        ...(undone.length ? [`they undid ${undone.map(([c, f]) => `${phrase(c)} (${f.undone} of ${f.kept + f.undone})`).join(', ')}`] : []),
      ];
      out.push(`"${chipSpec(chip).label}" on ${where}: ${parts.join('; ')}.`);
      if (out.length >= max) return out;
    }
  }
  return out;
}
