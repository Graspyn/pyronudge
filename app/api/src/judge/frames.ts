import sharp from 'sharp';

/** The five dark-plate frames of a five-frame sheet (bench `fiveFrames`: two rows of label + square tile). */
export async function darkFrames(sheet: Buffer): Promise<Buffer[]> {
  const meta = await sharp(sheet).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const tile = Math.floor(w / 5);
  const rowH = Math.floor(h / 2);
  const top = Math.max(0, rowH - tile);
  const side = Math.min(tile, rowH);
  if (side < 8) throw new Error('the picture is too small to be a five-frame sheet');
  return Promise.all(
    Array.from({ length: 5 }, (_, i) => sharp(sheet).extract({ left: i * tile, top, width: side, height: side }).png().toBuffer()),
  );
}
