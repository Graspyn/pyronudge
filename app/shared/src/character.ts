// User characters (docs/fxgraph-0.2.md, section 7): reading a .glb file without loading it, the limits, and how
// bones are mapped to the anchors. Pure functions on bytes: the API checks uploads with them, the web app shows and
// edits what they found, and the player gets the mapping with the file.

/** The limits of section 7.1. */
export const CHARACTER_LIMITS = {
  bytes: 40 * 1024 * 1024,
  triangles: 100_000,
  bones: 120,
  animations: 20,
  materials: 8,
} as const;

/** Anchors that come from bones. `ground` and `root` come from the skeleton itself; `weapon_*` are optional. */
export const MAPPED_ANCHORS = ['hips', 'chest', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'weapon_grip', 'weapon_tip'] as const;
export type MappedAnchor = (typeof MAPPED_ANCHORS)[number];
export const REQUIRED_ANCHORS = ['hips', 'chest', 'head', 'hand_l', 'hand_r', 'foot_l', 'foot_r'] as const;

/** How the mapping was found. */
export type MappedBy = 'vrm' | 'rigify' | 'names' | 'user' | 'bounds' | null;

export type CharacterAnimation = {
  name: string;
  /** seconds */
  length: number;
  loop: boolean;
  /** event times in seconds (windup, contact, release, recover, custom), from the file's extras or set by the user */
  events: Record<string, number>;
};

/** What is stored with a character asset (asset meta `character`). */
export type CharacterInfo = {
  triangles: number;
  bones: string[];
  /** bone -> parent bone ('' for a root bone) */
  parents: Record<string, string>;
  animations: CharacterAnimation[];
  materials: number;
  /** model height in file units (metres), from the meshes' bounds */
  height: number;
  /** anchor -> bone name */
  mapping: Partial<Record<MappedAnchor, string>>;
  mappedBy: MappedBy;
  /** required anchors still without a bone: the mapping screen asks for them */
  missing: string[];
  warnings: string[];
};

export type GlbCheck = { ok: true; info: CharacterInfo } | { ok: false; errors: string[] };

// Extensions the runtime glTF loader of the player understands; anything else in extensionsRequired is refused.
const SUPPORTED_REQUIRED = new Set([
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_pbrSpecularGlossiness',
  'KHR_texture_transform',
  'KHR_mesh_quantization',
  'KHR_lights_punctual',
]);
const REFUSED = new Map([
  ['KHR_draco_mesh_compression', 'Draco mesh compression'],
  ['EXT_meshopt_compression', 'meshopt compression'],
  ['KHR_texture_basisu', 'Basis Universal textures'],
]);
/** glTF extensions a character file may not use, with their names in words (shown in the upload help). */
export const REFUSED_EXTENSIONS: ReadonlyMap<string, string> = REFUSED;

type Json = Record<string, unknown>;
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The JSON chunk of a GLB, or an error message. The binary chunk is not read. */
export function readGlbJson(bytes: Uint8Array): { json: Json } | { error: string } {
  if (bytes.length < 20) return { error: 'The file is too short to be a .glb file.' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return { error: 'This is not a .glb file (glTF binary): it does not start with "glTF".' };
  const version = view.getUint32(4, true);
  if (version !== 2) return { error: `Only glTF 2.0 is supported; this file is glTF ${version}.` };
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + length > bytes.length) return { error: 'The .glb file has no readable JSON part.' };
  try {
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))) as unknown;
    return { json: obj(json) };
  } catch {
    return { error: 'The JSON part of the .glb file cannot be read.' };
  }
}

/** Checks a .glb file against the limits and reads what the app shows about it. Nothing in the file is followed. */
export function checkGlb(bytes: Uint8Array): GlbCheck {
  const L = CHARACTER_LIMITS;
  if (bytes.length > L.bytes) return { ok: false, errors: [`A character may be up to 40 MB; this file has ${mb(bytes.length)} MB.`] };
  const read = readGlbJson(bytes);
  if ('error' in read) return { ok: false, errors: [read.error] };
  const g = read.json;
  const errors: string[] = [];
  const warnings: string[] = [];

  const required = arr(g.extensionsRequired as unknown) as unknown as string[];
  const used = arr(g.extensionsUsed as unknown) as unknown as string[];
  for (const ext of new Set([...required, ...used])) {
    if (REFUSED.has(ext)) errors.push(`${REFUSED.get(ext)} (${ext}) is not supported by the player; export the file without it.`);
    else if (required.includes(ext) && !SUPPORTED_REQUIRED.has(ext)) errors.push(`The file needs the extension ${ext}, which the player does not support.`);
  }

  const accessors = arr(g.accessors);
  const nodes = arr(g.nodes);
  const meshes = arr(g.meshes);
  // triangles: each mesh once per node that uses it
  let triangles = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    if (typeof node.mesh !== 'number') continue;
    for (const p of arr(meshes[node.mesh]?.primitives)) {
      const mode = num(p.mode, 4);
      const attrs = obj(p.attributes);
      const pos = accessors[num(attrs.POSITION, -1)];
      const count = typeof p.indices === 'number' ? num(accessors[p.indices]?.count) : num(pos?.count);
      if (mode === 4) triangles += Math.floor(count / 3);
      else if (mode === 5 || mode === 6) triangles += Math.max(0, count - 2);
      const lo = pos?.min as number[] | undefined;
      const hi = pos?.max as number[] | undefined;
      if (Array.isArray(lo) && Array.isArray(hi)) {
        minY = Math.min(minY, num(lo[1]));
        maxY = Math.max(maxY, num(hi[1]));
      }
    }
  }
  const skins = arr(g.skins);
  const bones = Math.max(0, ...skins.map((s) => arr(s.joints).length));
  const animations = arr(g.animations);
  const materials = arr(g.materials).length;
  if (triangles > L.triangles) errors.push(`A character may have up to 100 000 triangles; this file has ${fmt(triangles)}.`);
  if (bones > L.bones) errors.push(`A character may have up to 120 bones; this file has ${bones}.`);
  if (animations.length > L.animations) errors.push(`A character may have up to 20 animations; this file has ${animations.length}.`);
  if (materials > L.materials) errors.push(`A character may have up to 8 materials; this file has ${materials}.`);
  if (errors.length > 0) return { ok: false, errors };

  // references outside the file are never followed
  for (const [what, list] of [['buffer', arr(g.buffers)], ['image', arr(g.images)]] as const) {
    list.forEach((b, i) => {
      if (typeof b.uri === 'string' && !b.uri.startsWith('data:')) {
        warnings.push(`${what} ${i} points outside the file (${b.uri.slice(0, 60)}); it is not loaded.`);
      }
    });
  }
  arr(g.images).forEach((im, i) => {
    if (typeof im.mimeType === 'string' && !['image/png', 'image/jpeg'].includes(im.mimeType)) {
      warnings.push(`image ${i} is ${im.mimeType}; only PNG and JPEG are shown.`);
    }
  });

  // bones in the order of the first skin, with their parents
  const names = nodes.map((n, i) => (typeof n.name === 'string' && n.name !== '' ? n.name : `node_${i}`));
  const parentOf = new Map<number, number>();
  nodes.forEach((n, i) => arr(n.children as unknown).forEach((c) => parentOf.set(c as unknown as number, i)));
  const jointSet = new Set<number>(skins.flatMap((s) => arr(s.joints) as unknown as number[]));
  const boneList = [...jointSet].map((i) => names[i]!);
  const parents: Record<string, string> = {};
  for (const j of jointSet) {
    let p = parentOf.get(j);
    while (p !== undefined && !jointSet.has(p)) p = parentOf.get(p);
    parents[names[j]!] = p === undefined ? '' : names[p]!;
  }
  // weapon nodes may be plain nodes under a bone: offer them too
  const extraNodes = nodes
    .map((_, i) => i)
    .filter((i) => !jointSet.has(i) && /weapon|sword|blade|prop|tip/i.test(names[i]!) && hasJointAncestor(i, parentOf, jointSet));
  for (const i of extraNodes) {
    let p = parentOf.get(i);
    while (p !== undefined && !jointSet.has(p) && !extraNodes.includes(p)) p = parentOf.get(p);
    boneList.push(names[i]!);
    parents[names[i]!] = p === undefined ? '' : names[p]!;
  }

  const anims: CharacterAnimation[] = animations.map((a, i) => {
    let length = 0;
    for (const s of arr(a.samplers)) length = Math.max(length, num(arr(accessors[num(s.input, -1)]?.max)[0] as unknown as number));
    const name = typeof a.name === 'string' && a.name !== '' ? a.name : `animation_${i}`;
    const ev = obj(obj(a.extras).events);
    const events: Record<string, number> = {};
    for (const [k, v] of Object.entries(ev)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) events[k.toLowerCase()] = v;
    return { name, length: round(length), loop: /idle|walk|run|loop|breath/i.test(name), events };
  });

  const height = Number.isFinite(maxY - minY) ? round(maxY - minY) : 0;
  if (height > 0 && (height < 0.3 || height > 5)) {
    warnings.push(`The model is ${height} units tall; characters are expected in metres (0.3 to 5). Check the export units.`);
  }

  let mapped: { mapping: Partial<Record<MappedAnchor, string>>; by: MappedBy } = { mapping: {}, by: 'bounds' };
  if (jointSet.size > 0) mapped = mapBones(boneList, parents, vrmBones(g, names));
  else warnings.push('No skeleton: anchors come from the bounds of the model (static).');
  const missing = jointSet.size > 0 ? REQUIRED_ANCHORS.filter((a) => !mapped.mapping[a]) : [];
  if (jointSet.size > 0 && !mapped.mapping.weapon_grip) warnings.push('No weapon bone: the weapon anchors are estimated from the right hand.');
  return {
    ok: true,
    info: {
      triangles,
      bones: boneList,
      parents,
      animations: anims,
      materials,
      height,
      mapping: mapped.mapping,
      mappedBy: missing.length > 0 ? null : mapped.by,
      missing,
      warnings,
    },
  };
}

function hasJointAncestor(i: number, parentOf: Map<number, number>, joints: Set<number>): boolean {
  for (let p = parentOf.get(i); p !== undefined; p = parentOf.get(p)) if (joints.has(p)) return true;
  return false;
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const mb = (b: number) => (b / (1024 * 1024)).toFixed(1);
const fmt = (n: number) => n.toLocaleString('en').replace(/,/g, ' ');

/** VRM humanoid bone map (VRMC_vrm 1.0 or VRM 0.x), as anchor -> bone name. */
function vrmBones(g: Json, names: string[]): Partial<Record<MappedAnchor, string>> | null {
  const ext = obj(g.extensions);
  const pairs: [string, number][] = [];
  const v1 = obj(obj(obj(ext.VRMC_vrm).humanoid).humanBones);
  for (const [k, v] of Object.entries(v1)) if (typeof obj(v).node === 'number') pairs.push([k, obj(v).node as number]);
  for (const b of arr(obj(obj(ext.VRM).humanoid).humanBones)) {
    if (typeof b.bone === 'string' && typeof b.node === 'number') pairs.push([b.bone, b.node]);
  }
  if (pairs.length === 0) return null;
  const map: Record<string, MappedAnchor> = {
    hips: 'hips',
    chest: 'chest',
    upperChest: 'chest',
    head: 'head',
    leftHand: 'hand_l',
    rightHand: 'hand_r',
    leftFoot: 'foot_l',
    rightFoot: 'foot_r',
  };
  const out: Partial<Record<MappedAnchor, string>> = {};
  for (const [bone, node] of pairs) {
    const a = map[bone];
    if (a && (bone !== 'chest' || !out.chest)) out[a] = names[node]!;
  }
  return out;
}

/** Words of a bone name: namespace removed, camelCase and digits split, lower case. */
export function boneWords(name: string): string[] {
  const local = name.slice(Math.max(name.lastIndexOf(':'), name.lastIndexOf('|')) + 1);
  return local
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function sideOf(words: string[]): 'l' | 'r' | '' {
  if (words.includes('left') || words.includes('l')) return 'l';
  if (words.includes('right') || words.includes('r')) return 'r';
  return '';
}

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky', 'little', 'finger', 'end', 'top', 'nub'];

/**
 * Maps bones to anchors (section 7.2): a VRM humanoid map when the file has one, Rigify deform names, then names by
 * their words (humanoid profile names, metarig `.L`/`.R`, lower-case game-engine style, prefixed names), choosing the
 * bone nearest the root when several fit. Returns what it found; missing anchors are left out.
 */
export function mapBones(
  bones: string[],
  parents: Record<string, string>,
  vrm: Partial<Record<MappedAnchor, string>> | null = null,
): { mapping: Partial<Record<MappedAnchor, string>>; by: MappedBy } {
  const depth = (b: string) => {
    let d = 0;
    for (let p = parents[b]; p; p = parents[p]) d++;
    return d;
  };
  const weaponOf = (mapping: Partial<Record<MappedAnchor, string>>) => {
    const grip = bones.filter((b) => boneWords(b).some((w) => ['weapon', 'sword', 'blade', 'prop'].includes(w)) && !boneWords(b).includes('tip'));
    grip.sort((a, b) => depth(a) - depth(b));
    if (grip[0]) mapping.weapon_grip = grip[0];
    const tips = bones.filter((b) => {
      const w = boneWords(b);
      return w.includes('tip') || (mapping.weapon_grip !== undefined && parents[b] === mapping.weapon_grip && w.includes('end'));
    });
    if (tips[0]) mapping.weapon_tip = tips[0];
  };
  if (vrm && REQUIRED_ANCHORS.every((a) => vrm[a])) {
    const m = { ...vrm };
    weaponOf(m);
    return { mapping: m, by: 'vrm' };
  }
  // Rigify deform bones: DEF-spine (hips), DEF-spine.003 (chest), DEF-spine.006 (head), DEF-hand.L, DEF-foot.R
  const rig = new Map(bones.filter((b) => b.startsWith('DEF-')).map((b) => [b.slice(4), b]));
  if (rig.size > 0) {
    const m: Partial<Record<MappedAnchor, string>> = {
      hips: rig.get('spine'),
      chest: rig.get('spine.003'),
      head: rig.get('spine.006') ?? rig.get('head'),
      hand_l: rig.get('hand.L'),
      hand_r: rig.get('hand.R'),
      foot_l: rig.get('foot.L'),
      foot_r: rig.get('foot.R'),
    };
    if (REQUIRED_ANCHORS.every((a) => m[a])) {
      weaponOf(m);
      return { mapping: m, by: 'rigify' };
    }
  }
  const info = bones.map((b) => {
    const words = boneWords(b);
    return { b, words, side: sideOf(words), depth: depth(b) };
  });
  const pick = (test: (w: string[]) => boolean, side: 'l' | 'r' | '', deepest = false) => {
    const c = info.filter((x) => (side === '' || x.side === side) && test(x.words) && !x.words.some((w) => FINGERS.includes(w)));
    c.sort((a, b) => (deepest ? b.depth - a.depth : a.depth - b.depth));
    return c[0]?.b;
  };
  const has = (...ws: string[]) => (words: string[]) => ws.some((w) => words.includes(w));
  const m: Partial<Record<MappedAnchor, string>> = {};
  m.hips = pick(has('hips', 'hip', 'pelvis'), '');
  m.chest = pick((w) => w.includes('chest') && w.includes('upper'), '') ?? pick(has('chest'), '') ?? pick((w) => w.includes('spine') && !w.includes('neck'), '', true);
  m.head = pick((w) => w.includes('head') && !w.includes('top'), '');
  m.hand_l = pick(has('hand', 'wrist'), 'l');
  m.hand_r = pick(has('hand', 'wrist'), 'r');
  m.foot_l = pick(has('foot', 'ankle'), 'l');
  m.foot_r = pick(has('foot', 'ankle'), 'r');
  for (const k of Object.keys(m) as MappedAnchor[]) if (!m[k]) delete m[k];
  weaponOf(m);
  return { mapping: m, by: 'names' };
}

/** Checks a mapping the user confirmed: every bone must exist, the required anchors must be there. */
export function checkMapping(info: Pick<CharacterInfo, 'bones'>, mapping: Record<string, string>): string[] {
  const errors: string[] = [];
  for (const [anchor, bone] of Object.entries(mapping)) {
    if (!(MAPPED_ANCHORS as readonly string[]).includes(anchor)) errors.push(`"${anchor}" is not an anchor that comes from a bone.`);
    else if (!info.bones.includes(bone)) errors.push(`${anchor}: the character has no bone "${bone}".`);
  }
  for (const a of REQUIRED_ANCHORS) if (!mapping[a]) errors.push(`${a} needs a bone.`);
  return errors;
}

/** What the player gets with the file (fxPlayer.addCharacter options): the mapping, loops and events per animation. */
export type CharacterPlayerOptions = {
  mapping: Record<string, string>;
  loop: Record<string, boolean>;
  events: Record<string, Record<string, number>>;
};

export function characterPlayerOptions(info: CharacterInfo): CharacterPlayerOptions {
  const out: CharacterPlayerOptions = { mapping: { ...info.mapping } as Record<string, string>, loop: {}, events: {} };
  for (const a of info.animations) {
    out.loop[a.name] = a.loop;
    out.events[a.name] = { ...a.events };
  }
  return out;
}

/** The moves of a user character for resolveStage (stage.ts): name -> {length, loop, weapon, events}. */
export function characterMoves(
  info: CharacterInfo,
): Record<string, { length: number; loop: boolean; weapon: boolean; events: Record<string, number> }> {
  const out: ReturnType<typeof characterMoves> = {};
  for (const a of info.animations) out[a.name] = { length: a.length, loop: a.loop, weapon: false, events: { ...a.events } };
  return out;
}
