// What the AI can make beyond textures (spec 92d): shader code snippets, procedural meshes, simulated flipbooks, and
// the perf meter's input. The engine checks every snippet and mesh recipe again (engine/fx/fx_library.gd,
// engine/fx/fx_mesh_ops.gd); these checks answer the AI first, with reasons it can act on.

import { z } from 'zod';

// ---- shader code (docs/shader-code.md) ----

export const SHADER_CODE_MAX = 8000;
/** Loops are bounded: a literal bound of at most this, nested loops at most SHADER_LOOP_PRODUCT together. */
export const SHADER_LOOP_MAX = 64;
export const SHADER_LOOP_PRODUCT = 256;
/** The helpers a snippet may call besides GLSL's own maths (engine/fx/fx_mat.gdshaderinc, FX_CODE). */
export const SHADER_HELPERS = ['fx_ramp', 'fx_noise', 'fx_noise2', 'fx_tex', 'fx_hash', 'fx_polar'] as const;
const GLSL_FUNCTIONS = [
  'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'pow', 'exp', 'log', 'exp2',
  'log2', 'sqrt', 'inversesqrt', 'abs', 'sign', 'floor', 'ceil', 'trunc', 'round', 'roundEven', 'fract', 'mod', 'modf', 'min',
  'max', 'clamp', 'mix', 'step', 'smoothstep', 'length', 'distance', 'dot', 'cross', 'normalize', 'reflect', 'refract',
  'faceforward', 'isnan', 'isinf', 'lessThan', 'greaterThan', 'equal', 'any', 'all', 'not', 'fma',
];
const GLSL_TYPES = ['void', 'float', 'int', 'uint', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'bvec2', 'bvec3', 'bvec4', 'mat2', 'mat3', 'mat4'];
const GLSL_KEYWORDS = ['for', 'if', 'else', 'return', 'const', 'true', 'false', 'break', 'continue', 'in', 'out', 'inout'];
/** Constants of Godot's shading language a snippet may read. */
const SHADER_CONSTANTS = ['PI', 'TAU', 'E'];
/** Words that would reach outside the snippet: other inputs, screen reads, state, unbounded loops, preprocessor. */
const SHADER_FORBIDDEN = [
  'while', 'do', 'switch', 'uniform', 'varying', 'shader_type', 'render_mode', 'discard', 'texture', 'textureLod',
  'texelFetch', 'textureSize', 'dFdx', 'dFdy', 'fwidth', 'struct', 'sampler2D', 'global', 'instance',
];
const SIGNATURE = /\bvec4\s+fx_code\s*\(\s*vec2\s+\w+\s*,\s*float\s+\w+\s*,\s*float\s+\w+\s*,\s*vec4\s+\w+\s*,\s*vec4\s+\w+\s*\)/;

export type ShaderCodeCheck = { ok: boolean; errors: string[]; cost: number };

/** The text without comments (they may say anything). */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

/**
 * Checks a snippet before the engine compiles it: one `vec4 fx_code(vec2 uv, float time, float life, vec4 color,
 * vec4 p)` function (helper functions before it are fine), only GLSL maths and the fx_ helpers, every `for` loop of
 * the form `for (int i = A; i < B; i++)` with literal bounds. Cost: a rough per-pixel price in sprite-shader units.
 */
export function checkShaderCode(text: string): ShaderCodeCheck {
  const errors: string[] = [];
  if (text.length > SHADER_CODE_MAX) errors.push(`The snippet is ${text.length} characters; at most ${SHADER_CODE_MAX}.`);
  if (/\/\*/.test(text)) errors.push('Use // comments, not /* */.');
  if (text.includes('#')) errors.push('No preprocessor lines (#define, #include ...).');
  const code = stripComments(text);
  if (!SIGNATURE.test(code)) errors.push('Define vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) { ... return vec4(rgb, alpha); }.');
  let depth = 0;
  for (const ch of code) {
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    if (depth < 0) break;
  }
  if (depth !== 0) errors.push('The braces { } do not pair up.');
  // every identifier: maths, types, keywords, helpers, constants, or a name the snippet declares itself
  const declared = new Set<string>();
  for (const m of code.matchAll(/\b(?:float|int|uint|bool|[ib]?vec[234]|mat[234]|void)\s+([A-Za-z_]\w*)/g)) declared.add(m[1]!);
  for (const m of code.matchAll(/\b(?:float|int|uint|bool|[ib]?vec[234]|mat[234])\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)+)/g)) {
    for (const n of m[1]!.split(',')) declared.add(n.trim());
  }
  const allowed = new Set([...GLSL_FUNCTIONS, ...GLSL_TYPES, ...GLSL_KEYWORDS, ...SHADER_HELPERS, ...SHADER_CONSTANTS, 'fx_code']);
  const bad = new Set<string>();
  // swizzles (.xyz, .rgba) are members, not identifiers
  for (const m of code.replace(/\.\s*[A-Za-z_]\w*/g, ' ').matchAll(/\b[A-Za-z_]\w*\b/g)) {
    const w = m[0];
    if (SHADER_FORBIDDEN.includes(w)) {
      errors.push(`"${w}" is not allowed${w === 'while' || w === 'do' ? ': use a for loop with a literal bound' : w.startsWith('tex') ? ': read pictures with fx_tex(), fx_noise() or fx_noise2()' : ''}.`);
      continue;
    }
    if (!allowed.has(w) && !declared.has(w)) bad.add(w);
  }
  if (bad.size) errors.push(`Unknown names: ${[...bad].slice(0, 8).join(', ')}. Only GLSL maths, ${SHADER_HELPERS.join(', ')}, PI and TAU, and your own variables.`);
  // loops: for (int i = <lit>; i < <lit>; i++) and nesting
  const loops = [...code.matchAll(/\bfor\s*\(([^)]*)\)/g)];
  let product = 1;
  for (const l of loops) {
    const m = /^\s*int\s+(\w+)\s*=\s*(-?\d+)\s*;\s*(\w+)\s*(<|<=)\s*(\d+)\s*;\s*(\w+)\s*(\+\+|\+=\s*1)\s*$/.exec(l[1]!);
    if (!m || m[1] !== m[3] || m[1] !== m[6]) {
      errors.push(`Loops must read for (int i = 0; i < 8; i++) with literal bounds; this one reads for (${l[1]!.trim()}).`);
      continue;
    }
    const n = Number(m[5]) - Number(m[2]) + (m[4] === '<=' ? 1 : 0);
    if (n > SHADER_LOOP_MAX) errors.push(`A loop runs ${n} times; at most ${SHADER_LOOP_MAX}.`);
    product *= Math.max(1, n);
  }
  if (product > SHADER_LOOP_PRODUCT && loops.length > 1) errors.push(`The loops run ${product} times together; at most ${SHADER_LOOP_PRODUCT}.`);
  return { ok: errors.length === 0, errors, cost: shaderCodeCost(code) };
}

/** Rough per-pixel cost of a snippet in sprite-shader units (the engine's code_cost, engine/fx/fx_library.gd). */
export function shaderCodeCost(text: string): number {
  const count = (w: string) => text.split(w).length - 1;
  const reads = count('fx_noise') + count('fx_tex') + count('fx_ramp');
  let heavy = 0;
  for (const f of ['sin(', 'cos(', 'pow(', 'exp(', 'log(', 'atan(', 'sqrt(', 'tan(']) heavy += count(f);
  let loops = 1;
  for (const m of text.matchAll(/for\s*\(\s*int\s+\w+\s*=\s*\d+\s*;\s*\w+\s*<=?\s*(\d+)/g)) loops *= Math.max(1, Number(m[1]) * 0.5);
  return Math.round(Math.min(12, (0.25 * reads + 0.05 * heavy) * loops + text.length / 4000) * 100) / 100;
}

// ---- inputs of the make tools (the AI's side; description and tags are added by the tools) ----

export const makeShaderInput = z.strictObject({
  code: z
    .string()
    .min(40)
    .max(SHADER_CODE_MAX)
    .describe(
      'The snippet: vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) { ... } returning (rgb, alpha). ' +
        'uv 0..1 over the surface, time in seconds, life 0..1 over the layer, color = the material stack\'s colour and alpha, ' +
        'p = the layer\'s a, b, c, d. Helpers: fx_ramp(v) palette colour (0 dark .. 1 hot), fx_noise(uv) tiling noise 0..1, ' +
        'fx_noise2(uv) two noises, fx_tex(uv) the layer\'s texture, fx_hash(q) 0..1, fx_polar(uv) (angle 0..1, radius 0..1 at the edge). ' +
        'Helper functions above fx_code are fine. Loops: for (int i = 0; i < N; i++), N at most 64.',
    ),
  palette: z.string().trim().max(40).optional().describe('Palette of the preview (default the effect\'s, else fire)'),
});

export const MESH_SHAPES = ['sphere', 'box', 'cylinder', 'cone', 'torus', 'capsule', 'rock', 'lathe', 'sweep', 'extrude'] as const;
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const vec2 = z.tuple([z.number(), z.number()]);
const meshPart = z
  .object({
    shape: z.enum(MESH_SHAPES),
    op: z.enum(['union', 'subtract', 'intersect']).optional().describe('How it joins the parts before it (default union)'),
    at: vec3.optional(),
    rotate: vec3.optional().describe('degrees'),
    scale: z.union([z.number(), vec3]).optional(),
    radius: z.number().min(0).max(100).optional(),
    radius_top: z.number().min(0).max(100).optional().describe('cylinder'),
    radius_to: z.number().min(0).max(100).optional().describe('sweep: radius at the end of the spine (0 = a point)'),
    radius_curve: z.number().min(0.1).max(10).optional().describe('sweep: how the radius goes from start to end (1 = straight)'),
    height: z.number().min(0).max(100).optional(),
    thickness: z.number().min(0).max(100).optional().describe('torus'),
    size: vec3.optional().describe('box'),
    subdivide: z.number().int().min(0).max(32).optional().describe('box: cuts per side (for deforms)'),
    segments: z.number().int().min(3).max(96).optional(),
    rings: z.number().int().min(1).max(96).optional(),
    sides: z.number().int().min(3).max(96).optional().describe('sweep: sides of the round section; torus: sides of the tube'),
    profile: z.array(vec2).min(2).max(64).optional().describe('lathe: [radius, y] points from bottom to top'),
    closed: z.boolean().optional().describe('lathe: cap the ends (default true)'),
    spine: z.array(vec3).min(2).max(64).optional().describe('sweep: the [x, y, z] points the section follows'),
    smooth: z.number().int().min(0).max(4).optional().describe('sweep: rounds the spine this many times (default 2)'),
    section: z.array(vec2).min(3).max(64).optional().describe('sweep: the section\'s [x, y] outline (default a circle)'),
    twist: z.number().min(-3600).max(3600).optional().describe('sweep: degrees the section turns along the spine'),
    outline: z.array(vec2).min(3).max(64).optional().describe('extrude: [x, y] outline'),
    depth: z.number().min(0).max(100).optional().describe('extrude'),
    scale_back: z.number().min(0).max(4).optional().describe('extrude: size of the back face (1 = a prism, below 1 a bevelled blade)'),
    weld: z.boolean().optional().describe('first part: true joins plain unions with CSG (one closed surface) instead of overlapping them'),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional()
      .describe('the part\'s own colour ("#rrggbb"), kept as vertex colours: a mesh layer shows it with material tint vertex 1 (wood, iron bands, a gem); lost on parts joined by subtract or intersect'),
  })
  .strict();
const meshDeform = z
  .object({
    op: z.enum(['displace', 'twist', 'taper', 'bend', 'scale']),
    amount: z.number().min(-10).max(10).optional().describe('displace: how far; taper: 0..1 thinner at the top'),
    scale: z.number().min(0.01).max(50).optional().describe('displace: noise frequency'),
    seed: z.number().int().min(0).max(99999).optional(),
    octaves: z.number().int().min(1).max(6).optional(),
    ridged: z.boolean().optional().describe('displace: sharp ridges (rock)'),
    cells: z.boolean().optional().describe('displace: cell noise (crystal facets, scales)'),
    deg: z.number().min(-3600).max(3600).optional().describe('twist, bend'),
    by: vec3.optional().describe('scale'),
  })
  .strict();
export const meshRecipe = z
  .object({
    parts: z.array(meshPart).min(1).max(12),
    deform: z.array(meshDeform).max(8).optional(),
    fracture: z
      .object({
        pieces: z.number().int().min(2).max(24),
        seed: z.number().int().min(0).max(99999).optional(),
        spread: z.number().min(0).max(2).optional().describe('pushes the pieces apart (0 = they still fit together)'),
      })
      .strict()
      .optional()
      .describe('Voronoi pieces: each becomes one node of the .glb; a debris layer with glb throws them as its chunks'),
    shading: z.enum(['smooth', 'flat']).optional().describe('flat: faceted (stylized rocks, crystals)'),
    size: z.number().min(0.01).max(100).optional().describe('The largest side, in metres (default 1)'),
    origin: z.enum(['center', 'bottom']).optional(),
  })
  .strict();
export type MeshRecipe = z.infer<typeof meshRecipe>;
export const makeMeshInput = z.strictObject({ recipe: meshRecipe });

/** Kinds of the simulated route (pipeline/fxpipe/sim3d.py). */
export const SIM_KINDS = ['fire_body', 'explosion', 'smoke_puff', 'dust', 'wisp', 'splash'] as const;
export const SIM_STYLES = ['realistic', 'toon', 'cel'] as const;
export const makeSimFlipbookInput = z.strictObject({
  kind: z.enum(SIM_KINDS),
  style: z.enum(SIM_STYLES).default('realistic').describe('realistic: soft lit volume; toon: banded cel tones and a dark outline; cel (anime): three flat tone steps (shade, mid, core) and a crisp silhouette, a dark outline with the sprite\'s toon'),
  seed: z.number().int().min(0).max(99999).default(1),
  params: z
    .record(z.string(), z.number())
    .optional()
    .describe('Simulation parameters overriding the kind\'s defaults (steps, emit_steps, radius, buoyancy, ...: see the tool description)'),
  grid: z.number().int().min(32).max(160).default(96).describe('Cells across; time grows with the cube (96 takes seconds, 160 a minute)'),
  frames: z.number().int().min(8).max(64).default(64),
  cell: z.union([z.literal(128), z.literal(256)]).default(256).describe('px per frame of the sheet'),
});
export type MakeSimFlipbookInput = z.input<typeof makeSimFlipbookInput>;

export const measurePerfInput = z.strictObject({
  web: z.boolean().optional().describe('Also play it in the web player at 1280x720 (software WebGL here: slow, frame times are rough)'),
});

// ---- where a graph uses its assets ----

export type AssetUse = 'texture' | 'code' | 'mesh';
const ASSET_ID = /^asset:([0-9a-f-]{36})$/i;

/**
 * How each project asset (`asset:<id>`) is used in a graph's layers: as a texture, as shader code (`code`, or a
 * material's `code.shader`), or as a mesh (`glb`). An id used two ways is listed with both.
 */
export function assetUsesOf(graph: unknown): Map<string, Set<AssetUse>> {
  const out = new Map<string, Set<AssetUse>>();
  const add = (v: unknown, use: AssetUse) => {
    const m = typeof v === 'string' ? ASSET_ID.exec(v) : null;
    if (!m) return;
    const id = m[1]!.toLowerCase();
    if (!out.has(id)) out.set(id, new Set());
    out.get(id)!.add(use);
  };
  const walk = (v: unknown, key: string | null): void => {
    if (typeof v === 'string') add(v, key === 'glb' ? 'mesh' : key === 'code' || key === 'shader' ? 'code' : 'texture');
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  const g = graph as { format?: unknown; layers?: unknown } | null;
  walk(g && typeof g === 'object' && g.format === 'fxgraph' && Array.isArray(g.layers) ? g.layers : graph, null);
  return out;
}
