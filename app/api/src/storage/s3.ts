import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { ByteRange, Storage } from './types';

export type S3Options = {
  bucket: string;
  region: string;
  endpoint?: string | undefined;
  accessKeyId?: string | undefined;
  secretAccessKey?: string | undefined;
  forcePathStyle?: boolean;
};

type Presign = (client: S3Client, command: GetObjectCommand, opts: { expiresIn: number }) => Promise<string>;

/** S3 or any S3-compatible store (R2, MinIO, ...). Credentials come from the options or the usual AWS variables. */
export class S3Storage implements Storage {
  readonly prefersSignedUrls = true;
  readonly client: S3Client;

  constructor(
    private readonly opts: S3Options,
    client?: S3Client,
    private readonly presign: Presign = getSignedUrl,
  ) {
    this.client =
      client ??
      new S3Client({
        region: opts.region,
        endpoint: opts.endpoint,
        forcePathStyle: opts.forcePathStyle ?? false,
        credentials:
          opts.accessKeyId && opts.secretAccessKey
            ? { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey }
            : undefined,
      });
  }

  async put(key: string, body: Readable, opts: { contentType: string; bytes?: number }): Promise<void> {
    if (opts.bytes === undefined) throw new Error('S3Storage.put needs the length of a streamed body');
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: key,
        Body: body,
        ContentType: opts.contentType,
        ContentLength: opts.bytes,
      }),
    );
  }

  async get(key: string, range?: ByteRange): Promise<Readable> {
    const out = await this.client.send(
      new GetObjectCommand({
        Bucket: this.opts.bucket,
        Key: key,
        Range: range ? `bytes=${range.start}-${range.end}` : undefined,
      }),
    );
    const body = out.Body;
    if (body instanceof Readable) return body;
    if (body && typeof (body as { transformToWebStream?: unknown }).transformToWebStream === 'function') {
      return Readable.fromWeb(
        (body as { transformToWebStream: () => ReadableStream }).transformToWebStream(),
      );
    }
    throw new Error(`S3 returned no body for ${key}`);
  }

  async signedUrl(key: string, opts: { expiresInS: number; fileName?: string }): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.opts.bucket,
      Key: key,
      ResponseContentDisposition: opts.fileName
        ? `inline; filename*=UTF-8''${encodeURIComponent(opts.fileName)}`
        : undefined,
    });
    return this.presign(this.client, command, { expiresIn: opts.expiresInS });
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key }));
  }
}
