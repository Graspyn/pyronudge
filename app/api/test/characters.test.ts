// User characters through the API (docs/fxgraph-0.2.md, section 7): a .glb is read by its content, checked against
// the limits, its bones mapped; the mapping, loops and events can be corrected afterwards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, fixture, makeApp, multipart, type TestApp } from './helpers';

let t: TestApp;
let projectId: string;
beforeAll(async () => {
  t = await makeApp();
  projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Heroes' } })).json.id;
});
afterAll(async () => {
  await t.close();
});

/** A GLB with this JSON and no binary chunk. */
function glb(json: unknown): Buffer {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const body = Buffer.from(text);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length, 8);
  head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, body]);
}

const post = (name: string, bytes: Buffer) =>
  call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart(name, bytes) });

describe('characters', () => {
  it('uploads a .glb as a character, with its mapping found from the bone names', async () => {
    // the name does not matter: the file is recognised by its content
    const r = await post('hero.bin', await fixture('characters/test_profile.glb'));
    expect(r.status).toBe(201);
    expect(r.json.kind).toBe('character');
    expect(r.json.mime).toBe('model/gltf-binary');
    const info = r.json.meta.character;
    expect(info.mappedBy).toBe('names');
    expect(info.mapping.hips).toBe('Hips');
    expect(info.missing).toEqual([]);
    expect(info.animations.find((a: { name: string }) => a.name === 'swing').events.contact).toBeCloseTo(0.4);
  });

  it('refuses a file over a limit, naming the limit', async () => {
    const big = glb({ asset: { version: '2.0' }, skins: [{ joints: Array.from({ length: 163 }, (_, i) => i) }], nodes: [] });
    const r = await post('big.glb', big);
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('character_refused');
    expect(r.json.error.message).toBe('big.glb: A character may have up to 120 bones; this file has 163.');
  });

  it('unpacks Draco and meshopt compressed meshes, which the player cannot read, and checks the plain file', async () => {
    const { NodeIO } = await import('@gltf-transform/core');
    const { ALL_EXTENSIONS, KHRDracoMeshCompression, EXTMeshoptCompression } = await import('@gltf-transform/extensions');
    const draco3d = (await import('draco3dgltf')).default;
    const { MeshoptEncoder, MeshoptDecoder } = await import('meshoptimizer');
    await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      'draco3d.encoder': await draco3d.createEncoderModule(),
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });
    const plain = await fixture('characters/test_profile.glb');
    const before = (await post('plain-hero.glb', plain)).json.meta.character;

    for (const ext of [KHRDracoMeshCompression, EXTMeshoptCompression] as const) {
      const doc = await io.readBinary(new Uint8Array(plain));
      if (ext === KHRDracoMeshCompression) doc.createExtension(KHRDracoMeshCompression).setRequired(true);
      else doc.createExtension(EXTMeshoptCompression).setRequired(true);
      const packed = Buffer.from(await io.writeBinary(doc));
      expect(packed.toString('latin1')).toContain(ext.EXTENSION_NAME);

      const r = await post(`packed-${ext.EXTENSION_NAME}.glb`, packed);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.kind).toBe('character');
      const info = r.json.meta.character;
      expect(info.triangles).toBe(before.triangles);
      expect(info.bones).toEqual(before.bones);
      expect(info.mapping).toEqual(before.mapping);
      expect(info.animations.length).toBe(before.animations.length);
      // the stored file is the plain one
      const stored = await call(t.app, { method: 'GET', url: `/api/assets/${r.json.id}/file` });
      expect(stored.status).toBe(200);
      expect(stored.body.toString('latin1')).not.toContain(ext.EXTENSION_NAME);
      expect(r.json.bytes).toBe(stored.body.length);
    }
  });

  it('turns WebP and AVIF textures, which the player cannot read, into PNG', async () => {
    const { NodeIO } = await import('@gltf-transform/core');
    const { ALL_EXTENSIONS, EXTTextureWebP, EXTTextureAVIF } = await import('@gltf-transform/extensions');
    const sharp = (await import('sharp')).default;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const plain = await fixture('characters/test_profile.glb');
    const before = (await post('plain-textured.glb', plain)).json.meta.character;

    for (const [ext, type, format] of [
      [EXTTextureWebP, 'image/webp', 'webp'],
      [EXTTextureAVIF, 'image/avif', 'avif'],
    ] as const) {
      const doc = await io.readBinary(new Uint8Array(plain));
      const pixels = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 200, g: 120, b: 40, alpha: 1 } } })
        .toFormat(format)
        .toBuffer();
      const tex = doc.createTexture('skin').setImage(new Uint8Array(pixels)).setMimeType(type);
      for (const m of doc.getRoot().listMaterials()) m.setBaseColorTexture(tex);
      if (doc.getRoot().listMaterials().length === 0) {
        const m = doc.createMaterial('body').setBaseColorTexture(tex);
        for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) prim.setMaterial(m);
      }
      if (ext === EXTTextureWebP) doc.createExtension(EXTTextureWebP).setRequired(true);
      else doc.createExtension(EXTTextureAVIF).setRequired(true);
      const packed = Buffer.from(await io.writeBinary(doc));
      expect(packed.toString('latin1')).toContain(ext.EXTENSION_NAME);

      const r = await post(`textured-${format}.glb`, packed);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.meta.character.bones).toEqual(before.bones);
      const stored = await call(t.app, { method: 'GET', url: `/api/assets/${r.json.id}/file` });
      expect(stored.body.toString('latin1')).not.toContain(ext.EXTENSION_NAME);
      const back = await io.readBinary(new Uint8Array(stored.body));
      const types = back.getRoot().listTextures().map((x) => x.getMimeType());
      expect(types).toContain('image/png');
      expect(types).not.toContain(type);
    }
  });

  it('refuses a Draco file whose compressed data cannot be decoded, saying so', async () => {
    const broken = glb({
      asset: { version: '2.0' },
      extensionsUsed: ['KHR_draco_mesh_compression'],
      extensionsRequired: ['KHR_draco_mesh_compression'],
      buffers: [{ byteLength: 4 }],
      bufferViews: [{ buffer: 0, byteLength: 4 }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
      nodes: [{ mesh: 0 }],
    });
    const r = await post('broken.glb', broken);
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('character_refused');
    expect(r.json.error.message).toMatch(/^broken\.glb: the compressed data \(KHR_draco_mesh_compression\) could not be decoded/);
  });

  it('takes a mapping, loops and events from the mapping screen and checks them', async () => {
    const up = await post('figure.glb', await fixture('characters/RiggedFigure.glb'));
    expect(up.status).toBe(201);
    const id = up.json.id as string;
    expect(up.json.meta.character.missing.length).toBeGreaterThan(0);
    const mapping = {
      hips: 'torso_joint_1', chest: 'torso_joint_3', head: 'neck_joint_2', hand_l: 'arm_joint_L_3', hand_r: 'arm_joint_R_3',
      foot_l: 'leg_joint_L_5', foot_r: 'leg_joint_R_5',
    };
    const anim = up.json.meta.character.animations[0] as { name: string; length: number };
    const url = `/api/assets/${id}/character`;
    let r = await call(t.app, {
      method: 'PATCH',
      url,
      payload: { mapping, loop: { [anim.name]: true }, events: { [anim.name]: { contact: anim.length / 2 } } },
    });
    expect(r.status).toBe(200);
    expect(r.json.meta.character.mappedBy).toBe('user');
    expect(r.json.meta.character.missing).toEqual([]);
    expect(r.json.meta.character.animations[0].loop).toBe(true);
    expect(r.json.meta.character.animations[0].events.contact).toBeCloseTo(anim.length / 2);

    r = await call(t.app, { method: 'PATCH', url, payload: { mapping: { ...mapping, head: 'no_such_bone' } } });
    expect(r.status).toBe(422);
    expect(r.json.error.message).toContain('no bone "no_such_bone"');
    r = await call(t.app, { method: 'PATCH', url, payload: { events: { [anim.name]: { contact: anim.length + 1 } } } });
    expect(r.status).toBe(400);
    r = await call(t.app, { method: 'PATCH', url, payload: { loop: { nope: true } } });
    expect(r.status).toBe(400);
  });

  it('has no mapping on other assets', async () => {
    const png = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('f.png', await fixture('flare.png')) });
    const r = await call(t.app, { method: 'PATCH', url: `/api/assets/${png.json.id}/character`, payload: { mapping: {} } });
    expect(r.status).toBe(400);
  });

  it('stands a project character on the stage of an effect, with its events, and lists it as an option', async () => {
    const hero = (await post('stage-hero.glb', await fixture('characters/test_engine.glb'))).json;
    const made = await call(t.app, {
      method: 'POST',
      url: `/api/projects/${projectId}/effects`,
      payload: { name: 'Slash', graph: { format: 'fxgraph', version: '0.2', name: 'Slash', length: 1.2, impact: 0.6, layers: [] } },
    });
    const effectId = made.json.effect.id as string;
    const options = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/stage-options` });
    expect(options.json.characters.map((c: { id: string }) => c.id)).toContain(`asset:${hero.id}`);
    const r = await call(t.app, {
      method: 'PATCH',
      url: `/api/effects/${effectId}/stage`,
      payload: { role: 'strike', performer: { character: `asset:${hero.id}`, animation: 'swing' } },
    });
    expect(r.status).toBe(201);
    expect(r.json.graph.stage.performer).toEqual({ character: `asset:${hero.id}`, animation: 'swing', events: { windup: 0.1, contact: 0.4, recover: 0.65 } });
    const now = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/stage-options` });
    expect(now.json.current.performer.start).toBeCloseTo(0.2);
    expect(now.json.current.warnings).toEqual([]);
    const bad = await call(t.app, { method: 'PATCH', url: `/api/effects/${effectId}/stage`, payload: { performer: { animation: 'dance' } } });
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toContain('It has: idle, swing');
  });
});

describe('FBX characters', () => {
  // the first bytes of a binary FBX file; the converter is a stand-in, the engine's own is engine/tools/fbx_to_glb.gd
  const fbx = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0\x1a\0', 'latin1'), Buffer.alloc(5000)]);

  it('refuses an .fbx with a hint when there is no engine to convert it', async () => {
    const r = await post('Two Hand Spell Casting.fbx', fbx);
    expect(r.status).toBe(503);
    expect(r.json.error.message).toMatch(/^Two Hand Spell Casting\.fbx: FBX files are converted by Godot.*Export the model as \.glb\.$/);
  });

  it('converts an .fbx to .glb and stores it as a character', async () => {
    const plain = await fixture('characters/test_profile.glb');
    const seen: Buffer[] = [];
    const app = await makeApp({
      fbx: async (bytes) => {
        seen.push(bytes);
        return plain;
      },
    });
    try {
      const id = (await call(app.app, { method: 'POST', url: '/api/projects', payload: { name: 'FBX' } })).json.id;
      const r = await call(app.app, { method: 'POST', url: `/api/projects/${id}/assets`, ...multipart('Two Hand Spell Casting.fbx', fbx) });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.equals(fbx)).toBe(true);
      expect(r.json.kind).toBe('character');
      expect(r.json.mime).toBe('model/gltf-binary');
      expect(r.json.fileName).toBe('Two Hand Spell Casting.glb');
      expect(r.json.bytes).toBe(plain.length);
      expect(r.json.meta.character.bones.length).toBeGreaterThan(0);
      const stored = await call(app.app, { method: 'GET', url: `/api/assets/${r.json.id}/file` });
      expect(stored.body.equals(plain)).toBe(true);

      // FBX files are much larger than the .glb they become: one over the 40 MB of a .glb is still taken
      const big = Buffer.concat([fbx, Buffer.alloc(45 * 1024 * 1024, 1)]);
      const large = await call(app.app, { method: 'POST', url: `/api/projects/${id}/assets`, ...multipart('Big.fbx', big) });
      expect(large.status, JSON.stringify(large.json)).not.toBe(413);
      expect(seen).toHaveLength(2);
    } finally {
      await app.close();
    }
  });
});
