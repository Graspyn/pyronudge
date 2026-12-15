import type { Readable } from 'node:stream';

export type ByteRange = { start: number; end: number };

/**
 * Where uploaded files live. Keys look like `owner_id/project_id/asset_id/<name>`.
 * Local folder in development and tests, S3-compatible in production.
 */
export interface Storage {
  /** Writes a stream under `key`. `bytes` is the length when known (S3 needs it for a streamed body). */
  put(key: string, body: Readable, opts: { contentType: string; bytes?: number }): Promise<void>;
  /** Reads the object, or the inclusive byte range of it. */
  get(key: string, range?: ByteRange): Promise<Readable>;
  /** A link that lets a browser read the object for `expiresInS` seconds without going through the API. */
  signedUrl(key: string, opts: { expiresInS: number; fileName?: string }): Promise<string>;
  delete(key: string): Promise<void>;
  /** True when browsers should fetch files from `signedUrl` instead of through the API (S3). */
  readonly prefersSignedUrls: boolean;
}

/** Keeps keys to a safe set of characters so they work as paths and as S3 keys. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-100);
  return cleaned || 'file';
}
