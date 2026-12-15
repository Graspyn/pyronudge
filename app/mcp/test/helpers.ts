import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Composer } from '@fx/api/src/compose';
import { fitPlan, loadCatalogue } from '@fx/api/src/compose/catalogue';
import { planWithRules } from '@fx/api/src/compose/planner-rules';
import { openDatabase, type Database } from '@fx/api/src/db';
import { users } from '@fx/api/src/db/schema';
import { newId } from '@fx/api/src/ids';
import { createCatalogue, type Catalogue } from '@fx/api/src/models';
import type { Pipeline } from '@fx/api/src/pipeline';
import type { SoundEngine } from '@fx/api/src/sound/engine';
import { LocalStorage } from '@fx/api/src/storage';
import { createTools, ensureDevUser, type CurrentUser, type ToolDeps, type Tools } from '@fx/api/src/tools';
import { createMcpServer, type McpServerOptions } from '../src/server';

export const repo = join(import.meta.dirname, '../../..');
export const APP_URL = 'http://app.test';

/** A composer that does not need Godot: it returns the knight hit with the planned name. */
export function fakeComposer(): Composer {
  const cat = loadCatalogue();
  return {
    planner: 'rules',
    catalogue: cat,
    plan: async (text) => fitPlan(cat, planWithRules(cat, text)),
    build: async (plan) => {
      const graph = JSON.parse(await readFile(join(repo, 'effects/stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
      return { ...graph, name: plan.name };
    },
  };
}

/** A model catalogue with one picture model that answers the flare fixture and one sound model. */
export const fakeImages = (): Catalogue =>
  createCatalogue([
    {
      id: 'fal',
      label: 'test',
      listModels: async (kind) =>
        kind === 'image'
          ? [
              {
                id: 'test/model', provider: 'fal', kind, name: 'Test', description: '', licence: 'commercial', tags: [],
                price: { amount: 0.04, unit: 'images', currency: 'USD' }, priceText: '$0.04 per image',
                estimate: { amount: 0.04, currency: 'USD' },
              },
            ]
          : kind === 'sound'
            ? [
                {
                  id: 'test/sound', provider: 'fal', kind, name: 'Test sound', description: '', licence: 'commercial', tags: [],
                  price: { amount: 0.01, unit: 'generations', currency: 'USD' }, priceText: '$0.01 per sound',
                  estimate: { amount: 0.01, currency: 'USD' },
                },
              ]
            : [],
      generate: async (_m, req) =>
        req.kind === 'sound'
          ? { bytes: Buffer.concat([Buffer.from('ID3'), Buffer.from(req.prompt)]), mime: 'audio/mpeg', cost: null }
          : { bytes: await readFile(join(repo, 'app/fixtures/flare.png')), mime: 'image/png', cost: null },
      submit: async () => ({ ref: {} }),
      poll: async () => ({ state: 'failed', error: 'no videos here' }),
    },
  ]);

export type TestEnv = {
  database: Database;
  deps: ToolDeps;
  tools: Tools;
  user: CurrentUser;
  dir: string;
  /** An MCP client connected in memory to a server acting for `as` (default: the dev user). */
  connect: (as?: CurrentUser, extra?: Partial<McpServerOptions>) => Promise<Client>;
  otherUser: () => Promise<CurrentUser>;
  close: () => Promise<void>;
};

export async function makeEnv(
  opts: {
    composer?: Composer | null;
    images?: Catalogue;
    pipeline?: Pipeline;
    sound?: SoundEngine;
    /** The bundled asset library (spec 80a); default: none, so finds stay the project's. */
    library?: { file: string; texDir: string };
    /** import_image by URL: a stand-in for the download. */
    fetchImage?: ToolDeps['fetchImage'];
  } = {},
): Promise<TestEnv> {
  const dir = await mkdtemp(join(tmpdir(), 'fx-mcp-test-'));
  const database = await openDatabase({});
  const user = await ensureDevUser(database.db);
  const deps: ToolDeps = {
    db: database.db,
    storage: new LocalStorage(join(dir, 'storage'), 'test-secret'),
    tmpDir: join(dir, 'tmp'),
    media: { ffmpeg: null, ffprobe: null },
    composer: opts.composer === null ? undefined : (opts.composer ?? fakeComposer()),
    catalogue: opts.images ?? fakeImages(),
    pipeline: opts.pipeline,
    sound: opts.sound,
    libraryFile: opts.library?.file ?? join(dir, 'no-library.json'),
    libraryTexDir: opts.library?.texDir ?? join(dir, 'tex'),
    fetchImage: opts.fetchImage,
  };
  const tools = createTools(deps);
  const clients: Client[] = [];
  return {
    database,
    deps,
    tools,
    user,
    dir,
    connect: async (as = user, extra = {}) => {
      const server = createMcpServer({ tools, user: async () => as, appUrl: APP_URL, ...extra });
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'test', version: '1' });
      await Promise.all([server.connect(a), client.connect(b)]);
      clients.push(client);
      return client;
    },
    otherUser: async () => {
      const u = { id: newId(), email: `other-${newId()}@local`, name: 'Other' };
      await database.db.insert(users).values(u);
      return u;
    },
    close: async () => {
      await Promise.all(clients.map((c) => c.close()));
      await database.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** The text of a tool result (all text blocks joined). */
export const textOf = (r: unknown) =>
  ((r as CallToolResult).content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => (c as { text: string }).text)
    .join('\n');

/** The JSON on the first line of a tool result. */
export const jsonOf = <T = any>(r: unknown): T => JSON.parse(textOf(r).split('\n')[0]!) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
