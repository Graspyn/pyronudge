import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

/** The judge's clips (spec 60, judge in motion): a looping webm per render, 16 frames and a few numbers over time. */

export const CLIP_HEIGHT = 480;
export const CLIP_MAX_BYTES = 1_000_000;
export const MOTION_FRAMES = 16;

/** `count` items spread evenly over a list, first and last included. */
export function evenly<T>(items: T[], count = MOTION_FRAMES): T[] {
  if (items.length === 0) return [];
  return Array.from({ length: count }, (_, i) => items[Math.round((i * (items.length - 1)) / Math.max(count - 1, 1))]!);
}

function ffmpegRun(ffmpeg: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { timeout: 180_000 }, (err, _out, stderr) =>
      err ? reject(new Error(`ffmpeg: ${(stderr || err.message).split('\n').filter(Boolean).slice(-1)[0] ?? 'failed'}`)) : resolve(),
    );
  });
}

/**
 * The frames as a looping webm (VP9, no sound), about 480 px tall. A clip over CLIP_MAX_BYTES is encoded again with
 * stronger compression, then smaller, so it stays near 1 MB.
 */
export async function encodeClip(o: {
  frames: Buffer[];
  fps: number;
  ffmpeg: string;
  tmpDir: string;
  /** The tries, [crf, height] each, until one fits `maxBytes`. Default: the judge's (480 px, then stronger, then 360 px). */
  steps?: readonly (readonly [number, number])[];
  maxBytes?: number;
}): Promise<Buffer> {
  const dir = await mkdtemp(join(o.tmpDir, 'judge-clip-'));
  try {
    for (const [i, f] of o.frames.entries()) await writeFile(join(dir, `f${String(i).padStart(4, '0')}.png`), f);
    const out = join(dir, 'clip.webm');
    let clip: Buffer = Buffer.alloc(0);
    const steps = o.steps ?? ([[38, CLIP_HEIGHT], [48, CLIP_HEIGHT], [56, 360]] as const);
    for (const [crf, height] of steps) {
      await ffmpegRun(o.ffmpeg, [
        '-framerate', String(o.fps),
        '-i', join(dir, 'f%04d.png'),
        // an even width for the encoder, the height as asked (small stand-in frames are scaled up)
        '-vf', `scale=-2:${height}:flags=lanczos,format=yuv420p`,
        '-c:v', 'libvpx-vp9', '-crf', String(crf), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1',
        '-an', out,
      ]);
      clip = await readFile(out);
      if (clip.length <= (o.maxBytes ?? CLIP_MAX_BYTES)) break;
    }
    return clip;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The clip over time, 18 numbers: its brightness above the empty stage at 16 evenly spaced moments (0 to 1, 1 at the
 * brightest), when it is brightest relative to impact (in effect lengths, negative before impact), and how long it
 * takes from that peak to fade below a fifth of it (in effect lengths). The last frame, after the effect has ended,
 * is the empty stage.
 */
export async function temporalFeatures(frames: Buffer[], times: number[], impact: number, length: number): Promise<number[]> {
  const lum = await Promise.all(
    frames.map(async (f) => {
      const s = await sharp(f).removeAlpha().greyscale().stats();
      return s.channels[0]!.mean / 255;
    }),
  );
  const base = lum[lum.length - 1] ?? 0;
  const energy = lum.map((l) => Math.max(0, l - base));
  const peak = Math.max(...energy, 0);
  const at = energy.indexOf(peak);
  const L = Math.max(length, 0.05);
  const curve = evenly(energy).map((e) => (peak > 0 ? e / peak : 0));
  let fadeEnd = energy.length - 1;
  for (let i = at; i < energy.length; i++) {
    if (energy[i]! < 0.2 * peak) {
      fadeEnd = i;
      break;
    }
  }
  const tPeak = times[at] ?? 0;
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  return [...curve, (tPeak - impact) / L, peak > 0 ? ((times[fadeEnd] ?? tPeak) - tPeak) / L : 0].map(round);
}
