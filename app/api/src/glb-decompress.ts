// Compressed .glb files (Draco, meshopt): the player's runtime glTF loader (Godot's GLTFDocument) reads neither, so an
// upload that uses them is unpacked here, once, before it is checked and stored. The decoders are the npm packages
// draco3dgltf and meshoptimizer (WebAssembly inside the packages, nothing is fetched at run time).
import { readGlbJson } from '@fx/shared';

const DRACO = 'KHR_draco_mesh_compression';
const MESHOPT = 'EXT_meshopt_compression';

/** The compression extensions a .glb uses that this module can unpack. */
export function compressionOf(bytes: Uint8Array): string[] {
  const read = readGlbJson(bytes);
  if ('error' in read) return [];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const used = new Set([...list(read.json.extensionsUsed), ...list(read.json.extensionsRequired)]);
  return [DRACO, MESHOPT].filter((e) => used.has(e));
}

/**
 * The same model without Draco or meshopt compression, or null when the file uses neither (it is then stored as it
 * came). Throws with a readable message when the compressed data cannot be decoded.
 */
export async function decompressGlb(bytes: Uint8Array): Promise<Uint8Array | null> {
  const found = compressionOf(bytes);
  if (found.length === 0) return null;
  const [{ Logger, NodeIO }, { ALL_EXTENSIONS, KHRDracoMeshCompression, EXTMeshoptCompression }] = await Promise.all([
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
    throw new Error(`the compressed meshes (${found.join(', ')}) could not be decoded: ${why}`);
  }
  // reading decoded the meshes; dropping the extensions makes the writer store them plain
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    if (ext.extensionName === KHRDracoMeshCompression.EXTENSION_NAME || ext.extensionName === EXTMeshoptCompression.EXTENSION_NAME) {
      ext.dispose();
    }
  }
  return io.writeBinary(doc);
}
