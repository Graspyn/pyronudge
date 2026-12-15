import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { askedStyleOf, styleFamily } from '@fx/shared';
import { darkFrames } from './frames';
import type { Embedder } from './embed';
import type { JudgePython, ScoreResult } from './python';

/**
 * The judge's scores of a five-frame sheet with its request in words, outside the database (the bench, spec 60):
 * embeds the five dark-plate frames and the text, then scores with the model file. Null when the model reads another
 * embedder's vectors.
 */
export async function scoreSheet(o: {
  sheet: Buffer;
  text: string;
  stylePack: string;
  model: Record<string, unknown>;
  embedder: Embedder;
  python: JudgePython;
  tmpDir: string;
}): Promise<ScoreResult | null> {
  await mkdir(o.tmpDir, { recursive: true });
  const dir = await mkdtemp(join(o.tmpDir, 'judge-sheet-'));
  try {
    const files: string[] = [];
    for (const [i, f] of (await darkFrames(o.sheet)).entries()) {
      files.push(join(dir, `f${i}.png`));
      await writeFile(files[i]!, f);
    }
    const out = await o.embedder.embed({ images: files, texts: o.text ? [o.text] : [] });
    if (out.model !== o.model.embedModel || out.dim !== o.model.dim) return null;
    const asked = askedStyleOf({ description: o.text, stylePack: o.stylePack });
    const [s] = await o.python.score(o.model, [
      {
        id: 'sheet',
        frames: out.images.flat(),
        prompt: out.texts?.[0] ?? null,
        refs: null,
        gotStyle: styleFamily(o.stylePack),
        askedStyle: asked.style,
        askedFrom: asked.from,
      },
    ]);
    return s ?? null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
