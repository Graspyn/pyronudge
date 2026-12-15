import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createStandInSpaceMeter, type SpaceMeter } from '../src/agent/space';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Keyring } from '../src/secrets';
import { buildApp } from '../src/app';
import type { AppInfoOptions } from '../src/app-info';
import type { AgentOptions } from '../src/agent';
import type { FbxConverter } from '../src/characters/fbx';
import type { TurntableRenderer } from '../src/characters/turntable';
import type { JudgeOptions } from '../src/judge';
import type { LibraryOptions } from '../src/library';
import type { MotionAnalyser } from '../src/characters/analyse';
import type { Composer } from '../src/compose';
import type { Catalogue } from '../src/models';
import type { Pipeline } from '../src/pipeline';
import type { SoundEngine } from '../src/sound/engine';
import { openDatabase, type Database } from '../src/db';
import { users } from '../src/db/schema';
import { newId } from '../src/ids';
import { findMediaTools, type MediaTools } from '../src/media';
import { LocalStorage, type Storage } from '../src/storage';
import { ensureDevUser, type CurrentUser } from '../src/tools';

export const fixtures = join(import.meta.dirname, '../../fixtures');
export const effectsDir = join(import.meta.dirname, '../../../effects');
export const fixture = (name: string) => readFile(join(fixtures, name));

export type TestApp = {
  app: FastifyInstance;
  database: Database;
  storage: LocalStorage;
  user: CurrentUser;
  dir: string;
  media: MediaTools;
  /** A second user, made directly in the database. */
  otherUser: () => Promise<CurrentUser>;
  close: () => Promise<void>;
};

export async function makeApp(
  opts: {
    media?: MediaTools;
    storage?: Storage;
    composer?: Composer;
    catalogue?: Catalogue;
    generationLimitUsd?: number;
    pipeline?: Pipeline;
    /** Cue sheets, preparing and mixing sounds (spec 31). */
    sound?: SoundEngine;
    /** 3D flipbooks: concurrency, timeout and how long a request waits before a bake becomes a job. */
    bake3d?: { concurrency?: number; timeoutS?: number; syncMs?: number };
    /** Bearer tokens that make a request "the AI" on the internal routes. */
    aiTokens?: string[];
    /** MCP over HTTP with this token (its token is an AI token too). */
    mcpToken?: string;
    /** The effect agent: a stand-in client and renderer. */
    agent?: AgentOptions;
    /** The agent's token ledger (DATA_DIR/usage/agent-runs.jsonl). Default: not kept. */
    usageLog?: string;
    /** Measures uploaded characters' moves (spec 50). */
    motion?: MotionAnalyser;
    turntable?: TurntableRenderer;
    /** Converts .fbx characters to .glb. Default: none, so FBX uploads are refused with a hint. */
    fbx?: FbxConverter;
    /** The judge (spec 60): embedder, renderer, admins, bench folder. */
    judge?: Partial<JudgeOptions>;
    /** The global library (shared textures and flipbooks): embedder, licence list, thresholds, clock. */
    globalLibrary?: Partial<LibraryOptions>;
    /** The bundled asset library (spec 80a): its manifest file and textures. Default: none, so finds stay the project's. */
    library?: { file: string; texDir: string };
    /** The hero exemplars (spec 80a). Default: the repository's. */
    exemplarsDir?: string;
    /** The space meter (measure_space). Default: the stand-in, which needs no engine. */
    space?: SpaceMeter | null;
    /** Keys saved in Settings > Keys (spec 95a), and the Test buttons' fetch. */
    keyring?: Keyring;
    keysFetch?: (url: string, init?: RequestInit) => Promise<Response>;
    /** First run and version check (spec 94d). Default: no update check, so tests stay offline. */
    appInfo?: Partial<AppInfoOptions>;
    /** Contributions (spec 94c): endpoint and fetch. Default: no endpoint, the queue in the test folder. */
    contribute?: { endpoint?: string; fetch?: typeof fetch };
    /** The knowledge pack (spec 94c): latest.json, trusted keys, fetch. Default: no URL. */
    knowledge?: { url?: string; publicKeys?: string[]; fetch?: typeof fetch; repoDir?: string };
  } = {},
): Promise<TestApp> {
  const dir = await mkdtemp(join(tmpdir(), 'fx-api-test-'));
  const database = await openDatabase({});
  const user = await ensureDevUser(database.db);
  const storage = new LocalStorage(join(dir, 'storage'), 'test-secret');
  const media = opts.media ?? (await findMediaTools('ffmpeg', 'ffprobe'));
  const app = await buildApp({
    db: database.db,
    storage: opts.storage ?? storage,
    tmpDir: join(dir, 'tmp'),
    media,
    composer: opts.composer,
    catalogue: opts.catalogue,
    generationLimitUsd: opts.generationLimitUsd,
    pipeline: opts.pipeline,
    sound: opts.sound,
    motion: opts.motion,
    turntable: opts.turntable,
    fbx: opts.fbx,
    bake3d: opts.bake3d,
    libraryFile: opts.library?.file ?? join(dir, 'no-library.json'),
    libraryTexDir: opts.library?.texDir ?? join(dir, 'tex'),
    devUser: user,
    exemplarsDir: opts.exemplarsDir,
    space: opts.space === null ? undefined : (opts.space ?? createStandInSpaceMeter()),
    knowledgeDir: join(dir, 'knowledge'),
    contribute: { dir: join(dir, 'contribute'), endpoint: '', ...opts.contribute },
    knowledge: { dir: join(dir, 'knowledge'), url: '', ...opts.knowledge },
    aiTokens: opts.aiTokens,
    agent: opts.agent,
    usageLog: opts.usageLog,
    judge: opts.judge,
    library: opts.globalLibrary,
    keyring: opts.keyring,
    keysFetch: opts.keysFetch,
    appInfo: { updateUrl: null, ...opts.appInfo },
    ...(opts.mcpToken ? { mcp: { httpToken: opts.mcpToken, appUrl: 'http://app.test' } } : {}),
  });
  return {
    app,
    database,
    storage,
    user,
    dir,
    media,
    otherUser: async () => {
      const u = { id: newId(), email: `other-${Date.now()}@local`, name: 'Other' };
      await database.db.insert(users).values(u);
      return u;
    },
    close: async () => {
      await app.close();
      await database.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** A multipart/form-data body with one file field. */
export function multipart(fileName: string, content: Buffer, contentType = 'application/octet-stream') {
  const boundary = `----fxtest${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, content, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

/** The header that makes a test request "the AI" (makeApp with aiTokens: [AI_TOKEN]). */
export const AI_TOKEN = 'test-ai-token';
export const asAi = { authorization: `Bearer ${AI_TOKEN}` };

export async function call(app: FastifyInstance, opts: InjectOptions) {
  const res = await app.inject(opts);
  let json: any = undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    json = res.json();
  } catch {
    // not JSON
  }
  return { status: res.statusCode, json, headers: res.headers, body: res.rawPayload };
}
