// Characters over the size limit get smaller textures before the size check (app/api/src/glb-fit.ts).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fitGlb } from '../src/glb-fit';
import { fixture } from './helpers';

async function withTexture(size: number, alpha: boolean): Promise<Uint8Array> {
  const { NodeIO } = await import('@gltf-transform/core');
  const sharp = (await import('sharp')).default;
  const io = new NodeIO();
  const doc = await io.readBinary(new Uint8Array(await fixture('characters/test_profile.glb')));
  // noise, so the picture does not compress to nothing
  const raw = randomBytes(size * size * 4);
  if (!alpha) for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
  const png = await sharp(raw, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
  const tex = doc.createTexture('skin').setImage(new Uint8Array(png)).setMimeType('image/png');
  const mat = doc.createMaterial('body').setBaseColorTexture(tex);
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) prim.setMaterial(mat);
  return io.writeBinary(doc);
}

async function texturesOf(bytes: Uint8Array) {
  const { NodeIO } = await import('@gltf-transform/core');
  const sharp = (await import('sharp')).default;
  const doc = await new NodeIO().readBinary(bytes);
  return Promise.all(
    doc
      .getRoot()
      .listTextures()
      .map(async (t) => ({ type: t.getMimeType(), ...(await sharp(t.getImage()!).metadata()) })),
  );
}

describe('fitGlb', () => {
  it('leaves a file under the limit alone', async () => {
    const glb = await withTexture(256, false);
    expect(await fitGlb(glb, glb.byteLength)).toBeNull();
  });

  it('makes large opaque textures smaller JPEGs until the file fits', async () => {
    const glb = await withTexture(3000, false);
    const fit = await fitGlb(glb, Math.floor(glb.byteLength / 3));
    expect(fit).not.toBeNull();
    expect(fit!.bytes.byteLength).toBeLessThan(glb.byteLength / 3);
    expect(fit!.note).toMatch(/texture was made smaller \(at most (2048|1024) px\)/);
    const [tex] = await texturesOf(fit!.bytes);
    expect(tex!.type).toBe('image/jpeg');
    expect(Math.max(tex!.width!, tex!.height!)).toBeLessThanOrEqual(2048);
  });

  it('keeps transparent textures as PNG', async () => {
    const glb = await withTexture(3000, true);
    const fit = await fitGlb(glb, Math.floor(glb.byteLength / 2));
    expect(fit).not.toBeNull();
    const [tex] = await texturesOf(fit!.bytes);
    expect(tex!.type).toBe('image/png');
  });

  it('gives up when smaller textures are not enough', async () => {
    const glb = await withTexture(1024, false);
    expect(await fitGlb(glb, 1000)).toBeNull();
  });
});
