// Where the aggregator reads contributions from (spec 94c): the upload API's R2 bucket over its S3 API (a read-only
// token scoped to the bucket, stored as repository secrets), or a folder laid out the same way (fixtures, self-hosting,
// a local copy). Layout: bundles/<installId>/<day>-<bundleId>.json, deleted/<installId> (tombstones).

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';

export type Contributions = { bundles: unknown[]; deleted: Set<string>; skipped: number };

const MAX_BUNDLE_FILE = 8 * 1024 * 1024;

async function walk(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.isFile() && e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}

/** Every bundle under `<dir>/bundles` and the tombstones in `<dir>/deleted`. Unreadable files are counted and skipped. */
export async function readFolder(dir: string): Promise<Contributions> {
  const bundles: unknown[] = [];
  let skipped = 0;
  for (const f of await walk(join(dir, 'bundles'))) {
    try {
      bundles.push(JSON.parse(await readFile(f, 'utf8')));
    } catch {
      skipped += 1;
    }
  }
  const deleted = new Set(existsSync(join(dir, 'deleted')) ? (await readdir(join(dir, 'deleted'))).map((n) => n.replace(/\.json$/, '')) : []);
  return { bundles, deleted, skipped };
}

export type R2Source = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };

/** The same from an R2 bucket (S3 API). */
export async function readBucket(src: R2Source, o: { client?: S3Client } = {}): Promise<Contributions> {
  const s3 = o.client ?? new S3Client({ region: 'auto', endpoint: src.endpoint, credentials: { accessKeyId: src.accessKeyId, secretAccessKey: src.secretAccessKey } });
  const list = async (prefix: string) => {
    const keys: { key: string; size: number }[] = [];
    let token: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: src.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const c of page.Contents ?? []) if (c.Key) keys.push({ key: c.Key, size: c.Size ?? 0 });
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys.sort((a, b) => a.key.localeCompare(b.key));
  };
  const deleted = new Set((await list('deleted/')).map((k) => k.key.slice('deleted/'.length)));
  const bundles: unknown[] = [];
  let skipped = 0;
  for (const { key, size } of await list('bundles/')) {
    if (!key.endsWith('.json') || size > MAX_BUNDLE_FILE) {
      skipped += 1;
      continue;
    }
    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket: src.bucket, Key: key }));
      bundles.push(JSON.parse(await obj.Body!.transformToString('utf8')));
    } catch {
      skipped += 1;
    }
  }
  return { bundles, deleted, skipped };
}
