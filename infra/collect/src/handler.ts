// The upload API of contributions (spec 94c), the logic of the Cloudflare Worker in src/worker.ts. Kept free of
// Cloudflare types so it runs in tests with an in-memory bucket. Routes:
//
//   GET    /v1/info                 who runs this endpoint, how long data is kept, the limits
//   POST   /v1/bundles              one bundle (x-install-key); checked, filtered, stored under the install id
//   GET    /v1/installs/:id         what is stored under an install id (x-install-key)
//   DELETE /v1/installs/:id         deletes everything stored under it (x-install-key)
//
// R2 layout: bundles/<installId>/<day>-<bundleId>.json, installs/<installId>.json, deleted/<installId>.
// Nothing here logs request bodies or IP addresses; the IP is used only as a rate-limit key and never stored.

import { checkBundle, CONTRIB_LIMITS, personalBits, type ContribBundle, type ContribItem } from '@fx/shared/contribute';
import { wordFlags } from '@fx/shared/library';

/** The parts of an R2 bucket this uses (structural, so tests can pass a Map-backed one). */
export interface Bucket {
  put(key: string, value: string, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

/** Cloudflare's rate limiting binding: limit({ key }) answers whether this call is within the limit. */
export interface RateLimiter {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}

export type Env = {
  BUCKET: Bucket;
  /** Per IP and per install id (wrangler.toml [[ratelimits]]). Absent: no per-minute limit (local runs). */
  LIMITER?: RateLimiter;
  /** Who runs this endpoint, shown in the app next to the switch (an email or a web page). */
  OPERATOR_CONTACT?: string;
  PRIVACY_URL?: string;
  /** Days raw bundles are kept (also set as an R2 lifecycle rule). Default 365. */
  RETENTION_DAYS?: string;
  /** Where the bucket stores data, as shown to users (e.g. "EU"). */
  REGION?: string;
  /** Bundles one install may send per UTC day. Default 200. */
  DAILY_BUNDLES?: string;
};

type InstallRecord = { keyHash: string; firstSeen: string; lastSeen: string; bundles: number; items: number; day: string; today: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY = CONTRIB_LIMITS.bundleBytes + 64 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const error = (status: number, code: string, message: string, details?: string[]) => json(status, { error: { code, message, ...(details ? { details } : {}) } });

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (data: Uint8Array | string) =>
  hex(await crypto.subtle.digest('SHA-256', (typeof data === 'string' ? new TextEncoder().encode(data) : data) as Uint8Array<ArrayBuffer>));

function fromBase64(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** The first bytes of the file say it is the picture its type names. */
function isImage(b: Uint8Array, mime: string): boolean {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  if (mime === 'image/png') return b.length > 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (mime === 'image/jpeg') return b.length > 3 && at(0, 0xff, 0xd8, 0xff);
  if (mime === 'image/webp') return b.length > 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
  return false;
}

/** Why the upload API leaves an item out (null: it stays): personal data, safety, a file that is not what it says. */
export async function itemProblem(item: ContribItem): Promise<string | null> {
  const texts: (string | null)[] =
    item.kind === 'effect' ? [item.prompt] : item.kind === 'change' ? [item.request] : item.kind === 'texture' ? [item.prompt, item.description, ...item.tags] : [];
  for (const t of texts) if (t && personalBits(t).length) return `personal data (${personalBits(t).join(', ')})`;
  if (item.kind === 'texture') {
    const words = wordFlags(texts);
    if (item.safety.text || item.safety.logo || item.safety.face || words.text || words.logo || words.face) return 'safety: text, a logo or a face';
    const bytes = fromBase64(item.data);
    if (!bytes || bytes.length !== item.bytes) return 'the file does not match its size';
    if ((await sha256(bytes)) !== item.sha256) return 'the file does not match its hash';
    if (!isImage(bytes, item.mime)) return `the file is not a ${item.mime}`;
  }
  return null;
}

async function readRecord(env: Env, id: string): Promise<InstallRecord | null> {
  const o = await env.BUCKET.get(`installs/${id}.json`);
  if (!o) return null;
  try {
    return JSON.parse(await o.text()) as InstallRecord;
  } catch {
    return null;
  }
}

async function listKeys(env: Env, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BUCKET.list({ prefix, ...(cursor ? { cursor } : {}), limit: 1000 });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

async function limited(env: Env, key: string): Promise<boolean> {
  if (!env.LIMITER) return false;
  try {
    return !(await env.LIMITER.limit({ key })).success;
  } catch {
    return false;
  }
}

export async function handle(req: Request, env: Env, now: () => Date = () => new Date()): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';

  if (req.method === 'GET' && path === '/v1/info') {
    return json(200, {
      service: 'fx-collect',
      version: 1,
      operator: env.OPERATOR_CONTACT || null,
      privacyUrl: env.PRIVACY_URL || null,
      retentionDays: Number(env.RETENTION_DAYS || 365),
      region: env.REGION || null,
      limits: { bundleBytes: CONTRIB_LIMITS.bundleBytes, items: CONTRIB_LIMITS.items },
    });
  }

  if (path === '/v1/bundles') {
    if (req.method !== 'POST') return error(405, 'method_not_allowed', 'POST a bundle here.');
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return error(415, 'unsupported_media_type', 'Send JSON.');
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return error(413, 'too_large', `A bundle may be at most ${CONTRIB_LIMITS.bundleBytes} bytes.`);
    if (await limited(env, `ip:${ip}`)) return error(429, 'rate_limited', 'Too many uploads from here; try again in a minute.');
    const key = req.headers.get('x-install-key') ?? '';
    if (!/^[0-9a-f]{64}$/.test(key)) return error(401, 'no_key', 'Send the install key (x-install-key).');
    const text = await req.text();
    if (text.length > MAX_BODY) return error(413, 'too_large', `A bundle may be at most ${CONTRIB_LIMITS.bundleBytes} bytes.`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return error(400, 'bad_json', 'The body is not JSON.');
    }
    const check = checkBundle(body);
    if (!check.ok) return error(400, 'bad_bundle', 'The bundle does not fit the format.', check.issues);
    const b = check.bundle;
    if (await limited(env, `install:${b.installId}`)) return error(429, 'rate_limited', 'Too many uploads from this install; try again in a minute.');
    const keyHash = await sha256(key);
    const rec = await readRecord(env, b.installId);
    if (rec && rec.keyHash !== keyHash) return error(403, 'wrong_key', 'This install id belongs to another key.');
    const day = now().toISOString().slice(0, 10);
    const today = rec && rec.day === day ? rec.today : 0;
    if (today >= Number(env.DAILY_BUNDLES || 200)) return error(429, 'daily_limit', 'This install sent its uploads for today; the rest waits until tomorrow.');
    // the server's own check: items with personal data, a safety flag or a broken file are left out
    const kept: ContribItem[] = [];
    const dropped: { index: number; reason: string }[] = [];
    for (const [index, item] of b.items.entries()) {
      const why = await itemProblem(item);
      if (why) dropped.push({ index, reason: why });
      else kept.push(item);
    }
    if (!kept.length) return error(422, 'nothing_kept', 'Every item was left out.', dropped.map((d) => `item ${d.index}: ${d.reason}`));
    const stored: ContribBundle = { ...b, items: kept };
    await env.BUCKET.put(`bundles/${b.installId}/${day}-${b.id}.json`, JSON.stringify(stored), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { receivedAt: now().toISOString() },
    });
    const at = now().toISOString();
    await env.BUCKET.put(
      `installs/${b.installId}.json`,
      JSON.stringify({
        keyHash,
        firstSeen: rec?.firstSeen ?? at,
        lastSeen: at,
        bundles: (rec?.bundles ?? 0) + 1,
        items: (rec?.items ?? 0) + kept.length,
        day,
        today: today + 1,
      } satisfies InstallRecord),
      { httpMetadata: { contentType: 'application/json' } },
    );
    return json(201, { id: b.id, accepted: kept.length, dropped });
  }

  const m = /^\/v1\/installs\/([^/]+)$/.exec(path);
  if (m) {
    const id = m[1]!.toLowerCase();
    if (!UUID.test(id)) return error(404, 'not_found', 'No such install.');
    if (await limited(env, `ip:${ip}`)) return error(429, 'rate_limited', 'Too many requests from here; try again in a minute.');
    const key = req.headers.get('x-install-key') ?? '';
    const rec = await readRecord(env, id);
    if (!rec) return error(404, 'not_found', 'Nothing is stored under this install id.');
    if (!/^[0-9a-f]{64}$/.test(key) || (await sha256(key)) !== rec.keyHash) return error(403, 'wrong_key', 'Only the install that sent the data can see or delete it.');
    if (req.method === 'GET') return json(200, { installId: id, firstSeen: rec.firstSeen, lastSeen: rec.lastSeen, bundles: rec.bundles, items: rec.items });
    if (req.method === 'DELETE') {
      const keys = await listKeys(env, `bundles/${id}/`);
      for (let i = 0; i < keys.length; i += 1000) await env.BUCKET.delete(keys.slice(i, i + 1000));
      await env.BUCKET.delete(`installs/${id}.json`);
      // a tombstone, so a pack being built right now leaves this install out too; it holds no data
      await env.BUCKET.put(`deleted/${id}`, '', { customMetadata: { at: now().toISOString().slice(0, 10) } });
      return json(200, { installId: id, removed: keys.length });
    }
    return error(405, 'method_not_allowed', 'GET or DELETE.');
  }

  return error(404, 'not_found', 'Routes: GET /v1/info, POST /v1/bundles, GET or DELETE /v1/installs/:id.');
}
