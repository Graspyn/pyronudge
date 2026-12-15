// Which views an effect graph was looked at from, so the critic can ask for a second angle before an effect is called
// done. One camera hides what a card or a ribbon looks like edge-on, what stands only in the picture plane and how far
// a ring really reaches; the game camera and the three-quarter view both look from above the same side, so at least
// one of the two views must come from another direction (side, front or top).

import { createHash } from 'node:crypto';
import type { FxGraph } from '@fx/shared';
import type { ViewName } from './render';

/** The views that look from another direction than the game camera and the three-quarter view. */
export const OTHER_DIRECTIONS: readonly ViewName[] = ['side', 'front', 'top'];

/** At least two views, and at least one of them from another direction than the game camera. */
export function enoughViews(seen: Iterable<ViewName>): boolean {
  const s = new Set(seen);
  return s.size >= 2 && OTHER_DIRECTIONS.some((v) => s.has(v));
}

/**
 * Parameters that only colour or light a layer: a change of them shows the same shapes from every direction, so views
 * seen before it still count (spec 93d: a recolour asked for a second view again; spec 96c: a light's energy, a
 * layer's opacity, the glow of a flipbook and the grade asked again on nearly every effect of the rerun).
 */
const COLOUR_ONLY = new Set([
  'ramp_lo',
  'ramp_hi',
  'tint',
  'color_jitter',
  'brightness',
  'intensity',
  'cool',
  'light',
  'mid',
  'shadow',
  'heat_min',
  'heat_max',
  'body_ramp',
  'halo_ramp',
  'puff_heat',
  'opacity',
  'energy',
  'color_at',
  'color',
  'sheet_glow',
  'glow_lo',
  'glow_hi',
]);

/** A grade layer only colours the screen: all of it is colour (lift is a height on a ground mark or a bolt ring). */
const GRADE = new Set(['lift', 'gamma', 'gain', 'saturation', 'contrast', 'amount']);

const colourOnly = (type: unknown, k: string) => COLOUR_ONLY.has(k) || (type === 'grade' && GRADE.has(k));

/** Graph fields that only colour or light the whole effect (the finish pass of spec 96a), for the views record. */
const COLOUR_ONLY_GRAPH = new Set(['finish']);

const hash = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('hex');

/**
 * A graph's identity for the views record: the same layers and timing are the same effect, whatever the version
 * number, colours, light or sound (spec 95c: auto_sound before finish_effect asked for the second view again).
 */
export function graphKey(graph: FxGraph | unknown): string {
  const { name: _name, palette: _palette, sounds: _sounds, ...rest } = (graph ?? {}) as Record<string, unknown>;
  for (const k of COLOUR_ONLY_GRAPH) delete rest[k];
  const layers = Array.isArray(rest.layers)
    ? rest.layers.map((l) => (l && typeof l === 'object' ? Object.fromEntries(Object.entries(l as Record<string, unknown>).filter(([k]) => !colourOnly((l as { type?: unknown }).type, k))) : l))
    : rest.layers;
  return hash({ ...rest, layers });
}

/**
 * A graph's identity for the look check (spec 96b): colour and light count here, because a fire washed to cream or a
 * funnel too faint to read is what the eye answers no to, and a recolour is the fix (spec 96c: the views key held a
 * colour-only fix as the same graph). Only the name and the sound are left out.
 */
export function lookKey(graph: FxGraph | unknown): string {
  const { name: _name, sounds: _sounds, ...rest } = (graph ?? {}) as Record<string, unknown>;
  return hash(rest);
}

/** The record of views per graph, bounded (the oldest graphs are forgotten first). */
export class ViewsSeen {
  private readonly map = new Map<string, Set<ViewName>>();
  constructor(private readonly max = 500) {}

  add(graph: FxGraph | unknown, views: Iterable<ViewName>, scope = ''): void {
    const k = scope + graphKey(graph);
    const set = this.map.get(k) ?? new Set<ViewName>();
    for (const v of views) set.add(v);
    this.map.delete(k);
    this.map.set(k, set);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }

  get(graph: FxGraph | unknown, scope = ''): ViewName[] {
    return [...(this.map.get(scope + graphKey(graph)) ?? [])];
  }

  enough(graph: FxGraph | unknown, scope = ''): boolean {
    return enoughViews(this.get(graph, scope));
  }
}
