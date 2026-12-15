// Pure helpers for editing an effect graph in the studio. Nothing here touches React or the player.

import { LAYER_PARAMS, type FxGraph, type FxLayer, type ParamSpec } from '@fx/shared';

/** The engine stores numbers with 6 decimals; the editor rounds the same way. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Frame step of the timeline: 1/60 s. */
export const FRAME = 1 / 60;

export function paramsOf(type: string): ParamSpec[] {
  const params = LAYER_PARAMS[type];
  return params ? [...params.values()] : [];
}

export function specOf(type: string, name: string): ParamSpec | undefined {
  return LAYER_PARAMS[type]?.get(name);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (typeof a === 'number' && typeof b === 'number') return round6(a) === round6(b);
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

/** Rounds numbers (and numbers inside vectors) to 6 decimals; ints stay whole. */
export function normalizeValue(spec: ParamSpec, value: unknown): unknown {
  const fix = (n: unknown, int: boolean) => (typeof n === 'number' && Number.isFinite(n) ? (int ? Math.round(n) : round6(n)) : n);
  switch (spec.type) {
    case 'float':
      return fix(value, false);
    case 'int':
      return fix(value, true);
    case 'vec2':
    case 'vec3':
    case 'color':
      return Array.isArray(value) ? value.map((v) => fix(v, false)) : value;
    case 'vec2i':
      return Array.isArray(value) ? value.map((v) => fix(v, true)) : value;
    default:
      return value;
  }
}

/** The value the layer uses for a parameter: its own value or the default. */
export function valueOf(layer: FxLayer, spec: ParamSpec): unknown {
  return Object.hasOwn(layer, spec.name) ? layer[spec.name] : spec.default;
}

/**
 * A copy of the layer with the parameter set. A value equal to the default removes the key, so saved files stay
 * minimal. Key order follows the schema, as the engine writes it.
 */
export function setParam(layer: FxLayer, name: string, value: unknown): FxLayer {
  const spec = specOf(layer.type, name);
  if (!spec) return layer;
  const v = normalizeValue(spec, value);
  const out: FxLayer = { type: layer.type };
  for (const p of paramsOf(layer.type)) {
    if (p.name === name) {
      if (!sameValue(v, p.default)) out[p.name] = v;
    } else if (Object.hasOwn(layer, p.name)) {
      out[p.name] = layer[p.name];
    }
  }
  // keys the schema does not know (should not happen in valid graphs) are kept at the end, untouched
  for (const [k, val] of Object.entries(layer)) if (!(k in out) && k !== name && !specOf(layer.type, k)) out[k] = val;
  return out;
}

/** Display name of a layer: its `name` if it has one, else the type and the first texture name. */
export function layerName(layer: FxLayer): string {
  if (typeof layer.name === 'string' && layer.name) return layer.name;
  const tex =
    (Array.isArray(layer.textures) && typeof layer.textures[0] === 'string' && layer.textures[0]) ||
    (typeof layer.texture === 'string' && layer.texture) ||
    (typeof layer.head_texture === 'string' && layer.head_texture) ||
    '';
  // a texture the AI made is named by an id; the Inspector and "Made for this effect" show its file name
  return tex ? `${layer.type} · ${/^asset:/i.test(tex) ? 'AI texture' : tex}` : layer.type;
}

export const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function layerStart(layer: FxLayer): number {
  return num(valueOf(layer, specOf(layer.type, 'start') ?? { name: 'start', type: 'float', default: 0 }), 0);
}

/** Life of the layer in seconds, or null when the layer type has no `life` (for example shake). */
export function layerLife(layer: FxLayer): number | null {
  const spec = specOf(layer.type, 'life');
  if (!spec) return null;
  return num(valueOf(layer, spec), 0);
}

export function graphLength(graph: FxGraph): number {
  return num(graph.length, 1);
}

/** Largest number of layers active at the same time (a layer is active from start to start + life). */
export function layersAtOnce(layers: FxLayer[]): number {
  const events: [number, number][] = [];
  for (const l of layers) {
    const s = layerStart(l);
    const life = layerLife(l) ?? 0.1;
    events.push([s, 1], [s + Math.max(life, 1e-6), -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let max = 0;
  for (const [, d] of events) {
    cur += d;
    max = Math.max(max, cur);
  }
  return max;
}

/** Snaps a time to 1/60 s unless `free` (Alt held). Never below 0. */
export function snapTime(t: number, free = false): number {
  const v = Math.max(0, t);
  return free ? round6(v) : round6(Math.round(v / FRAME) * FRAME);
}

/** The graph that goes to the player: hidden layers left out. The saved graph keeps them. */
export function playableGraph(graph: FxGraph, hidden: ReadonlySet<number>): FxGraph {
  if (hidden.size === 0) return graph;
  return { ...graph, layers: graph.layers.filter((_, i) => !hidden.has(i)) };
}

/**
 * The choices of a select parameter. Int parameters list "Label:value" pairs; string parameters (anchor, start_at,
 * format 0.2) list the values themselves, and the empty value reads "(none)".
 */
export function parseChoices(spec: ParamSpec): { label: string; value: number | string }[] | null {
  if (!spec.choices?.length) return null;
  if (spec.type === 'string') return spec.choices.map((c) => ({ label: c === '' ? '(none)' : c, value: c }));
  return spec.choices.map((c) => {
    const i = c.lastIndexOf(':');
    return { label: c.slice(0, i), value: Number(c.slice(i + 1)) };
  });
}

/** The parameters for the inspector: the ones present in the layer first, then all others. */
export function splitParams(layer: FxLayer): { present: ParamSpec[]; rest: ParamSpec[] } {
  const all = paramsOf(layer.type);
  // the layer's colour is always shown first, set or not: it is the first thing people look for
  const shown = (p: ParamSpec) => Object.hasOwn(layer, p.name) || p.name === 'palette';
  return {
    present: [...all.filter((p) => p.name === 'palette'), ...all.filter((p) => shown(p) && p.name !== 'palette')],
    rest: all.filter((p) => !shown(p)),
  };
}

/** "size_to" -> "Size to" */
export const paramLabel = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replace(/_/g, ' ');

export function formatNumber(n: number, int = false): string {
  if (int) return String(Math.round(n));
  const r = round6(n);
  return Number.isInteger(r) ? r.toFixed(1) : String(r);
}

// ---- multi-layer edits (pure; the studio wraps each in one history step) ------------------------------------------

/** The editable document: the graph and one stable id per layer, in file order. */
export type LayerDoc = { graph: FxGraph; ids: string[] };

/** Removes the layers with these ids. */
export function removeLayers(d: LayerDoc, remove: ReadonlySet<string>): LayerDoc {
  const keep = d.ids.map((id) => !remove.has(id));
  return {
    graph: { ...d.graph, layers: d.graph.layers.filter((_, i) => keep[i]) },
    ids: d.ids.filter((_, i) => keep[i]),
  };
}

/** Puts a copy of each chosen layer right after its original. `makeId` gives the ids of the copies, in file order. */
export function duplicateLayers(d: LayerDoc, pick: ReadonlySet<string>, makeId: () => string): { doc: LayerDoc; newIds: string[] } {
  const layers: FxLayer[] = [];
  const ids: string[] = [];
  const newIds: string[] = [];
  d.graph.layers.forEach((l, i) => {
    const id = d.ids[i]!;
    layers.push(l);
    ids.push(id);
    if (pick.has(id)) {
      const copy = makeId();
      layers.push(structuredClone(l));
      ids.push(copy);
      newIds.push(copy);
    }
  });
  return { doc: { graph: { ...d.graph, layers }, ids }, newIds };
}

/** Sets `start` of several layers at once (index to new start). */
export function setStarts(d: LayerDoc, starts: ReadonlyMap<number, number>): LayerDoc {
  let changed = false;
  const layers = d.graph.layers.map((l, i) => {
    const s = starts.get(i);
    if (s === undefined) return l;
    const next = setParam(l, 'start', s);
    if (next !== l) changed = true;
    return next;
  });
  return changed ? { ...d, graph: { ...d.graph, layers } } : d;
}

/**
 * New starts for a group drag: the dragged bar goes to `target`; the others keep their distance to it. The group
 * never moves before time 0.
 */
export function groupStarts(origin: ReadonlyMap<number, number>, dragged: number, target: number): Map<number, number> {
  const s0 = origin.get(dragged) ?? 0;
  const lowest = Math.min(...origin.values());
  const delta = Math.max(target - s0, -lowest);
  const out = new Map<number, number>();
  for (const [i, s] of origin) out.set(i, round6(Math.max(0, s + delta)));
  return out;
}

/** The ids from `a` to `b` in file order, both included (empty when either is unknown). */
export function idRange(ids: string[], a: string, b: string): string[] {
  const i = ids.indexOf(a);
  const j = ids.indexOf(b);
  if (i < 0 || j < 0) return [];
  return ids.slice(Math.min(i, j), Math.max(i, j) + 1);
}
