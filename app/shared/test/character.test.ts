import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boneWords, checkGlb, checkMapping, mapBones } from '../src/character';

const dir = join(import.meta.dirname, '../../fixtures/characters');
const file = (name: string) => new Uint8Array(readFileSync(join(dir, name)));

/** A GLB with this JSON and no binary chunk. */
function glb(json: unknown): Uint8Array {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(20 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, body.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(body, 20);
  return out;
}

describe('character files', () => {
  it('maps the humanoid profile names automatically, with the weapon and the animation events', () => {
    const r = checkGlb(file('test_profile.glb'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.mappedBy).toBe('names');
    expect(r.info.mapping).toMatchObject({ hips: 'Hips', chest: 'Chest', head: 'Head', hand_l: 'LeftHand', hand_r: 'RightHand', foot_l: 'LeftFoot', foot_r: 'RightFoot', weapon_grip: 'Sword' });
    expect(r.info.animations.map((a) => a.name).sort()).toEqual(['idle', 'swing']);
    expect(r.info.animations.find((a) => a.name === 'swing')!.events).toEqual({ windup: 0.1, contact: 0.4, recover: 0.65 });
    expect(r.info.animations.find((a) => a.name === 'idle')!.loop).toBe(true);
    expect(r.info.height).toBeGreaterThan(1.4);
    expect(r.info.height).toBeLessThan(1.9);
  });

  it('maps lower-case engine-style names automatically (chest is the highest spine bone)', () => {
    const r = checkGlb(file('test_engine.glb'));
    expect(r.ok && r.info.mapping).toMatchObject({ hips: 'pelvis', chest: 'spine_02', head: 'head', hand_r: 'hand_r', foot_l: 'foot_l', weapon_grip: 'weapon_r' });
  });

  it('maps a public test character with prefixed, numbered names (Fox) automatically', () => {
    const r = checkGlb(file('Fox.glb'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.missing).toEqual([]);
    expect(r.info.mapping).toMatchObject({ hips: 'b_Hip_01', head: 'b_Head_05', hand_l: 'b_LeftHand_011', foot_r: 'b_RightFoot01_021' });
    expect(r.info.animations.map((a) => a.name)).toEqual(['Survey', 'Walk', 'Run']);
  });

  it('asks for a mapping when the names do not say (RiggedFigure), and accepts the one the user confirms', () => {
    const r = checkGlb(file('RiggedFigure.glb'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.mappedBy).toBe(null);
    expect(r.info.missing.length).toBeGreaterThan(0);
    const mapping = {
      hips: 'torso_joint_1', chest: 'torso_joint_3', head: 'neck_joint_2', hand_l: 'arm_joint_L_3', hand_r: 'arm_joint_R_3',
      foot_l: 'leg_joint_L_5', foot_r: 'leg_joint_R_5',
    };
    expect(checkMapping(r.info, mapping)).toEqual([]);
    expect(checkMapping(r.info, { ...mapping, head: 'no_such_bone' })).toEqual(['head: the character has no bone "no_such_bone".']);
  });

  it('refuses files over a limit, naming the limit', () => {
    const big = glb({ asset: { version: '2.0' }, skins: [{ joints: Array.from({ length: 163 }, (_, i) => i) }], nodes: [] });
    expect(checkGlb(big)).toEqual({ ok: false, errors: ['A character may have up to 120 bones; this file has 163.'] });
    const anims = glb({ asset: { version: '2.0' }, animations: Array.from({ length: 21 }, () => ({ samplers: [], channels: [] })) });
    expect(checkGlb(anims).ok).toBe(false);
    const tris = glb({
      asset: { version: '2.0' },
      accessors: [{ count: 300_003 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
    });
    expect(checkGlb(tris)).toEqual({ ok: false, errors: ['A character may have up to 100 000 triangles; this file has 100 001.'] });
  });

  it('refuses compressed meshes and files that are not glTF binary', () => {
    const draco = glb({ asset: { version: '2.0' }, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] });
    const r = checkGlb(draco);
    expect(!r.ok && r.errors[0]).toContain('Draco');
    expect(checkGlb(new TextEncoder().encode('{"asset":{"version":"2.0"}}         ')).ok).toBe(false);
  });

  it('does not follow references outside the file and reads a model without skeleton as static', () => {
    const r = checkGlb(glb({ asset: { version: '2.0' }, buffers: [{ uri: 'https://example.com/x.bin', byteLength: 4 }], images: [{ uri: '../../secret.png' }] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.mappedBy).toBe('bounds');
    expect(r.info.warnings.join(' ')).toContain('not loaded');
    expect(r.info.warnings.filter((w) => w.includes('not loaded'))).toHaveLength(2);
  });

  it('splits bone names into words and reads Rigify deform names', () => {
    expect(boneWords('mixamorig:LeftHand')).toEqual(['left', 'hand']);
    expect(boneWords('b_RightFoot01_021')).toEqual(['b', 'right', 'foot', '01', '021']);
    const rig = ['DEF-spine', 'DEF-spine.003', 'DEF-spine.006', 'DEF-hand.L', 'DEF-hand.R', 'DEF-foot.L', 'DEF-foot.R'];
    expect(mapBones(rig, {}).by).toBe('rigify');
  });
});
