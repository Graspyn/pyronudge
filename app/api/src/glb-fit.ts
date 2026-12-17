// A character over the size limit is mostly its pictures: FBX exports and some .glb files carry 4K textures stored
// losslessly. Before the size check, such a file gets its textures made smaller (2048, then 1024 px on the long side)
// and stored as JPEG where they have no transparency, so it fits. Meshes, bones and animations are left alone.
const STEPS = [2048, 1024] as const;

export type FitResult = { bytes: Uint8Array; note: string } | null;

/** The same model with smaller textures when it is over `limit` bytes and that brings it under; null otherwise. */
export async function fitGlb(bytes: Uint8Array, limit: number): Promise<FitResult> {
  if (bytes.byteLength <= limit) return null;
  const [{ Logger, NodeIO }, { ALL_EXTENSIONS }, sharp] = await Promise.all([
    import('@gltf-transform/core'),
    import('@gltf-transform/extensions'),
    import('sharp').then((m) => m.default),
  ]);
  const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.ERROR)).registerExtensions(ALL_EXTENSIONS);
  for (const max of STEPS) {
    const doc = await io.readBinary(bytes);
    const textures = doc.getRoot().listTextures();
    if (textures.length === 0) return null;
    let changed = 0;
    for (const tex of textures) {
      const image = tex.getImage();
      const type = tex.getMimeType();
      if (!image || (type !== 'image/png' && type !== 'image/jpeg')) continue;
      const pic = sharp(image);
      const meta = await pic.metadata();
      const big = Math.max(meta.width ?? 0, meta.height ?? 0) > max;
      const opaque = !meta.hasAlpha || (await pic.stats()).isOpaque;
      if (!big && (type === 'image/jpeg' || !opaque)) continue;
      let out = sharp(image).resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
      out = opaque ? out.jpeg({ quality: 88, mozjpeg: true }) : out.png({ compressionLevel: 9 });
      tex.setImage(new Uint8Array(await out.toBuffer())).setMimeType(opaque ? 'image/jpeg' : 'image/png');
      if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.(png|jpe?g)$/i, opaque ? '.jpg' : '.png'));
      changed++;
    }
    if (changed === 0) return null;
    const smaller = await io.writeBinary(doc);
    if (smaller.byteLength <= limit) {
      return { bytes: smaller, note: `Its ${changed === 1 ? 'texture was' : `${changed} textures were`} made smaller (at most ${max} px) to fit the size limit.` };
    }
  }
  return null;
}
