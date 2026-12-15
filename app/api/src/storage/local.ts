import { createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ByteRange, Storage } from './types';

/** Files in a folder on disk. Signed links point at `/api/storage/<key>` and are checked with an HMAC. */
export class LocalStorage implements Storage {
  readonly prefersSignedUrls = false;
  private readonly root: string;

  constructor(
    root: string,
    private readonly secret: string,
    private readonly urlPrefix = '/api/storage/',
  ) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep)) throw new Error(`storage key outside the storage folder: ${key}`);
    return p;
  }

  async put(key: string, body: Readable, _opts?: { contentType: string; bytes?: number }): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.part`;
    try {
      await pipeline(body, createWriteStream(tmp));
      await rename(tmp, p);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  async get(key: string, range?: ByteRange): Promise<Readable> {
    const p = this.path(key);
    const stream = createReadStream(p, range ? { start: range.start, end: range.end } : {});
    // surface "file missing" here instead of as a stream error after headers are sent
    await new Promise<void>((ok, fail) => {
      stream.once('open', () => ok());
      stream.once('error', fail);
    });
    return stream;
  }

  private sign(key: string, expires: number): string {
    return createHmac('sha256', this.secret).update(`${key}\n${expires}`).digest('base64url');
  }

  async signedUrl(key: string, opts: { expiresInS: number }): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + opts.expiresInS;
    const path = key.split('/').map(encodeURIComponent).join('/');
    return `${this.urlPrefix}${path}?expires=${expires}&sig=${this.sign(key, expires)}`;
  }

  /** Checks a link made by `signedUrl`. */
  verify(key: string, expires: number, sig: string): boolean {
    if (!Number.isFinite(expires) || expires < Date.now() / 1000) return false;
    const want = Buffer.from(this.sign(key, expires));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  /** For tests and tools: where a key lives on disk. */
  filePath(key: string): string {
    return this.path(key);
  }
}
