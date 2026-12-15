// The exemplar gallery's clips: every hero exemplar (spec 80a) as a short looping webm with a still, shot from the
// graph's own camera on its stage. The repository ships them in effects/exemplars/clips/ (npm run exemplar-clips makes
// them), each stamped with the hash of the graph it shows. A clip whose exemplar changed since, or that is missing,
// is rendered here on first request (needs Godot and ffmpeg) and kept in storage under that hash.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { orderGraph, type FxGraph } from '@fx/shared';
import type { ClipView, Renderer } from './agent/render';
import { ApiError, notFound } from './errors';
import { encodeClip } from './judge/clip';
import type { Storage } from './storage';
import type { Exemplar } from './tools/exemplars';

/** Shot at 640 x 360 from the graph's camera; encoded at that size (then stronger, then smaller) to stay under CLIP_BYTES. */
export const CLIP_VIEW: ClipView = { camera: 'effect', width: 640, height: 360 };
export const CLIP_STEPS = [
  [40, 360],
  [46, 360],
  [50, 270],
] as const;
export const CLIP_BYTES = 400_000;

export type ClipKind = 'clip' | 'poster';
/** clips.json: per exemplar the hash of the graph its files show. */
export type ClipIndex = Record<string, { hash: string }>;

/** The hash of a graph as the files are stamped with it: its JSON in the engine's key order, 16 hex digits. */
export function graphHash(graph: FxGraph): string {
  return createHash('sha256').update(JSON.stringify(orderGraph(graph))).digest('hex').slice(0, 16);
}

export const clipFile = (name: string, kind: ClipKind) => `${name}.${kind === 'clip' ? 'webm' : 'jpg'}`;

export function readClipIndex(dir: string): ClipIndex {
  const file = join(dir, 'clips.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ClipIndex;
  } catch {
    return {};
  }
}

/** The analysis size: frames are compared at 1/4 of the shot (160 x 90). */
const PROBE_W = 160;
const PROBE_H = 90;
/** A pixel takes part in the effect when it differs from the still stage by more than this (0 to 255, summed RGB / 3). */
const ACTION_DIFF = 28;
/** A frame with more than this share of the shot changed is a full-screen flash. */
const FLASH_SHARE = 0.6;
/** The share of the action left out on each side of the crop. */
const ACTION_TRIM = 0.05;
/** The crop never gets narrower than this share of the shot, so small effects keep some stage around them. */
export const MIN_CROP = 0.55;

export type Crop = { left: number; top: number; width: number; height: number };
export type Action = { peak: number; crop: Crop | null };

/**
 * Where and when the effect happens in a clip. The still stage is the per-pixel median of all frames (an effect is
 * there only for part of the clip), or the first frame when the effect is held for more than half of it; each frame's energy is how many pixels differ from it. `peak` is the frame with the
 * most effect on screen, full-screen flashes left out (the gallery's still), `crop` a 16:9 box around the middle 90 % of the pixels that took part
 * while the effect was at a quarter of its peak or more, with a margin; null when that box is nearly the whole shot.
 */
export async function findAction(frames: Buffer[], width: number, height: number): Promise<Action> {
  const n = frames.length;
  if (n < 3) return { peak: 0, crop: null };
  const px = PROBE_W * PROBE_H;
  const raw = await Promise.all(frames.map((f) => sharp(f).resize(PROBE_W, PROBE_H, { fit: 'fill' }).removeAlpha().raw().toBuffer()));
  const lum = raw.map((b) => {
    const out = new Uint8Array(px);
    for (let i = 0; i < px; i++) out[i] = (b[i * 3]! + b[i * 3 + 1]! + b[i * 3 + 2]!) / 3;
    return out;
  });
  const still = new Uint8Array(px);
  const column = new Uint8Array(n);
  for (let i = 0; i < px; i++) {
    for (let f = 0; f < n; f++) column[f] = lum[f]![i]!;
    still[i] = column.sort()[n >> 1]!;
  }
  const against = (stage: Uint8Array) => {
    const active = lum.map((l) => {
      const on = new Uint8Array(px);
      for (let i = 0; i < px; i++) on[i] = Math.abs(l[i]! - stage[i]!) > ACTION_DIFF ? 1 : 0;
      return on;
    });
    // a hit's full-screen frame (impact_frame: the whole screen in one colour for a frame or two) is no still and no place
    const flash = (f: number) => active[f]!.reduce((a, b) => a + b, 0) > px * FLASH_SHARE;
    const energy = active.map((on, f) => (flash(f) ? 0 : on.reduce((a, b) => a + b, 0)));
    let peak = 0;
    for (let f = 1; f < n; f++) if (energy[f]! > energy[peak]!) peak = f;
    return { active, energy, peak };
  };
  // An effect on screen for most of the clip (a loop: a torch, a campfire; a portal that holds) is part of the median,
  // so the stage is then the first frame instead, before the effect has grown.
  const first = against(lum[0]!);
  const held = first.energy.filter((e) => e > 0 && e >= first.energy[first.peak]! / 4).length > n / 2;
  const { active, energy, peak } = held ? first : against(still);
  if (energy[peak]! === 0) return { peak, crop: null };
  const heat = new Uint16Array(px);
  for (let f = 0; f < n; f++) if (energy[f]! >= energy[peak]! / 4) for (let i = 0; i < px; i++) heat[i]! += active[f]![i]!;
  // the box holds the middle 90 % of the action, weighted by how long each pixel took part (stray sparks stay out)
  const colW = new Float64Array(PROBE_W);
  const rowW = new Float64Array(PROBE_H);
  let total = 0;
  for (let y = 0; y < PROBE_H; y++)
    for (let x = 0; x < PROBE_W; x++) {
      const v = heat[y * PROBE_W + x]!;
      if (v < 2) continue;
      colW[x]! += v;
      rowW[y]! += v;
      total += v;
    }
  if (total === 0) return { peak, crop: null };
  const at = (w: Float64Array, q: number) => {
    let acc = 0;
    for (let k = 0; k < w.length; k++) if ((acc += w[k]!) >= q * total) return k;
    return w.length - 1;
  };
  const x0 = at(colW, ACTION_TRIM);
  const x1 = at(colW, 1 - ACTION_TRIM);
  const y0 = at(rowW, ACTION_TRIM);
  const y1 = at(rowW, 1 - ACTION_TRIM);
  // to shot pixels, a 12 % margin, then 16:9 (the shot's aspect) around the centre, at least MIN_CROP wide
  const sx = width / PROBE_W;
  const sy = height / PROBE_H;
  const cx = ((x0 + x1 + 1) / 2) * sx;
  const cy = ((y0 + y1 + 1) / 2) * sy;
  const aspect = width / height;
  let w = (x1 - x0 + 1) * sx * 1.24;
  const h = (y1 - y0 + 1) * sy * 1.24;
  w = Math.max(w, h * aspect, width * MIN_CROP);
  if (w >= width * 0.9) return { peak, crop: null };
  const cw = Math.round(w / 2) * 2;
  const ch = Math.round(cw / aspect / 2) * 2;
  const left = Math.round(Math.min(Math.max(cx - cw / 2, 0), width - cw));
  const top = Math.round(Math.min(Math.max(cy - ch / 2, 0), height - ch));
  return { peak, crop: { left, top, width: cw, height: ch } };
}

/** Renders one exemplar: the webm, cropped to where the effect happens, and a JPEG still of its fullest frame. */
export async function makeExemplarClip(
  graph: FxGraph,
  o: { renderer: Renderer; ffmpeg: string; tmpDir: string; signal?: AbortSignal | undefined },
): Promise<{ clip: Buffer; poster: Buffer; action: Action }> {
  if (!o.renderer.clip) throw new ApiError(503, 'clips_unavailable', 'This renderer makes no clips.');
  // exemplars use the bundled library only (engine/tex), so the folder of asset textures stays empty
  const texDir = join(o.tmpDir, 'exemplar-tex');
  await mkdir(texDir, { recursive: true });
  const shot = await o.renderer.clip(graph, { texDir, signal: o.signal, view: CLIP_VIEW });
  const meta = await sharp(shot.frames[0]!).metadata();
  const action = await findAction(shot.frames, meta.width ?? CLIP_VIEW.width, meta.height ?? CLIP_VIEW.height);
  const { crop } = action;
  const frames = crop
    ? await Promise.all(
        shot.frames.map((f) =>
          sharp(f).extract(crop).resize(meta.width ?? CLIP_VIEW.width, meta.height ?? CLIP_VIEW.height, { kernel: 'lanczos3' }).png().toBuffer(),
        ),
      )
    : shot.frames;
  const clip = await encodeClip({ frames, fps: shot.fps, ffmpeg: o.ffmpeg, tmpDir: o.tmpDir, steps: CLIP_STEPS, maxBytes: CLIP_BYTES });
  const poster = await sharp(frames[action.peak]!).resize({ height: CLIP_STEPS[0][1] }).jpeg({ quality: 80 }).toBuffer();
  return { clip, poster, action };
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

export type ClipState = 'ready' | 'on_request' | 'unavailable';

/**
 * The gallery's clips for the exemplars of `dir`. `state` says what a request gets without rendering; `file` answers
 * the bytes, rendering at most one exemplar at a time (requests for the same one share the render).
 */
export function exemplarClips(o: {
  dir: string;
  exemplars: () => Exemplar[];
  storage: Storage;
  tmpDir: string;
  renderer?: Renderer | null | undefined;
  ffmpeg?: string | null | undefined;
}) {
  const clipsDir = join(o.dir, 'clips');
  let index: ClipIndex | null = null;
  const shipped = () => (index ??= readClipIndex(clipsDir));
  const hashes = new Map<string, string>();
  const hashOf = (e: Exemplar) => {
    let h = hashes.get(e.name);
    if (!h) hashes.set(e.name, (h = graphHash(e.graph)));
    return h;
  };
  /** Shipped files that still show the exemplar as it is. */
  const current = (e: Exemplar) =>
    shipped()[e.name]?.hash === hashOf(e) && existsSync(join(clipsDir, clipFile(e.name, 'clip'))) && existsSync(join(clipsDir, clipFile(e.name, 'poster')));
  const canRender = () => !!o.renderer?.clip && !!o.ffmpeg;
  const key = (hash: string, kind: ClipKind) => `exemplar-clips/${hash}.${kind === 'clip' ? 'webm' : 'jpg'}`;
  const stored = new Set<string>();
  const running = new Map<string, Promise<void>>();
  let queue: Promise<unknown> = Promise.resolve();

  async function fromStorage(hash: string, kind: ClipKind): Promise<Buffer | null> {
    try {
      const buf = await readAll(await o.storage.get(key(hash, kind)));
      stored.add(hash);
      return buf;
    } catch {
      return null;
    }
  }

  function render(e: Exemplar, hash: string): Promise<void> {
    let job = running.get(hash);
    if (!job) {
      // one render at a time: each starts Godot and takes half a minute or so
      job = queue.then(async () => {
        const made = await makeExemplarClip(e.graph, { renderer: o.renderer!, ffmpeg: o.ffmpeg!, tmpDir: o.tmpDir });
        await o.storage.put(key(hash, 'clip'), Readable.from(made.clip), { contentType: 'video/webm', bytes: made.clip.length });
        await o.storage.put(key(hash, 'poster'), Readable.from(made.poster), { contentType: 'image/jpeg', bytes: made.poster.length });
        stored.add(hash);
      });
      queue = job.catch(() => undefined);
      running.set(hash, job);
      void job.finally(() => running.delete(hash)).catch(() => undefined);
    }
    return job;
  }

  return {
    state(e: Exemplar): ClipState {
      if (current(e) || stored.has(hashOf(e))) return 'ready';
      return canRender() ? 'on_request' : 'unavailable';
    },

    /** The clip (webm) or still (JPEG) of an exemplar by name. */
    async file(name: string, kind: ClipKind): Promise<Buffer> {
      const e = o.exemplars().find((x) => x.name === name);
      if (!e) throw notFound('Exemplar');
      if (current(e)) return readFile(join(clipsDir, clipFile(e.name, kind)));
      const hash = hashOf(e);
      const have = await fromStorage(hash, kind);
      if (have) return have;
      if (!canRender()) {
        throw new ApiError(
          404,
          'clip_missing',
          !o.renderer?.clip
            ? 'This exemplar has no clip yet and the server cannot render one: set GODOT_PATH to Godot 4.7 and restart, or run npm run exemplar-clips.'
            : 'This exemplar has no clip yet and ffmpeg was not found: install it or set FFMPEG_PATH, and restart.',
        );
      }
      await render(e, hash);
      const made = await fromStorage(hash, kind);
      if (!made) throw new ApiError(502, 'render_failed', 'The clip was rendered but could not be read back.');
      return made;
    },
  };
}

export type ExemplarClips = ReturnType<typeof exemplarClips>;
