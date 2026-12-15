// Compressed .glb files (Draco, meshopt meshes; WebP or AVIF textures): the player's runtime glTF loader (Godot's
// GLTFDocument) reads none of them, so an upload that uses them is unpacked here, once, before it is checked and
// stored. Meshes are decoded with the npm packages draco3dgltf and meshoptimizer (WebAssembly inside the packages,
// nothing is fetched at run time); textures are turned into PNG with sharp.
import { readGlbJson } from '@fx/shared';

const DRACO = 'KHR_draco_mesh_compression';
const MESHOPT = 'EXT_meshopt_compression';
const WEBP = 'EXT_texture_webp';
const AVIF = 'EXT_texture_avif';

/** The compression extensions a .glb uses that this module can unpack. */
export function compressionOf(bytes: Uint8Array): string[] {
  const read = readGlbJson(bytes);
  if ('error' in read) return [];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const used = new Set([...list(read.json.extensionsUsed), ...list(read.json.extensionsRequired)]);
  return [DRACO, MESHOPT, WEBP, AVIF].filter((e) => used.has(e));
}

/**
 * The same model without Draco or meshopt compression and with WebP or AVIF textures as PNG, or null when the file
 * uses none of them (it is then stored as it came). Throws with a readable message when the data cannot be decoded.
 */
export async function decompressGlb(bytes: Uint8Array): Promise<Uint8Array | null> {
  const found = compressionOf(bytes);
  if (found.length === 0) return null;
  const [{ Logger, NodeIO }, { ALL_EXTENSIONS, KHRDracoMeshCompression, EXTMeshoptCompression, EXTTextureWebP, EXTTextureAVIF }] = await Promise.all([
    import('@gltf-transform/core'),
    import('@gltf-transform/extensions'),
  ]);
  const deps: Record<string, unknown> = {};
  if (found.includes(DRACO)) {
    const draco3d = (await import('draco3dgltf')).default;
    deps['draco3d.decoder'] = await draco3d.createDecoderModule();
  }
  if (found.includes(MESHOPT)) {
    const { MeshoptDecoder } = await import('meshoptimizer');
    await MeshoptDecoder.ready;
    deps['meshopt.decoder'] = MeshoptDecoder;
  }
  // unknown extensions (GODOT_single_root, VRMC_*) are dropped by the rewrite; the logger would print each one
  const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS).registerDependencies(deps);
  let doc;
  try {
    doc = await io.readBinary(bytes);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new Error(`the compressed data (${found.join(', ')}) could not be decoded: ${why}`);
  }
  // WebP / AVIF textures: each picture as PNG (the textures keep their samplers, materials and transforms)
  if (found.includes(WEBP) || found.includes(AVIF)) {
    const sharp = (await import('sharp')).default;
    for (const tex of doc.getRoot().listTextures()) {
      const type = tex.getMimeType();
      const image = tex.getImage();
      if ((type !== 'image/webp' && type !== 'image/avif') || !image) continue;
      try {
        tex.setImage(new Uint8Array(await sharp(image).png().toBuffer())).setMimeType('image/png');
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        throw new Error(`the texture "${tex.getName() || tex.getURI() || 'unnamed'}" (${type}) could not be read: ${why}`);
      }
      if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.(webp|avif)$/i, '.png'));
    }
  }
  // reading decoded the meshes; dropping the extensions makes the writer store them plain
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    const name = ext.extensionName;
    if (
      name === KHRDracoMeshCompression.EXTENSION_NAME ||
      name === EXTMeshoptCompression.EXTENSION_NAME ||
      name === EXTTextureWebP.EXTENSION_NAME ||
      name === EXTTextureAVIF.EXTENSION_NAME
    ) {
      ext.dispose();
    }
  }
  return io.writeBinary(doc);
}
