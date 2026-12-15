import { execFile } from 'node:child_process';
import sharp from 'sharp';
import type { UploadMime } from '@fx/shared';

/** How many bytes `sniffType` wants to see. */
export const SNIFF_BYTES = 4096;

const ascii = (b: Buffer, start: number, end: number) => b.subarray(start, end).toString('latin1');

// ISO media brands that are pictures or audio, not video
const NON_VIDEO_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis', 'M4A ', 'M4B ', 'M4P ', 'crx ']);
const QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

/**
 * The real file type from the first bytes. Returns null for anything that is not an accepted type, whatever the
 * file is called or what the browser says it is.
 */
export function sniffType(head: Buffer): UploadMime | null {
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return 'image/webp';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return 'audio/wav';
  if (head.length >= 12 && ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (NON_VIDEO_BRANDS.has(brand)) return null;
    return 'video/mp4';
  }
  if (head.length >= 8 && QUICKTIME_ATOMS.has(ascii(head, 4, 8))) return 'video/quicktime';
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) {
    // EBML: WebM says so in its DocType element near the start; Matroska (.mkv) is not accepted
    return head.subarray(0, SNIFF_BYTES).includes('webm', 0, 'latin1') ? 'video/webm' : null;
  }
  // glTF binary (.glb): the magic "glTF"; the rest is checked by parsing it (checkGlb)
  if (head.length >= 4 && ascii(head, 0, 4) === 'glTF') return 'model/gltf-binary';
  // FBX: binary files start with "Kaydara FBX Binary", text files with a "; FBX" comment line
  if (head.length >= 18 && ascii(head, 0, 18) === 'Kaydara FBX Binary') return 'model/fbx';
  if (head.length >= 5 && ascii(head, 0, 5) === '; FBX') return 'model/fbx';
  // MP3: an ID3 tag, or an MPEG audio layer III frame header right away
  if (head.length >= 3 && ascii(head, 0, 3) === 'ID3') return 'audio/mpeg';
  if (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe6) === 0xe2) return 'audio/mpeg';
  return null;
}

export const THUMB_PX = 320;

/** Size of a picture and a 320 px WebP thumbnail of it. Throws if the file cannot be read as a picture. */
export async function pictureInfo(path: string): Promise<{ width: number; height: number; thumb: Buffer }> {
  const meta = await sharp(path).metadata();
  if (!meta.width || !meta.height) throw new Error('picture without a size');
  const thumb = await sharp(path)
    .rotate()
    .resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  // EXIF orientation 5 to 8 means the picture is shown turned by 90 degrees
  const turned = (meta.orientation ?? 1) >= 5;
  return { width: turned ? meta.height : meta.width, height: turned ? meta.width : meta.height, thumb };
}

function run(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((ok, fail) => {
    execFile(
      cmd,
      args,
      { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 60_000, windowsHide: true },
      (err, stdout) => (err ? fail(err) : ok(stdout)),
    );
  });
}

export type VideoInfo = { width: number | null; height: number | null; durationS: number | null; thumb: Buffer | null };

export type MediaTools = { ffmpeg: string | null; ffprobe: string | null };

/** Finds ffmpeg and ffprobe. Missing tools are null; uploads still work without them. */
export async function findMediaTools(ffmpegPath: string, ffprobePath: string): Promise<MediaTools> {
  const has = async (cmd: string) => {
    try {
      await run(cmd, ['-version']);
      return cmd;
    } catch {
      return null;
    }
  };
  const [ffmpeg, ffprobe] = await Promise.all([has(ffmpegPath), has(ffprobePath)]);
  return { ffmpeg, ffprobe };
}

/** Width, height and duration through ffprobe and a poster frame through ffmpeg, when they are installed. */
export async function videoInfo(path: string, tools: MediaTools): Promise<VideoInfo> {
  const info: VideoInfo = { width: null, height: null, durationS: null, thumb: null };
  if (tools.ffprobe) {
    try {
      const out = await run(tools.ffprobe, [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,duration:format=duration',
        '-of', 'json', path,
      ]);
      const j = JSON.parse(out.toString('utf8')) as {
        streams?: { width?: number; height?: number; duration?: string }[];
        format?: { duration?: string };
      };
      const s = j.streams?.[0];
      info.width = s?.width ?? null;
      info.height = s?.height ?? null;
      const d = Number(j.format?.duration ?? s?.duration);
      info.durationS = Number.isFinite(d) && d > 0 ? d : null;
    } catch {
      // not a readable video for ffprobe: keep the fields empty
    }
  }
  if (tools.ffmpeg) {
    try {
      // a frame a little into the clip; the very first one is often black
      const at = info.durationS ? Math.min(1, info.durationS * 0.1) : 0;
      const png = await run(
        tools.ffmpeg,
        ['-v', 'error', '-ss', at.toFixed(3), '-i', path, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-']
      );
      if (png.length > 0) {
        info.thumb = await sharp(png)
          .resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
      }
    } catch {
      // no poster frame; the library shows a placeholder
    }
  }
  return info;
}
