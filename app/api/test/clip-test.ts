import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import type { Embedder } from '../src/judge/embed';
import { SAFETY_SENTENCES } from '../src/library/safety';

// A stand-in CLIP for the global library tests. A picture's vector comes from its bytes (equal pictures, equal vectors,
// different ones far apart); pure red pictures "show a face". The safety sentences point at their own axes. A text has
// no relation to any picture unless a test names one: `aliases` maps a word to a vector (a picture's own, or a mix of
// it with an unrelated axis for a partial match).

export const DIM = 40;
export const UNRELATED = 39;
const IMAGES = 32;

export type TestClip = Embedder & {
  aliases: Map<string, number[]>;
  /** Makes embed throw, for a server whose embedder fails. */
  broken: boolean;
  calls: number;
  /** The axis of each picture seen so far, by its bytes: every different picture gets an axis of its own. */
  axes: Map<string, number>;
};

export function createTestClip(): TestClip {
  const clip: TestClip = {
    label: 'test clip',
    aliases: new Map(),
    broken: false,
    calls: 0,
    axes: new Map(),
    describe: async () => ({ name: 'test-clip', dim: DIM, text: true, available: true, note: 'test' }),
    async embed({ images, texts }) {
      clip.calls += 1;
      if (clip.broken) throw new Error('the embedder did not run');
      const vecs = await Promise.all(
        images.map(async (file) => {
          const bytes = await readFile(file);
          const { channels } = await sharp(bytes).removeAlpha().stats();
          const v = new Array<number>(DIM).fill(0);
          if (channels[0]!.mean > 250 && channels[1]!.mean < 5) {
            v[34] = 1;
          } else {
            const key = createHash('sha256').update(bytes).digest('hex');
            if (!clip.axes.has(key)) clip.axes.set(key, clip.axes.size % IMAGES);
            v[clip.axes.get(key)!] = 1;
          }
          const n = Math.hypot(...v);
          return v.map((x) => x / n);
        }),
      );
      const sentence = (t: string) => {
        const i = SAFETY_SENTENCES.indexOf(t);
        const v = new Array<number>(DIM).fill(0);
        if (i >= 0 && i < 3) {
          v[IMAGES + i] = 1;
          return v;
        }
        if (i >= 3) {
          for (let k = 0; k < IMAGES; k++) v[k] = 1 / Math.sqrt(IMAGES);
          return v;
        }
        for (const [word, vec] of clip.aliases) if (t.toLowerCase().includes(word)) return vec;
        v[UNRELATED] = 1;
        return v;
      };
      return { model: 'test-clip', dim: DIM, images: vecs, texts: texts.length ? texts.map(sentence) : null };
    },
  };
  return clip;
}

/** A vector that is `cos` similar to `vec` (unit length) and otherwise points at an unrelated axis. */
export function mix(vec: number[], cos: number): number[] {
  const out = vec.map((x) => x * cos);
  out[UNRELATED] = Math.sqrt(1 - cos * cos);
  return out;
}
