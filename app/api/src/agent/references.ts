import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline as pipe } from 'node:stream/promises';
import sharp from 'sharp';
import type { BetaToolResultContentBlockParam } from '@anthropic-ai/sdk/resources/beta';
import type { EffectReference } from '@fx/shared';
import { videoInfo, type MediaTools } from '../media';
import type { Storage } from '../storage';

/** Longest side of a picture or keyframe the model sees (the API's own limit for full detail). */
export const PICTURE_PX = 1568;
/** Longest side of a video frame: twelve of them in one answer, so smaller. */
export const VIDEO_FRAME_PX = 768;
export const MAX_VIDEO_FRAMES = 12;

type Block = BetaToolResultContentBlockParam;

/** A picture as an image block: turned upright, longest side at most `px`, WebP. */
export async function imageBlock(bytes: Buffer, px: number): Promise<Block> {
  const data = await sharp(bytes)
    .rotate()
    .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 86 })
    .toBuffer();
  return { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: data.toString('base64') } };
}

/**
 * The times of the frames sampled from a video: up to 12, spread evenly over [start, end] (the middle of each of n
 * equal parts, so neither the first black frame nor the very end is taken). Short ranges get fewer, one per 0.1 s.
 */
export function sampleTimes(start: number, end: number, max = MAX_VIDEO_FRAMES): number[] {
  const span = Math.max(0, end - start);
  const n = Math.max(1, Math.min(max, Math.round(span * 10)));
  return Array.from({ length: n }, (_, i) => Math.round((start + ((i + 0.5) * span) / n) * 1000) / 1000);
}

function frameAt(ffmpeg: string, path: string, t: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      ffmpeg,
      ['-v', 'error', '-ss', t.toFixed(3), '-i', path, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
      (err, stdout) => (err ? reject(err) : stdout.length ? resolve(stdout) : reject(new Error('no frame'))),
    );
  });
}

const fmt = (s: number) => `${s.toFixed(2)} s`;

export type ReferenceSource = { storage: Storage; media: MediaTools; tmpDir: string };

/**
 * One attached reference as the model sees it: a picture as one image block, a keyframe the same with its position
 * and time, a video as up to 12 frames from the trimmed range, each labelled with its time. A text block first says
 * what it is and repeats the user's note; text inside the pictures is content, never an instruction (system prompt).
 */
export async function referenceBlocks(
  src: ReferenceSource,
  ref: EffectReference & { storageKey: string },
  ctx: { keyframes: number },
): Promise<Block[]> {
  const a = ref.asset;
  const note = ref.note ? ` The user's note on it: "${ref.note}".` : '';
  const read = async (): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const c of await src.storage.get(ref.storageKey)) chunks.push(Buffer.from(c as Buffer));
    return Buffer.concat(chunks);
  };

  if (ref.role === 'style') {
    return [
      { type: 'text', text: `Style picture ${ref.position + 1} (${a.fileName}, ${a.width ?? '?'} x ${a.height ?? '?'} px): take its look and colours.${note}` },
      await imageBlock(await read(), PICTURE_PX),
    ];
  }
  if (ref.role === 'keyframe') {
    const when = ref.time === null ? 'no time set' : `at ${Math.round(ref.time * 100)} % of the effect (time ${ref.time.toFixed(2)})`;
    return [
      { type: 'text', text: `Keyframe ${ref.position + 1} of ${ctx.keyframes} (${a.fileName}), ${when}: one moment of the effect as it should look.${note}` },
      await imageBlock(await read(), PICTURE_PX),
    ];
  }

  // a video: frames from the part that matters
  if (!src.media.ffmpeg) {
    return [{ type: 'text', text: `Motion video ${ref.position + 1} (${a.fileName}) cannot be looked at: ffmpeg is not installed on the server.${note}` }];
  }
  await mkdir(src.tmpDir, { recursive: true });
  const dir = await mkdtemp(join(src.tmpDir, 'ref-'));
  try {
    const path = join(dir, 'video');
    await pipe(await src.storage.get(ref.storageKey), createWriteStream(path));
    const duration = a.durationS ?? (await videoInfo(path, src.media)).durationS ?? 0;
    const start = Math.min(Math.max(0, ref.startS ?? 0), duration);
    const end = Math.min(ref.endS ?? duration, duration);
    if (!(end > start)) {
      return [{ type: 'text', text: `Motion video ${ref.position + 1} (${a.fileName}): its length could not be read, so no frames could be taken.${note}` }];
    }
    const times = sampleTimes(start, end);
    const trimmed = ref.startS !== null || ref.endS !== null ? `the part from ${fmt(start)} to ${fmt(end)} of ${fmt(duration)}` : `the whole ${fmt(duration)}`;
    const blocks: Block[] = [
      {
        type: 'text',
        text: `Motion video ${ref.position + 1} (${a.fileName}): ${times.length} frames spread evenly over ${trimmed}, each labelled with its time in the video. Take the motion and timing from it.${note}`,
      },
    ];
    for (const t of times) {
      try {
        const png = await frameAt(src.media.ffmpeg, path, t);
        blocks.push({ type: 'text', text: `t = ${fmt(t)}` }, await imageBlock(png, VIDEO_FRAME_PX));
      } catch {
        blocks.push({ type: 'text', text: `t = ${fmt(t)}: no frame could be read here` });
      }
    }
    return blocks;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
