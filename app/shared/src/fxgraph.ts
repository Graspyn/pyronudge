// Zod schema for effect graph files (`*.fx.json`, format "fxgraph", versions 0.1 and 0.2; docs/fxgraph-0.2.md).
// A 0.1 file is a 0.2 file without the optional fields; upgradeGraph() marks a graph as 0.2 when it is saved.
//
// Top-level fields are checked strictly. Layer parameters are checked against effects/schema/layers.json, which the
// engine writes from its layer scripts: unknown parameter names are an error and value types must match.
// This file only reads the format; it never changes it.

import { z } from 'zod';
import rawLayerSchema from '../../../effects/schema/layers.json' with { type: 'json' };
import rawStageSchema from '../../../effects/schema/stage.json' with { type: 'json' };

/** `color` is [r, g, b, a], each 0 to 1 (a 0 often means "not set: from the palette", spec 92c). */
export const PARAM_TYPES = ['float', 'int', 'bool', 'string', 'vec2', 'vec3', 'vec2i', 'color', 'array', 'object'] as const;
export type ParamType = (typeof PARAM_TYPES)[number];

const materialFieldSchema = z.object({ type: z.enum(['float', 'bool', 'string', 'vec2', 'vec3']), default: z.unknown() });

const curveFieldSchema = z.object({ type: z.string(), default: z.unknown(), doc: z.string() });
const curveFieldsSchema = z.record(z.string(), z.record(z.string(), curveFieldSchema));

const layerSchemaFile = z.object({
  format: z.literal('fxschema'),
  graph_version: z.string(),
  /** curve specs (engine/fx/fx_curves.gd, docs/any-shape-any-motion.md): sources, mods and the copy fields */
  curves: z
    .object({ sources: curveFieldsSchema, mods: curveFieldsSchema, copy: z.record(z.string(), curveFieldSchema) })
    .optional(),
  /** deformers (engine/fx/fx_deform.gd): the `deform` list of mesh, sweep and instances layers */
  deformers: z
    .object({ max: z.number(), common: z.record(z.string(), curveFieldSchema), types: curveFieldsSchema })
    .optional(),
  /** groups and fields of a layer's `material` stack (engine/fx/fx_material.gd, docs/mesh-materials.md) */
  material: z.record(z.string(), z.record(z.string(), materialFieldSchema)).optional(),
  /** the finishing passes (engine/fx/fx_finish.gd, docs/finishing.md): each look's settings per pass */
  finish: z
    .object({
      passes: z.array(z.string()),
      looks: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.union([z.number(), z.string()])))),
    })
    .optional(),
  layers: z.record(
    z.string(),
    z.array(
      z.object({
        name: z.string(),
        type: z.enum(PARAM_TYPES),
        default: z.unknown(),
        choices: z.array(z.string()).optional(),
      }),
    ),
  ),
});

/**
 * `choices` of an int parameter lists "Label:value" pairs, e.g. `["Rock:0", "Crystal:1"]`; of a string parameter the
 * allowed values themselves, e.g. `["spawn", "continuous"]`.
 */
export type ParamSpec = { name: string; type: ParamType; default: unknown; choices?: string[] };

/** Layer types and their parameters, as read from effects/schema/layers.json. */
export const LAYER_PARAMS: Readonly<Record<string, ReadonlyMap<string, ParamSpec>>> = Object.fromEntries(
  Object.entries(layerSchemaFile.parse(rawLayerSchema).layers).map(([type, params]) => [
    type,
    new Map(params.map((p) => [p.name, p as ParamSpec])),
  ]),
);

export const LAYER_TYPES = Object.keys(LAYER_PARAMS);

/** The material stack's groups and fields, as read from effects/schema/layers.json. */
export const MATERIAL_GROUPS: Readonly<Record<string, Readonly<Record<string, z.infer<typeof materialFieldSchema>>>>> =
  layerSchemaFile.parse(rawLayerSchema).material ?? {};

export type CurveField = z.infer<typeof curveFieldSchema>;

/** Curve sources, mods and copy fields (engine/fx/fx_curves.gd), as read from effects/schema/layers.json. */
export const CURVE_SPEC: {
  sources: Readonly<Record<string, Readonly<Record<string, CurveField>>>>;
  mods: Readonly<Record<string, Readonly<Record<string, CurveField>>>>;
  copy: Readonly<Record<string, CurveField>>;
} = layerSchemaFile.parse(rawLayerSchema).curves ?? { sources: {}, mods: {}, copy: {} };

/** Deformer types and their fields (engine/fx/fx_deform.gd), as read from effects/schema/layers.json. */
export const DEFORM_SPEC: {
  max: number;
  common: Readonly<Record<string, CurveField>>;
  types: Readonly<Record<string, Readonly<Record<string, CurveField>>>>;
} = layerSchemaFile.parse(rawLayerSchema).deformers ?? { max: 6, common: {}, types: {} };

/** The finishing passes and each look's settings (engine/fx/fx_finish.gd), as read from effects/schema/layers.json. */
export const FINISH_SPEC: {
  passes: readonly string[];
  looks: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number | string>>>>>>;
} = layerSchemaFile.parse(rawLayerSchema).finish ?? { passes: [], looks: {} };

/** What is wrong with a graph's `finish` (docs/finishing.md): unknown passes, looks or settings, values of the wrong type. */
export function finishProblems(f: unknown): string[] {
  if (typeof f === 'boolean') return [];
  if (!f || typeof f !== 'object' || Array.isArray(f)) return ['finish must be true, false or an object of passes'];
  const out: string[] = [];
  const looks = Object.keys(FINISH_SPEC.looks);
  for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
    if (k === 'look') {
      if (typeof v !== 'string' || !looks.includes(v)) out.push(`finish.look must be one of ${looks.join(', ')}`);
      continue;
    }
    if (!FINISH_SPEC.passes.includes(k)) {
      out.push(`finish: unknown pass "${k}" (known: ${FINISH_SPEC.passes.join(', ')}, look)`);
      continue;
    }
    if (typeof v === 'boolean') continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      out.push(`finish.${k} must be true, false or an object of settings`);
      continue;
    }
    const known = FINISH_SPEC.looks[looks[0] ?? '']?.[k] ?? {};
    for (const [field, val] of Object.entries(v as Record<string, unknown>)) {
      if (!(field in known)) out.push(`finish.${k}: unknown setting "${field}" (known: ${Object.keys(known).join(', ')})`);
      else if (typeof val !== typeof known[field]) out.push(`finish.${k}.${field} must be a ${typeof known[field]}`);
    }
  }
  return out;
}

const motionSpecFile = z.object({
  common: z.record(z.string(), z.object({ default: z.unknown(), doc: z.string() })),
  types: z.record(z.string(), z.object({ doc: z.string(), ease: z.number(), fields: z.record(z.string(), z.object({ default: z.unknown(), doc: z.string() })) })),
});

/** Stage motion types and their fields (engine/fx/fx_motions.gd), as read from effects/schema/stage.json. */
export const MOTION_SPEC: z.infer<typeof motionSpecFile> = motionSpecFile.parse(
  (rawStageSchema as { motions?: unknown }).motions ?? { common: {}, types: {} },
);

/** Layer parameters that hold curve specs: a list (`curves`) or one (`curve`, `emit_curve`). */
export const CURVE_PARAMS = ['curves', 'curve', 'emit_curve'] as const;

const isPoint = (v: unknown) =>
  typeof v === 'string' ||
  isNumTuple(v, 3, false) ||
  (!!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { anchor?: unknown }).anchor === 'string');

function curveValueMatches(f: CurveField, v: unknown): boolean {
  switch (f.type) {
    case 'float':
      return isNum(v);
    case 'bool':
      return typeof v === 'boolean';
    case 'string':
      return typeof v === 'string';
    case 'vec3':
      return isNumTuple(v, 3, false);
    case 'point':
      return isPoint(v);
    default:
      return Array.isArray(v);
  }
}

function keysProblems(keys: unknown, fields: Readonly<Record<string, CurveField>>, where: string): string[] {
  if (keys === undefined) return [];
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return [`${where}.keys must be an object`];
  const out: string[] = [];
  for (const [name, list] of Object.entries(keys)) {
    const f = fields[name];
    if (!f || !['float', 'vec3'].includes(f.type)) {
      out.push(`${where}.keys: "${name}" is not a number or vector field here`);
      continue;
    }
    const ok =
      Array.isArray(list) &&
      list.length > 0 &&
      list.every((k) => Array.isArray(k) && (k.length === 2 || k.length === 3) && isNum(k[0]) && (isNum(k[1]) || isNumTuple(k[1], 3, false)));
    if (!ok) out.push(`${where}.keys["${name}"] must be a list of [k, value] or [k, value, ease]`);
  }
  return out;
}

/**
 * What is wrong with a layer's `deform` list (docs/any-shape-any-motion.md): too many entries, unknown types or fields,
 * values of the wrong type, a curve deformer's curve.
 */
export function deformProblems(list: unknown, where = 'deform'): string[] {
  if (!Array.isArray(list)) return [`${where} must be a list`];
  const out: string[] = [];
  if (list.length > DEFORM_SPEC.max) out.push(`${where}: at most ${DEFORM_SPEC.max} deformers per layer`);
  list.forEach((d, i) => {
    const at = `${where}[${i}]`;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return out.push(`${at} must be an object`);
    const type = (d as { type?: unknown }).type;
    const tf = typeof type === 'string' ? DEFORM_SPEC.types[type] : undefined;
    if (!tf) return out.push(`${at}: unknown deformer type ${JSON.stringify(type)} (known: ${Object.keys(DEFORM_SPEC.types).join(', ')})`);
    const fields = { ...DEFORM_SPEC.common, ...tf };
    for (const [k, v] of Object.entries(d)) {
      if (k === 'type' || k === 'keys') continue;
      const f = fields[k];
      if (!f) out.push(`${at}: unknown field "${k}" for deformer "${String(type)}" (known: ${Object.keys(fields).join(', ')}, keys)`);
      else if (type === 'curve' && k === 'curve') out.push(...curveProblems(v, `${at}.curve`));
      else if (f.type === 'string' && k === 'axis' && !['x', 'y', 'z'].includes(v as string)) out.push(`${at}.axis must be x, y or z`);
      else if (!curveValueMatches(f, v)) out.push(`${at}.${k} must be a ${f.type}`);
    }
    out.push(...keysProblems((d as { keys?: unknown }).keys, fields, at));
  });
  return out;
}

/**
 * What is wrong with a stage slot's `motions` list (engine/fx/fx_motions.gd): unknown types or fields, values of the
 * wrong type, an end before the start.
 */
export function motionProblems(list: unknown, where = 'motions'): string[] {
  if (!Array.isArray(list)) return [`${where} must be a list`];
  const out: string[] = [];
  if (list.length > 12) out.push(`${where}: at most 12 motions per character`);
  list.forEach((m, i) => {
    const at = `${where}[${i}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return out.push(`${at} must be an object`);
    const type = (m as { type?: unknown }).type;
    const spec = typeof type === 'string' ? MOTION_SPEC.types[type] : undefined;
    if (!spec) return out.push(`${at}: unknown motion type ${JSON.stringify(type)} (known: ${Object.keys(MOTION_SPEC.types).join(', ')})`);
    const fields = { ...MOTION_SPEC.common, ...spec.fields };
    for (const [k, v] of Object.entries(m)) {
      if (k === 'type') continue;
      const f = fields[k];
      if (!f) {
        out.push(`${at}: unknown field "${k}" for motion "${String(type)}" (known: ${Object.keys(fields).join(', ')})`);
        continue;
      }
      const d = f.default;
      if (k === 'curve') out.push(...curveProblems(v, `${at}.curve`));
      else if (k === 'from' || k === 'to') {
        if (!(isNum(v) || isNumTuple(v, 3, false) || (k === 'from' && v === 'other')))
          out.push(`${at}.${k} must be ${k === 'from' ? 'other or [x, y, z]' : 'a number or [x, y, z]'}`);
      } else if (k === 'axis') {
        if (!['up', 'forward', 'side'].includes(v as string)) out.push(`${at}.axis must be up, forward or side`);
      } else if (typeof d === 'number' && !isNum(v)) out.push(`${at}.${k} must be a number`);
      else if (typeof d === 'boolean' && typeof v !== 'boolean') out.push(`${at}.${k} must be true or false`);
    }
    const mm = m as { start?: unknown; end?: unknown };
    if (isNum(mm.start) && isNum(mm.end) && (mm.end as number) < (mm.start as number)) out.push(`${at}: end must not be before start`);
  });
  return out;
}

/**
 * What is wrong with a curve spec (docs/any-shape-any-motion.md): an unknown source or mod, unknown fields, values of the
 * wrong type. Points may be [x, y, z], an anchor name or {"anchor", "offset"}.
 */
export function curveProblems(spec: unknown, where = 'curve'): string[] {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return [`${where} must be an object`];
  const out: string[] = [];
  const d = spec as Record<string, unknown>;
  const source = typeof d.source === 'string' ? d.source : 'line';
  const fields = CURVE_SPEC.sources[source];
  if (!fields) return [`${where}: unknown source "${source}" (known: ${Object.keys(CURVE_SPEC.sources).join(', ')})`];
  for (const [name, value] of Object.entries(d)) {
    if (name === 'source' || name === 'keys') continue;
    if (name === 'mods') {
      if (!Array.isArray(value)) {
        out.push(`${where}.mods must be a list`);
        continue;
      }
      value.forEach((m, i) => {
        const at = `${where}.mods[${i}]`;
        if (!m || typeof m !== 'object' || Array.isArray(m)) return out.push(`${at} must be an object`);
        const type = (m as { type?: unknown }).type;
        const mf = typeof type === 'string' ? CURVE_SPEC.mods[type] : undefined;
        if (!mf) return out.push(`${at}: unknown mod type ${JSON.stringify(type)} (known: ${Object.keys(CURVE_SPEC.mods).join(', ')})`);
        for (const [k, v] of Object.entries(m)) {
          if (k === 'type' || k === 'keys') continue;
          const f = mf[k];
          if (!f) out.push(`${at}: unknown field "${k}" for mod "${String(type)}" (known: ${Object.keys(mf).join(', ')})`);
          else if (!curveValueMatches(f, v)) out.push(`${at}.${k} must be ${f.type === 'point' ? 'a point ([x, y, z], an anchor or {anchor, offset})' : `a ${f.type}`}`);
        }
        out.push(...keysProblems((m as { keys?: unknown }).keys, mf, at));
      });
      continue;
    }
    if (source === 'join' && name === 'parts') {
      if (!Array.isArray(value)) out.push(`${where}.parts must be a list of curves`);
      else value.forEach((p, i) => out.push(...curveProblems(p, `${where}.parts[${i}]`)));
      continue;
    }
    const f = fields[name] ?? CURVE_SPEC.copy[name];
    if (!f) out.push(`${where}: unknown field "${name}" for source "${source}" (known: ${[...Object.keys(fields), ...Object.keys(CURVE_SPEC.copy)].join(', ')}, mods, keys)`);
    else if (!curveValueMatches(f, value)) out.push(`${where}.${name} must be ${f.type === 'point' ? 'a point ([x, y, z], an anchor or {anchor, offset})' : `a ${f.type}`}`);
  }
  out.push(...keysProblems(d.keys, fields, where));
  return out;
}

function materialValueMatches(type: string, v: unknown): boolean {
  switch (type) {
    case 'float':
      return isNum(v);
    case 'bool':
      return typeof v === 'boolean';
    case 'string':
      return typeof v === 'string';
    case 'vec2':
      return isNumTuple(v, 2, false) || isNum(v);
    case 'vec3':
      return isNumTuple(v, 3, false) || isNum(v);
  }
  return false;
}

/** Named easings (engine/fx/fx_bounce.gd): a layer's `pop_ease` and the third entry of a material key. */
export const EASE_NAMES = ['linear', 'out', 'in', 'in_out', 'back', 'elastic', 'bounce', 'pop'] as const;

/**
 * What is wrong with a layer's `material` (docs/mesh-materials.md): unknown groups or fields, values of the wrong type,
 * and `keys` that name no animatable field or are not lists of [k, value], [k, value, ease] or [k, value, named ease,
 * amount]. Empty when it is fine.
 */
export function materialProblems(material: unknown): string[] {
  if (!material || typeof material !== 'object' || Array.isArray(material)) return ['material must be an object'];
  const out: string[] = [];
  for (const [group, fields] of Object.entries(material)) {
    if (group === 'keys') continue;
    const spec = MATERIAL_GROUPS[group];
    if (!spec) {
      out.push(`unknown material group "${group}" (known: ${Object.keys(MATERIAL_GROUPS).join(', ')}, keys)`);
      continue;
    }
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      out.push(`material.${group} must be an object`);
      continue;
    }
    for (const [field, value] of Object.entries(fields)) {
      const f = spec[field];
      if (!f) out.push(`unknown field "${field}" in material.${group} (known: ${Object.keys(spec).join(', ')})`);
      else if (!materialValueMatches(f.type, value))
        out.push(`material.${group}.${field} must be ${f.type === 'vec2' ? 'an array of 2 numbers' : f.type === 'vec3' ? 'an array of 3 numbers' : `a ${f.type === 'float' ? 'number' : f.type}`}`);
    }
  }
  const keys = (material as { keys?: unknown }).keys;
  if (keys !== undefined) {
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) out.push('material.keys must be an object');
    else
      for (const [path, list] of Object.entries(keys)) {
        const [group, field] = path.split('.');
        const f = group && field ? MATERIAL_GROUPS[group]?.[field] : undefined;
        if (!f || f.type === 'string') {
          out.push(`material.keys: "${path}" is not an animatable field (group.field, not a texture)`);
          continue;
        }
        const ok =
          Array.isArray(list) &&
          list.length > 0 &&
          list.every(
            (k) =>
              Array.isArray(k) &&
              k.length >= 2 &&
              k.length <= 4 &&
              isNum(k[0]) &&
              (isNum(k[1]) || typeof k[1] === 'boolean' || isNumTuple(k[1], 2, false) || isNumTuple(k[1], 3, false)) &&
              (k.length === 2 || isNum(k[2]) || (typeof k[2] === 'string' && (EASE_NAMES as readonly string[]).includes(k[2]))) &&
              (k.length < 4 || (typeof k[2] === 'string' && isNum(k[3]))),
          );
        if (!ok)
          out.push(
            `material.keys["${path}"] must be a list of [k, value], [k, value, ease] or [k, value, "${EASE_NAMES.join('|')}", amount]`,
          );
      }
  }
  return out;
}

/** The texture parameters of a layer type: `textures` (a list) and the single ones (`texture`, `head_texture`, ...). */
export function textureParams(layerType: string): { name: string; list: boolean }[] {
  return [...(LAYER_PARAMS[layerType]?.values() ?? [])]
    .filter((p) => p.name === 'textures' || p.name === 'texture' || p.name.endsWith('_texture'))
    .map((p) => ({ name: p.name, list: p.type === 'array' }));
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumTuple = (v: unknown, n: number, int: boolean) =>
  Array.isArray(v) && v.length === n && v.every((x) => isNum(x) && (!int || Number.isInteger(x)));

/** The JSON type an `array` parameter holds, taken from its default ("string", "number", ...); null if unknown. */
function arrayElementType(spec: ParamSpec): string | null {
  return Array.isArray(spec.default) && spec.default.length > 0 ? typeof spec.default[0] : null;
}

function describeType(spec: ParamSpec): string {
  switch (spec.type) {
    case 'float':
      return 'a number';
    case 'int':
      return 'a whole number';
    case 'bool':
      return 'true or false';
    case 'string':
      return spec.choices?.length ? `one of ${spec.choices.map((c) => JSON.stringify(c)).join(', ')}` : 'a string';
    case 'vec2':
      return 'an array of 2 numbers';
    case 'vec3':
      return 'an array of 3 numbers';
    case 'vec2i':
      return 'an array of 2 whole numbers';
    case 'color':
      return 'an array of 4 numbers (r, g, b, a)';
    case 'array': {
      const el = arrayElementType(spec);
      return el ? `an array of ${el}s` : 'an array';
    }
    case 'object':
      return 'an object';
  }
}

export function valueMatches(spec: ParamSpec, v: unknown): boolean {
  switch (spec.type) {
    case 'float':
      return isNum(v);
    case 'int':
      return isNum(v) && Number.isInteger(v);
    case 'bool':
      return typeof v === 'boolean';
    case 'string':
      return typeof v === 'string' && (!spec.choices?.length || spec.choices.includes(v));
    case 'vec2':
      return isNumTuple(v, 2, false);
    case 'vec3':
      return isNumTuple(v, 3, false);
    case 'vec2i':
      return isNumTuple(v, 2, true);
    case 'color':
      return isNumTuple(v, 4, false);
    case 'array': {
      if (!Array.isArray(v)) return false;
      const el = arrayElementType(spec);
      return el === null || v.every((x) => typeof x === el);
    }
    case 'object':
      return !!v && typeof v === 'object' && !Array.isArray(v);
  }
}

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** Versions this build reads; it always writes the last one. */
export const GRAPH_VERSIONS = ['0.1', '0.2'] as const;
export const GRAPH_VERSION = '0.2' as const;
export const ROLES = ['strike', 'cast', 'shot', 'hit', 'area', 'buff'] as const;
/** grit and calm are the look-aware sets of spec 93a: the semi-real look's dark stone ground, the anime look's calm ground. */
export const BACKDROPS = ['meadow', 'dark', 'neutral', 'grit', 'calm'] as const;
export const GROUNDS = ['meadow', 'dark', 'neutral', 'grit', 'calm', 'none'] as const;
export const SOUND_BUSES = ['sfx', 'impact', 'whoosh', 'ambience', 'voice'] as const;
export const CAMERA_EASES = ['linear', 'in', 'out', 'inout'] as const;

/** `default:fighter`, `default:target`, `none` or `asset:<id>`. */
const characterRef = z
  .string()
  .regex(/^(default:fighter|default:target|none|asset:[A-Za-z0-9_-]+)$/, 'must be default:fighter, default:target, none or asset:<id>');

/** A stage motion (docs/tendrils-water-pull.md): the slot is dragged to `to` between `start` and `end`. */
export const pullSchema = z
  .strictObject({
    /** where it ends up (effect space, m); a y below 0 sinks it into the floor */
    to: vec3,
    /** effect seconds */
    start: z.number().min(0),
    end: z.number().min(0),
    /** above 1 eases out, below 1 eases in (default 0.5: faster and faster) */
    ease: z.number().positive().optional(),
    /** height of the arc on the way (m) */
    lift: z.number().optional(),
    /** degrees turned about up on the way */
    spin: z.number().optional(),
    /** degrees leaned towards where it is pulled */
    tilt: z.number().optional(),
  })
  .refine((p) => p.end > p.start, { message: 'pull.end must be after pull.start' });

/** A slot's `motions` (docs/any-shape-any-motion.md): checked against effects/schema/stage.json. */
export const motionsSchema = z.array(z.record(z.string(), z.unknown())).superRefine((list, ctx) => {
  for (const message of motionProblems(list)) ctx.addIssue({ code: 'custom', message });
});

const stageSlot = z.strictObject({
  character: characterRef.optional(),
  animation: z.string().optional(),
  /** effect time (s) at which the animation's time 0 plays; missing = aligned automatically */
  start: z.number().optional(),
  speed: z.number().positive().optional(),
  position: vec3.optional(),
  /** degrees about +Y, 0 = looking along +X */
  facing: z.number().optional(),
  /** event times in animation seconds, overriding the character's own */
  events: z.record(z.string(), z.number()).optional(),
  /** reserved: size of the character (default 1) */
  scale: z.number().positive().optional(),
  /** a stage motion: the slot is dragged to `to` between `start` and `end` (docs/tendrils-water-pull.md) */
  pull: pullSchema.optional(),
  /** what the effect does to the body, in order (engine/fx/fx_motions.gd): knockback, lift, spin, slam, freeze, ... */
  motions: motionsSchema.optional(),
});

export const stageSchema = z.strictObject({
  performer: stageSlot.optional(),
  target: stageSlot.optional(),
  ground: z.enum(GROUNDS).optional(),
  backdrop: z.enum(BACKDROPS).optional(),
});

/** Reserved for later packages (sections 6.1 to 6.3): checked now, played later. */
const phaseSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  start: z.number(),
  end: z.number(),
  start_at: z.string().optional(),
  end_at: z.string().optional(),
});
export const soundSchema = z.strictObject({
  asset: z.string().regex(/^(asset|lib):.+$/, 'must be asset:<id> or lib:<name>'),
  start: z.number().optional(),
  start_at: z.string().optional(),
  gain: z.number().optional(),
  pitch: z.number().optional(),
  bus: z.enum(SOUND_BUSES).optional(),
});
/** A camera on a circle around a point or an anchor (engine/fx/fx_camera.gd): degrees and metres. */
const cameraOrbitSchema = z.strictObject({
  around: z.union([vec3, z.string()]).optional(),
  yaw: z.number().optional(),
  pitch: z.number().optional(),
  distance: z.number().positive().optional(),
});
const cameraKeySchema = z
  .strictObject({
    t: z.number(),
    start_at: z.string().optional(),
    position: vec3.optional(),
    orbit: cameraOrbitSchema.optional(),
    target: z.union([vec3, z.string()]),
    fov: z.number().positive(),
    ease: z.enum(CAMERA_EASES).optional(),
    cut: z.boolean().optional(),
  })
  .refine((k) => (k.position === undefined) !== (k.orbit === undefined), { message: 'a camera key needs position or orbit, not both' });
const cameraShakeSchema = z.strictObject({
  t: z.number(),
  start_at: z.string().optional(),
  strength: z.number().nonnegative(),
  decay: z.number().nonnegative().optional(),
  frequency: z.number().positive().optional(),
});
const cameraSchema = z.strictObject({ keys: z.array(cameraKeySchema), shake: z.array(cameraShakeSchema).optional() });

export const fxLayerSchema = z
  .looseObject({ type: z.string() })
  .superRefine((layer, ctx) => {
    const params = LAYER_PARAMS[layer.type];
    if (!params) {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        message: `unknown layer type "${layer.type}" (known: ${LAYER_TYPES.join(', ')})`,
      });
      return;
    }
    for (const [name, value] of Object.entries(layer)) {
      if (name === 'type') continue;
      const spec = params.get(name);
      if (!spec) {
        ctx.addIssue({ code: 'custom', path: [name], message: `unknown parameter "${name}" for layer type "${layer.type}"` });
      } else if (!valueMatches(spec, value)) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: `parameter "${name}" must be ${describeType(spec)}, got ${JSON.stringify(value)}`,
        });
      } else if (name === 'material') {
        for (const message of materialProblems(value)) ctx.addIssue({ code: 'custom', path: [name], message });
      } else if (name === 'curves' && Array.isArray(value)) {
        value.forEach((c, i) => {
          for (const message of curveProblems(c, `curves[${i}]`)) ctx.addIssue({ code: 'custom', path: [name, i], message });
        });
      } else if ((name === 'curve' || name === 'emit_curve') && value && Object.keys(value as object).length > 0) {
        for (const message of curveProblems(value, name)) ctx.addIssue({ code: 'custom', path: [name], message });
      } else if (name === 'deform') {
        for (const message of deformProblems(value)) ctx.addIssue({ code: 'custom', path: [name], message });
      }
    }
  });

export const fxGraphSchema = z.strictObject({
  format: z.literal('fxgraph'),
  version: z.enum(GRAPH_VERSIONS),
  id: z.string().optional(),
  name: z.string().optional(),
  style_pack: z.string().optional(),
  target: z.string().optional(),
  class: z.string().optional(),
  role: z.enum(ROLES).optional(),
  palette: z.string().optional(),
  seed: z.int().optional(),
  scale: z.number().optional(),
  tier: z.int().optional(),
  length: z.number().optional(),
  impact: z.number().optional(),
  focus: vec3.optional(),
  tags: z.array(z.string()).optional(),
  stage: stageSchema.optional(),
  phases: z.array(phaseSchema).optional(),
  sounds: z.array(soundSchema).optional(),
  camera: cameraSchema.optional(),
  /**
   * Finishing passes (docs/finishing.md): true = hit-stop, camera punch, hit reaction, light on the characters,
   * secondary motion, dissolve endings and the look's grade, tuned per look; an object turns passes off or changes them.
   */
  finish: z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .superRefine((f, ctx) => {
      for (const message of finishProblems(f)) ctx.addIssue({ code: 'custom', message });
    })
    .optional(),
  layers: z.array(fxLayerSchema),
  /** Extra target positions (e.g. chain lightning jumps), written by the composer when present. */
  extras: z.array(z.array(z.number())).optional(),
});

export type FxLayer = { type: string } & Record<string, unknown>;
export type FxGraph = z.infer<typeof fxGraphSchema>;
export type FxStage = z.infer<typeof stageSchema>;
export type FxPull = z.infer<typeof pullSchema>;
export type FxMotion = Record<string, unknown>;

/** The graph as the current version writes it (a 0.1 graph only changes its version: section 1 of the design). */
export function upgradeGraph<T extends { version: string }>(graph: T): T & { version: typeof GRAPH_VERSION } {
  return { ...graph, version: GRAPH_VERSION };
}

/** One readable line per problem, e.g. `layer 3 (sprite): unknown parameter "size_fromm" for layer type "sprite"`. */
export function formatGraphIssues(error: z.ZodError, input?: unknown): string[] {
  const layers =
    input && typeof input === 'object' && Array.isArray((input as { layers?: unknown }).layers)
      ? ((input as { layers: unknown[] }).layers as unknown[])
      : [];
  return error.issues.map((issue) => {
    const [head, index, ...rest] = issue.path;
    if (head === 'layers' && typeof index === 'number') {
      const layer = layers[index] as { type?: unknown } | undefined;
      const kind = typeof layer?.type === 'string' ? ` (${layer.type})` : '';
      const message = rest.length === 0 && issue.code !== 'custom' ? `must be a layer object (${issue.message})` : issue.message;
      return `layer ${index}${kind}: ${message}`;
    }
    if (issue.code === 'unrecognized_keys') return `top level: unknown field(s) ${issue.keys.map((k) => `"${k}"`).join(', ')}`;
    const path = issue.path.length > 0 ? issue.path.join('.') : 'top level';
    return `${path}: ${issue.message}`;
  });
}

export type GraphParseResult = { ok: true; graph: FxGraph } | { ok: false; issues: string[] };

export function parseGraph(input: unknown): GraphParseResult {
  const result = fxGraphSchema.safeParse(input);
  if (result.success) return { ok: true, graph: result.data };
  return { ok: false, issues: formatGraphIssues(result.error, input) };
}

const TOP_LEVEL_ORDER = Object.keys(fxGraphSchema.shape);

/**
 * The graph with its keys in the order the engine writes them: top-level fields as in the format, `type` first in
 * each layer and then the parameters in the order of effects/schema/layers.json. Values are not touched.
 * Useful after a round trip through Postgres jsonb, which does not keep key order.
 */
export function orderGraph<T>(graph: T): T {
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) return graph;
  const g = graph as Record<string, unknown>;
  const rank = (order: string[]) => (k: string) => {
    const i = order.indexOf(k);
    return i === -1 ? order.length : i;
  };
  const sortKeys = (obj: Record<string, unknown>, order: string[]) => {
    const r = rank(order);
    return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => r(a) - r(b)));
  };
  const out = sortKeys(g, TOP_LEVEL_ORDER);
  if (Array.isArray(out.layers)) {
    out.layers = out.layers.map((layer: unknown) => {
      if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return layer;
      const l = layer as Record<string, unknown>;
      const params = typeof l.type === 'string' ? LAYER_PARAMS[l.type] : undefined;
      return sortKeys(l, ['type', ...(params ? params.keys() : [])]);
    });
  }
  return out as T;
}

/** The bundled particle shape sheets: 4 x 4 cells of one shape each (lib_anime_*, lib_shape_* and their _toon). */
const SHAPE_SHEET = /^lib_(anime_(petal|leaf|feather|shard|spark|bubble|droplet)|shape_[a-z]+(_toon)?)$/;

/**
 * Sparks layers that draw a shape sheet whole (spec 95c: a 4 x 4 sheet without `cells` puts all 16 shapes on every
 * piece, a grid of dots). One line per layer, for the answer of an edit; the graph stays valid as it is.
 */
export function sheetWarnings(graph: { layers?: unknown[] } | unknown): string[] {
  const layers = ((graph ?? {}) as { layers?: unknown[] }).layers ?? [];
  const out: string[] = [];
  layers.forEach((l, i) => {
    const layer = (l ?? {}) as { type?: unknown; textures?: unknown; cells?: unknown };
    if (layer.type !== 'sparks' || !Array.isArray(layer.textures)) return;
    const sheet = layer.textures.find((t): t is string => typeof t === 'string' && SHAPE_SHEET.test(t));
    const cells = Array.isArray(layer.cells) ? layer.cells.map(Number) : [1, 1];
    if (sheet && (cells[0] ?? 1) * (cells[1] ?? 1) <= 1)
      out.push(`layer ${i} (sparks): ${sheet} is a 4 x 4 sheet of shapes; set cells [4, 4] or every piece draws all 16 as a grid`);
  });
  return out;
}
