import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocalStorage, S3Storage, safeFileName, type Storage } from '../src/storage';

const key = 'owner/project/asset/name.txt';

/** The same checks for every implementation of the interface. */
function contract(name: string, make: () => Promise<Storage>) {
  describe(`${name} storage`, () => {
    let s: Storage;
    beforeAll(async () => {
      s = await make();
    });
    it('puts, gets, gets a range and deletes', async () => {
      await s.put(key, Readable.from([Buffer.from('hello '), Buffer.from('world')]), { contentType: 'text/plain', bytes: 11 });
      expect(await text(await s.get(key))).toBe('hello world');
      expect(await text(await s.get(key, { start: 6, end: 10 }))).toBe('world');
      const url = await s.signedUrl(key, { expiresInS: 60, fileName: 'name.txt' });
      expect(url).toMatch(/^(\/api\/storage\/|https:\/\/)/);
      await s.delete(key);
      await expect(s.get(key)).rejects.toThrow();
    });
  });
}

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fx-storage-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

contract('local', async () => new LocalStorage(join(dir, 'local'), 'secret'));

/** An in-memory stand-in for S3Client.send, enough for the commands the storage uses. */
function mockS3() {
  const objects = new Map<string, { body: Buffer; type: string | undefined }>();
  const send = vi.fn(async (cmd: unknown) => {
    if (cmd instanceof PutObjectCommand) {
      const chunks: Buffer[] = [];
      for await (const c of cmd.input.Body as Readable) chunks.push(Buffer.from(c));
      const body = Buffer.concat(chunks);
      expect(body.length).toBe(cmd.input.ContentLength);
      objects.set(`${cmd.input.Bucket}/${cmd.input.Key}`, { body, type: cmd.input.ContentType });
      return {};
    }
    if (cmd instanceof GetObjectCommand) {
      const o = objects.get(`${cmd.input.Bucket}/${cmd.input.Key}`);
      if (!o) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
      const m = /^bytes=(\d+)-(\d+)$/.exec(cmd.input.Range ?? '');
      const body = m ? o.body.subarray(Number(m[1]), Number(m[2]) + 1) : o.body;
      return { Body: Readable.from([body]) };
    }
    if (cmd instanceof DeleteObjectCommand) {
      objects.delete(`${cmd.input.Bucket}/${cmd.input.Key}`);
      return {};
    }
    throw new Error('unexpected command');
  });
  return { client: { send } as unknown as S3Client, send, objects };
}

contract('S3 (mock)', async () => {
  const { client } = mockS3();
  return new S3Storage({ bucket: 'b', region: 'eu-central-1' }, client, async (_c, cmd, o) =>
    `https://b.s3.example/${cmd.input.Key}?X-Amz-Expires=${o.expiresIn}`);
});

describe('S3 storage', () => {
  it('sends the bucket, key, type and length, and presigns links with the file name', async () => {
    const { client, objects } = mockS3();
    const presign = vi.fn(async (_client: S3Client, _cmd: GetObjectCommand, _opts: { expiresIn: number }) => 'https://signed.example/x');
    const s = new S3Storage({ bucket: 'fx', region: 'eu-central-1' }, client, presign);
    await s.put('a/b/c/x.png', Readable.from([Buffer.from('png')]), { contentType: 'image/png', bytes: 3 });
    expect(objects.get('fx/a/b/c/x.png')).toEqual({ body: Buffer.from('png'), type: 'image/png' });
    expect(await s.signedUrl('a/b/c/x.png', { expiresInS: 600, fileName: 'flare 1.png' })).toBe('https://signed.example/x');
    const [, cmd, opts] = presign.mock.calls[0]!;
    expect(cmd.input).toMatchObject({ Bucket: 'fx', Key: 'a/b/c/x.png' });
    expect(cmd.input.ResponseContentDisposition).toContain('flare%201.png');
    expect(opts.expiresIn).toBe(600);
    expect(s.prefersSignedUrls).toBe(true);
  });

  it('needs the length of a streamed body', async () => {
    const s = new S3Storage({ bucket: 'fx', region: 'x' }, mockS3().client);
    await expect(s.put('k', Readable.from(['x']), { contentType: 'text/plain' })).rejects.toThrow(/length/);
  });
});

describe('local storage', () => {
  it('writes under the folder and refuses keys that leave it', async () => {
    const s = new LocalStorage(join(dir, 'safe'), 'secret');
    await s.put('o/p/a/f.txt', Readable.from(['x']), { contentType: 'text/plain' });
    expect(await readFile(join(dir, 'safe/o/p/a/f.txt'), 'utf8')).toBe('x');
    await expect(s.put('../escape.txt', Readable.from(['x']), { contentType: 'text/plain' })).rejects.toThrow();
    await expect(stat(join(dir, 'escape.txt'))).rejects.toThrow();
  });

  it('checks signed links', async () => {
    const s = new LocalStorage(join(dir, 'signed'), 'secret');
    const url = new URL(await s.signedUrl('o/p/a/f.txt', { expiresInS: 60 }), 'http://x');
    const exp = Number(url.searchParams.get('expires'));
    const sig = url.searchParams.get('sig')!;
    expect(s.verify('o/p/a/f.txt', exp, sig)).toBe(true);
    expect(s.verify('o/p/a/g.txt', exp, sig)).toBe(false);
    expect(s.verify('o/p/a/f.txt', exp + 1, sig)).toBe(false);
    expect(new LocalStorage(dir, 'other').verify('o/p/a/f.txt', exp, sig)).toBe(false);
  });
});

describe('safeFileName', () => {
  it('keeps names to safe characters', () => {
    expect(safeFileName('my flare (1).png')).toBe('my_flare_1_.png');
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('C:\\x\\Schöne Grüße.mp4')).toBe('Schone_Gru_e.mp4');
    expect(safeFileName('.hidden')).toBe('hidden');
    expect(safeFileName('')).toBe('file');
  });
});
