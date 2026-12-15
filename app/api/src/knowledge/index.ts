// The knowledge pack at runtime (spec 94c): on start (unless the user turned it off) the app looks at latest.json,
// downloads a newer pack, checks its hash and its Ed25519 signature against the trusted keys, and applies it. Nothing
// here needs a code update: the pack is data the app and the agent read.
//
// DATA_DIR/knowledge/current/   manifest.json, stats.json, lessons.json, bar.json, candidates.json, exemplars/<style>/
// DATA_DIR/knowledge/settings.json   the switch and the last check
// Library additions go into the global library (the database), as approved entries of the owner "knowledge-pack".

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import {
  candidateDecisionInput,
  knowledgeCandidate,
  knowledgeSettingsInput,
  packPointer,
  type CandidateItem,
  type KnowledgeCandidate,
  type KnowledgePack,
  type KnowledgeStatus,
  type PackResult,
  type ReviewDecisions,
} from '@fx/shared';
import { globalAssets } from '../db/schema';
import { ApiError, notFound } from '../errors';
import type { CurrentUser, ToolDeps } from '../tools/context';
import { parseInput } from '../tools/input';
import { candidateExemplar } from './aggregate';
import { decodePack, DEFAULT_KNOWLEDGE_REPO_DIR, loadTrustedKeys, sha256Hex, verifyPack, type TrustedKey } from './pack';

export { DEFAULT_KNOWLEDGE_REPO_DIR } from './pack';
export { currentDir, lessonsText, packBarFileFor, packExemplarsDir, readLessons, readStats } from './read';
import { currentDir, packExemplarsDir, readJsonCached, readLessons, readStats } from './read';

/** The id the global library stores a pack entry under: its file hash as a UUID, so applying twice adds it once. */
const packAssetId = (sha256: string) => `${sha256.slice(0, 8)}-${sha256.slice(8, 12)}-4${sha256.slice(13, 16)}-8${sha256.slice(17, 20)}-${sha256.slice(20, 32)}`;
export const PACK_OWNER = 'knowledge-pack';

export type KnowledgeOptions = {
  /** DATA_DIR/knowledge. */
  dir: string;
  /** latest.json (https, http or file). Empty: no checks. */
  url: string;
  /** Extra trusted keys (KNOWLEDGE_PUBLIC_KEYS), base64 SPKI DER. */
  publicKeys?: string[];
  /** Default of the "look for a new pack" switch (KNOWLEDGE_CHECK). */
  check?: boolean;
  /** The repository's knowledge folder (trusted keys, shipped stats, review decisions). */
  repoDir?: string;
  fetch?: typeof fetch;
  now?: () => number;
  isAdmin?: (user: CurrentUser) => boolean;
};

/** `check` is the switch as it stands; `chosen` is what the user set, if they did (else KNOWLEDGE_CHECK decides). */
type Settings = { check: boolean; chosen?: boolean; lastCheckAt: string | null; lastResult: PackResult | null; note: string | null };
type Manifest = { pack: number; createdAt: string; appliedAt: string; counts: NonNullable<KnowledgeStatus['current']>['counts'] };

const MAX_PACK_BYTES = 200 * 1024 * 1024;

export function createKnowledge(deps: Pick<ToolDeps, 'db' | 'storage'>, opts: KnowledgeOptions) {
  const { db, storage } = deps;
  const repoDir = opts.repoDir ?? DEFAULT_KNOWLEDGE_REPO_DIR;
  const doFetch = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? Date.now;
  const settingsFile = join(opts.dir, 'settings.json');
  const isAdmin = opts.isAdmin ?? (() => false);
  const keys = (): TrustedKey[] => loadTrustedKeys(repoDir, opts.publicKeys ?? []);
  let running: Promise<PackResult> | null = null;

  async function readSettings(): Promise<Settings> {
    try {
      const s = JSON.parse(await readFile(settingsFile, 'utf8')) as Partial<Settings>;
      const chosen = typeof s.check === 'boolean' ? s.check : undefined;
      return { check: chosen ?? opts.check ?? true, chosen, lastCheckAt: s.lastCheckAt ?? null, lastResult: s.lastResult ?? null, note: s.note ?? null };
    } catch {
      return { check: opts.check ?? true, lastCheckAt: null, lastResult: null, note: null };
    }
  }
  async function saveSettings(s: Settings) {
    await mkdir(opts.dir, { recursive: true });
    // only a switch the user moved is stored, so a changed KNOWLEDGE_CHECK still applies to everyone else
    await writeFile(settingsFile, JSON.stringify({ check: s.chosen, lastCheckAt: s.lastCheckAt, lastResult: s.lastResult, note: s.note }, null, 2));
  }
  function manifest(): Manifest | null {
    const f = join(currentDir(opts.dir), 'manifest.json');
    if (!existsSync(f)) return null;
    try {
      return JSON.parse(readFileSync(f, 'utf8')) as Manifest;
    } catch {
      return null;
    }
  }

  /** Bytes of an http(s) or file URL, or of a path. */
  async function load(url: string, max: number): Promise<Buffer> {
    if (/^https?:\/\//i.test(url)) {
      const res = await doFetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'follow' });
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      const len = Number(res.headers.get('content-length') || 0);
      if (len > max) throw new Error(`${url} is larger than ${Math.round(max / 1048576)} MB`);
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length > max) throw new Error(`${url} is larger than ${Math.round(max / 1048576)} MB`);
      return b;
    }
    const path = url.startsWith('file:') ? fileURLToPath(url) : url;
    return readFile(path);
  }

  /** Writes the pack into current/ (a fresh folder, swapped in at the end) and its library entries into the database. */
  async function apply(pack: KnowledgePack): Promise<Manifest> {
    const next = join(opts.dir, 'next');
    await rm(next, { recursive: true, force: true });
    await mkdir(next, { recursive: true });
    const json = (name: string, v: unknown) => writeFile(join(next, name), JSON.stringify(v, null, 2));
    await json('stats.json', pack.stats);
    await json('lessons.json', pack.lessons);
    if (pack.bar) await json('bar.json', pack.bar);
    await json('candidates.json', pack.review.candidates);
    for (const e of pack.exemplars) {
      const dir = join(next, 'exemplars', e.style);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${e.name}.fx.json`), JSON.stringify(e.graph, null, 2));
      await writeFile(join(dir, `${e.name}.md`), e.card);
    }
    let library = 0;
    for (const entry of pack.library) if (await addToLibrary(entry)) library += 1;
    const m: Manifest = {
      pack: pack.pack,
      createdAt: pack.createdAt,
      appliedAt: new Date(now()).toISOString(),
      counts: { lessons: pack.lessons.length, exemplars: pack.exemplars.length, library: pack.library.length, candidates: pack.review.candidates.length, effects: pack.stats.effects.kept + pack.stats.effects.undone },
    };
    await json('manifest.json', m);
    const cur = currentDir(opts.dir);
    const old = join(opts.dir, 'previous');
    await rm(old, { recursive: true, force: true });
    if (existsSync(cur)) await rename(cur, old);
    await rename(next, cur);
    return { ...m, counts: { ...m.counts, library } };
  }

  async function addToLibrary(e: KnowledgePack['library'][number]): Promise<boolean> {
    const file = Buffer.from(e.data, 'base64');
    if (sha256Hex(file) !== e.sha256) return false;
    const id = packAssetId(e.sha256);
    const ext = e.mime === 'image/png' ? 'png' : e.mime === 'image/webp' ? 'webp' : 'jpg';
    const dir = `library/pack-${e.sha256.slice(0, 16)}`;
    const storageKey = `${dir}/${e.assetKind}.${ext}`;
    const thumbKey = `${dir}/thumb-320.webp`;
    const [have] = await db.select({ id: globalAssets.id }).from(globalAssets).where(eq(globalAssets.id, id));
    if (have) return false;
    const thumb = await sharp(file).resize({ width: 320, height: 320, fit: 'inside' }).webp({ quality: 80 }).toBuffer().catch(() => null);
    await storage.put(storageKey, Readable.from(file), { contentType: e.mime, bytes: file.length });
    if (thumb) await storage.put(thumbKey, Readable.from(thumb), { contentType: 'image/webp', bytes: thumb.length });
    const inserted = await db
      .insert(globalAssets)
      .values({
        id,
        kind: e.assetKind,
        ownerHash: PACK_OWNER,
        sourceAssetId: id,
        fileName: `${e.assetKind}.${ext}`,
        mime: e.mime,
        bytes: file.length,
        width: e.width,
        height: e.height,
        sha256: e.sha256,
        storageKey,
        thumbKey: thumb ? thumbKey : null,
        previewKey: null,
        prompt: e.prompt,
        description: e.description,
        tags: e.tags,
        madeFrom: null,
        meta: e.meta,
        model: e.model,
        embedModel: e.embedModel,
        dim: e.embedding?.length ?? null,
        embedding: e.embedding,
        status: 'approved',
        safety: { text: false, logo: false, face: false, notes: ['from the knowledge pack'] },
        qualityVia: 'pack',
        qualityScore: e.quality,
      })
      .onConflictDoNothing()
      .returning({ id: globalAssets.id });
    return inserted.length > 0;
  }

  async function runCheck(force: boolean): Promise<PackResult> {
    const s = await readSettings();
    const done = async (result: PackResult, note: string | null) => {
      await saveSettings({ ...s, lastCheckAt: new Date(now()).toISOString(), lastResult: result, note });
      return result;
    };
    if ((!s.check && !force) || !opts.url) return done('off', opts.url ? 'Looking for new knowledge packs is off.' : 'No knowledge pack URL is set (KNOWLEDGE_PACK_URL).');
    const trusted = keys();
    if (!trusted.length) return done('no_key', 'No trusted signing key yet (knowledge/trusted-keys.json is empty), so no pack can be checked; nothing was downloaded.');
    let pointerBytes: Buffer;
    try {
      pointerBytes = await load(opts.url, 64 * 1024);
    } catch (err) {
      return done('unreachable', `The knowledge pack could not be fetched (${err instanceof Error ? err.message : String(err)}).`);
    }
    let p;
    try {
      p = packPointer.parse(JSON.parse(pointerBytes.toString('utf8')));
    } catch {
      return done('invalid', 'latest.json is not a knowledge pack pointer.');
    }
    const cur = manifest();
    if (cur && p.pack <= cur.pack) return done('up_to_date', `Pack ${cur.pack} is the newest.`);
    let bytes: Buffer;
    try {
      bytes = await load(new URL(p.url, /^[a-z]+:/i.test(opts.url) ? opts.url : `file://${opts.url}`).href, MAX_PACK_BYTES);
    } catch (err) {
      return done('unreachable', `Pack ${p.pack} could not be fetched (${err instanceof Error ? err.message : String(err)}).`);
    }
    if (sha256Hex(bytes) !== p.sha256) return done('bad_signature', `Pack ${p.pack} does not match its hash; it was not applied.`);
    if (!verifyPack(bytes, p.signature, trusted)) return done('bad_signature', `Pack ${p.pack} is not signed by a trusted key; it was not applied.`);
    let pack: KnowledgePack;
    try {
      pack = decodePack(bytes);
    } catch (err) {
      return done('invalid', `Pack ${p.pack} is signed but cannot be read (${err instanceof Error ? err.message : String(err)}).`);
    }
    if (pack.pack !== p.pack) return done('invalid', `The pack says it is ${pack.pack}, latest.json says ${p.pack}; it was not applied.`);
    const m = await apply(pack);
    const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
    return done('applied', `Pack ${m.pack} applied: ${n(m.counts.lessons, 'lesson', 'lessons')}, ${n(m.counts.exemplars, 'exemplar', 'exemplars')}, ${n(m.counts.library, 'new library entry', 'new library entries')}.`);
  }

  // ------------------------------------------------------------------------------------------ review

  const decisionsFile = () => {
    const repo = join(repoDir, 'review', 'decisions.json');
    return existsSync(dirname(repo)) ? repo : join(opts.dir, 'decisions.json');
  };
  async function readDecisions(): Promise<ReviewDecisions> {
    try {
      const d = JSON.parse(await readFile(decisionsFile(), 'utf8')) as ReviewDecisions;
      if (d.format === 'fx-knowledge-decisions' && d.decisions && typeof d.decisions === 'object') return d;
    } catch {
      // none yet
    }
    return { format: 'fx-knowledge-decisions', version: 1, decisions: {} };
  }
  function candidates(): KnowledgeCandidate[] {
    const f = join(currentDir(opts.dir), 'candidates.json');
    return readJsonCached(f, (v) => (Array.isArray(v) ? v.map((x) => knowledgeCandidate.safeParse(x).data).filter((x): x is KnowledgeCandidate => !!x) : null)) ?? [];
  }
  function requireAdmin(user: CurrentUser) {
    if (!isAdmin(user)) throw new ApiError(403, 'admin_only', 'The exemplar review is for admins (JUDGE_ADMIN_EMAILS).');
  }

  return {
    /** Readers for the rest of the app. */
    stats: () => readStats(opts.dir, repoDir),
    lessons: () => readLessons(opts.dir, repoDir),
    exemplarsDir: () => packExemplarsDir(opts.dir),
    apply,

    async status(): Promise<KnowledgeStatus> {
      const s = await readSettings();
      const m = manifest();
      return {
        check: s.check,
        url: opts.url || null,
        trustedKeys: keys().length,
        current: m,
        lastCheckAt: s.lastCheckAt,
        lastResult: s.lastResult,
        note: s.note,
      };
    },

    async setSettings(input: unknown): Promise<KnowledgeStatus> {
      const p = parseInput(knowledgeSettingsInput, input);
      await saveSettings({ ...(await readSettings()), check: p.check, chosen: p.check });
      return this.status();
    },

    /** Looks for a newer pack (on start, and "Check now" with force). One check at a time. */
    async check(o: { force?: boolean } = {}): Promise<KnowledgeStatus> {
      running ??= runCheck(o.force ?? false).finally(() => {
        running = null;
      });
      await running;
      return this.status();
    },

    /** GET /api/knowledge/candidates (admins): the pack's candidates and the decisions so far. */
    async candidates(user: CurrentUser): Promise<{ items: CandidateItem[]; decisionsFile: string }> {
      requireAdmin(user);
      const d = await readDecisions();
      return { items: candidates().map((c) => ({ ...c, decision: d.decisions[c.id]?.decision ?? null })), decisionsFile: decisionsFile() };
    },

    /**
     * POST /api/knowledge/candidates/:id (admins): approve or reject. Written to knowledge/review/decisions.json in the
     * checkout (commit it and the next nightly pack ships the exemplar to everyone); an approved one is also added to
     * this install's exemplars at once.
     */
    async decide(user: CurrentUser, input: { id: string } & Record<string, unknown>): Promise<CandidateItem> {
      requireAdmin(user);
      const { id, ...rest } = input;
      const { decision } = parseInput(candidateDecisionInput, rest);
      const c = candidates().find((x) => x.id === id);
      if (!c) throw notFound('Candidate');
      const d = await readDecisions();
      const exemplar = decision === 'approve' ? candidateExemplar(c) : undefined;
      d.decisions[c.id] = { decision, at: new Date(now()).toISOString(), ...(exemplar ? { exemplar } : {}) };
      const file = decisionsFile();
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `${JSON.stringify(d, null, 2)}\n`);
      if (exemplar) {
        const dir = join(packExemplarsDir(opts.dir), exemplar.style);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${exemplar.name}.fx.json`), JSON.stringify(exemplar.graph, null, 2));
        await writeFile(join(dir, `${exemplar.name}.md`), exemplar.card);
      }
      return { ...c, decision };
    },
  };
}

export type Knowledge = ReturnType<typeof createKnowledge>;
