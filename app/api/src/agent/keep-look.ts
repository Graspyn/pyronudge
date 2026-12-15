// Keeping an effect's look when the agent changes it. A request like "make the meteor shower better" asks for the same
// effect, done better: the same style pack, the same kind of shapes. The agent once answered such a request by moving a
// stylized meteor shower into the anime look (an anime exemplar, cel shading, glints), which scored and looked worse
// than the version it started from. These checks keep a change run in the effect's own look unless the request names
// another one, and say when the result scores below the start.

import { styleFamily, styleInText, type FxGraph } from '@fx/shared';
import { lookOf, type BarReport } from './bar';
import { packInText } from '../remix/style-packs';

/**
 * Whether a request asks for another look than the effect's own: it names a style pack other than the effect's
 * (anime, manga, painterly, pixel, hologram, dark fantasy) or a style family other than the effect's (realistic for a
 * stylized effect, stylized or cartoon for a realistic one).
 */
export function asksForOtherLook(text: string | null | undefined, stylePack: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  const own = (stylePack ?? '').trim().toLowerCase();
  const pack = packInText(text);
  if (pack && pack.pack.id !== own) return true;
  const family = styleInText(text);
  return family !== null && family !== styleFamily(own);
}

/** Layer kinds that belong to the anime and manga looks (docs/anime-look.md). */
const ANIME_KINDS = new Set(['slash', 'glint', 'glyph', 'impact_frame', 'stylize']);

/** What in a graph belongs to the anime look, as short words: the kinds, cel shading, cel and anime sheets, anime palettes. */
export function animeMarks(graph: FxGraph): Set<string> {
  const out = new Set<string>();
  if (typeof graph.palette === 'string' && graph.palette.startsWith('anime_')) out.add(`palette ${graph.palette}`);
  for (const l0 of graph.layers) {
    const l = l0 as Record<string, unknown>;
    const type = String(l.type);
    if (ANIME_KINDS.has(type)) out.add(`${type} layers`);
    const mat = l.material as Record<string, unknown> | undefined;
    if (l.cel === true || (typeof l.cel === 'number' && l.cel > 0) || (mat && typeof mat === 'object' && mat.cel)) out.add('cel shading');
    for (const v of Object.values(l)) {
      if (typeof v === 'string' && /^lib_(cel|anime)_/.test(v)) out.add(`${v.replace(/_[a-z]+$/, '')} sheets`);
    }
  }
  return out;
}

/**
 * What a changed graph took from another look than the start's: a new style pack, or (for an effect not in the
 * anime look) anime marks the start did not have. Empty: it kept its look.
 */
export function lookDrift(start: FxGraph, now: FxGraph): string[] {
  const out: string[] = [];
  const from = String(start.style_pack ?? 'stylized-mobile');
  const to = String(now.style_pack ?? 'stylized-mobile');
  if (from !== to) out.push(`the style pack changed from ${from} to ${to}`);
  if (lookOf(start.style_pack) !== 'anime') {
    const before = animeMarks(start);
    const added = [...animeMarks(now)].filter((m) => !before.has(m));
    if (added.length) out.push(`it took parts of the anime look: ${added.join(', ')}`);
  }
  return out;
}

/** Below the start by more than this (0 to 10) counts as worse: the rubric's own rounding. */
export const WORSE_BY = 0.05;

/** The bar of a changed graph against the bar of the version the run started from. */
export function againstStart(start: Pick<BarReport, 'score' | 'criteria'>, now: Pick<BarReport, 'score' | 'criteria'>) {
  const worse = now.score < start.score - WORSE_BY;
  const was = new Map(start.criteria.map((c) => [c.criterion, c.score]));
  const dropped = now.criteria
    .map((c) => ({ criterion: c.criterion, start: was.get(c.criterion) ?? null, now: c.score }))
    .filter((c) => c.start !== null && c.now !== null && c.now < c.start - WORSE_BY);
  return { worse, start: start.score, now: now.score, dropped };
}
